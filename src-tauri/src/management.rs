//! Single-workstation synthetic management records. Never feed rows to AI or simulation.
mod care;
mod operations;
mod payments;

use crate::{auth::AuthStore, engine::SimulationManager};
use rusqlite::{Connection, TransactionBehavior, params};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tauri::{Manager, State};
use uuid::Uuid;

#[derive(Default)]
struct Context {
    actor: String,
    actor_name: String,
    department: String,
    role: String,
    id: String,
    now: String,
    monitor_ids: Vec<String>,
    gateway: Option<Value>,
    staff: Vec<crate::auth::UserSummary>,
}

fn required(data: &Value, key: &str) -> Result<String, String> {
    data[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .ok_or_else(|| format!("Enter a value for {key}"))
}

fn find_mut<'a>(rows: &'a mut [Value], kind: &str, id: &str) -> Result<&'a mut Value, String> {
    rows.iter_mut()
        .find(|r| r["kind"] == kind && r["id"] == id)
        .ok_or_else(|| format!("No matching {kind} in this department"))
}

fn pages(role: &str) -> &'static [&'static str] {
    match role {
        "ADMIN" => &[
            "patients",
            "appointments",
            "queue",
            "encounters",
            "beds",
            "prescriptions",
            "laboratory",
            "inventory",
            "equipment",
            "billing",
            "expenses",
            "reports",
            "staff",
            "courses",
            "reminders",
            "tasks",
            "history",
        ],
        "CLINICIAN" | "NURSE" | "DOCTOR" => &[
            "patients",
            "appointments",
            "queue",
            "encounters",
            "beds",
            "prescriptions",
            "laboratory",
            "equipment",
        ],
        "RECEPTIONIST" => &["patients", "appointments", "queue"],
        "COORDINATOR" => &["patients", "appointments", "queue", "beds", "equipment"],
        "LAB_TECH" => &["laboratory"],
        "PHARMACIST" => &["inventory", "prescriptions"],
        "ACCOUNTANT" => &["billing", "expenses", "reports"],
        _ => &[],
    }
}

fn visible(rows: Vec<Value>, role: &str) -> Vec<Value> {
    let allowed = pages(role);
    let has = |p| allowed.contains(&p);
    rows.into_iter()
        .filter_map(|mut row| {
            let show = match row["kind"].as_str()? {
                "patient" => {
                    if !has("encounters") {
                        row.as_object_mut()?.remove("monitorId");
                        row.as_object_mut()?.remove("assignedStaff");
                    }
                    if !has("patients") {
                        row.as_object_mut()?.retain(|k, _| {
                            matches!(k.as_str(), "kind" | "id" | "mrn" | "name" | "status")
                        });
                    }
                    !allowed.is_empty()
                }
                "scheduleEvent" if row["status"] == "Priority" => has("encounters"),
                "appointment" | "availability" | "scheduleEvent" => has("appointments"),
                "queue" => has("queue"),
                "note" | "encounter" | "document" | "bedEvent" => has("encounters"),
                "bed" => has("beds"),
                "batch" => has("prescriptions"),
                "movement" => has("inventory"),
                "prescription" | "dispense" | "administration" => has("prescriptions"),
                "lab" | "result" => has("laboratory"),
                "asset" | "loan" | "assetreturn" => has("equipment"),
                "invoice" if role == "RECEPTIONIST" && row["appointmentId"].is_string() => {
                    row.as_object_mut()?.retain(|k, _| {
                        matches!(
                            k.as_str(),
                            "kind"
                                | "id"
                                | "appointmentId"
                                | "total"
                                | "paid"
                                | "method"
                                | "claim"
                                | "attemptId"
                                | "checkoutLocked"
                                | "checkoutStatus"
                        )
                    });
                    true
                }
                "service" | "invoice" | "payment" | "claim" => has("billing"),
                "expense" | "export" => has("reports"),
                "reminders" => has("reminders"),
                "task" => has("tasks"),
                "course" | "enrollment" => has("courses"),
                "shift" | "attendance" => has("staff"),
                _ => false,
            };
            show.then_some(row)
        })
        .collect()
}

fn storage(err: rusqlite::Error) -> String {
    format!("Management database error: {err}")
}

fn demo(department: &str) -> Vec<Value> {
    (1..=3).flat_map(|i| [
        json!({"kind":"patient","id":format!("{department}-demo-{i}"),"name":format!("Demo patient {i:02}"),"mrn":format!("DEMO-{department}-{i:03}"),"dob":format!("198{i}-04-10"),"status":"Active"}),
        json!({"kind":"bed","id":format!("{department}-bed-{i}"),"ward":department,"name":format!("{department}-{i:02}"),"status":"Available"})
    ]).collect()
}

fn reminder_settings(rows: &mut Vec<Value>, data: &Value) -> Result<(), String> {
    let mut settings = json!({"kind":"reminders","id":"reminder-settings"});
    for key in ["day", "hours", "week", "custom", "email", "sms"] {
        settings[key] = json!(data[key].as_bool().ok_or("Invalid reminder switch")?);
    }
    let minutes = data["minutes"]
        .as_u64()
        .filter(|n| (1..=43200).contains(n))
        .ok_or("Choose between 1 and 43200 minutes")?;
    settings["minutes"] = json!(minutes);
    for key in ["emailText", "smsText"] {
        let text = required(data, key)?;
        if text.chars().count() > 2000 {
            return Err("Template too long".into());
        }
        settings[key] = json!(text);
    }
    for (field, options) in [
        (
            "scope",
            [
                "All appointments",
                "Specific services only",
                "Specific providers only",
                "Manually selected only",
            ],
        ),
        (
            "stop",
            ["Confirms", "Cancels", "Reschedules", "Takes any action"],
        ),
        ("cutoff", ["24 hours", "2 hours", "1 hour", "Never"]),
    ] {
        let value = required(data, field)?;
        if !options.contains(&value.as_str()) {
            return Err("Invalid reminder preference".into());
        }
        settings[field] = json!(value);
    }
    rows.retain(|r| r["kind"] != "reminders");
    rows.push(settings);
    Ok(())
}

fn task(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
    db: &Connection,
) -> Result<(), String> {
    match action {
        "tasks.create" => {
            let staff = required(data, "staffId")?;
            let person = ctx
                .staff
                .iter()
                .find(|u| {
                    u.user_id == staff
                        && u.status == "ACTIVE"
                        && u.departments.contains(&ctx.department)
                })
                .ok_or("Select an active department member")?;
            let due = required(data, "due")?;
            let valid: bool = db
                .query_row("SELECT date(?1,'+0 days') IS ?1", [&due], |r| r.get(0))
                .map_err(storage)?;
            if !valid {
                return Err("Invalid due date".into());
            }
            let name = required(data, "name")?;
            rows.push(
                json!({"kind":"task","id":ctx.id,"staffId":staff,"assignee":person.display_name,
                "name":name,"due":due,"status":"Open","created":ctx.now}),
            );
        }
        "tasks.complete" | "tasks.reopen" => {
            let task = find_mut(rows, "task", &required(data, "id")?)?;
            let complete = action == "tasks.complete";
            if complete != (task["status"] == "Open") {
                return Err("Task status changed".into());
            }
            task["status"] = json!(if complete { "Completed" } else { "Open" });
        }
        _ => return Err("Invalid task action".into()),
    }
    Ok(())
}

fn training(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
) -> Result<(), String> {
    match action {
        "courses.create" => {
            let name = required(data, "name")?;
            let format = required(data, "format")?;
            if !matches!(
                format.as_str(),
                "Masterclass" | "Research review" | "Case study" | "Practical"
            ) {
                return Err("Choose a course format".into());
            }
            if rows.iter().any(|r| {
                r["kind"] == "course"
                    && r["name"]
                        .as_str()
                        .is_some_and(|s| s.to_lowercase() == name.to_lowercase())
            }) {
                return Err("This course already exists".into());
            }
            rows.push(
                json!({"kind":"course","id":ctx.id,"name":name,"format":format,"created":ctx.now}),
            );
        }
        "courses.enroll" => {
            let course = required(data, "courseId")?;
            let staff = required(data, "staffId")?;
            let name = find_mut(rows, "course", &course)?["name"].clone();
            let user = ctx
                .staff
                .iter()
                .find(|u| {
                    u.user_id == staff
                        && u.status == "ACTIVE"
                        && u.departments.contains(&ctx.department)
                })
                .ok_or("Choose active department staff")?;
            if rows.iter().any(|r| {
                r["kind"] == "enrollment" && r["courseId"] == course && r["staffId"] == staff
            }) {
                return Err("Staff member already enrolled".into());
            }
            rows.push(
                json!({"kind":"enrollment","id":ctx.id,"courseId":course,"name":name,
                "staffId":staff,"learner":user.display_name,"created":ctx.now,"status":"Enrolled"}),
            );
        }
        "courses.complete" => {
            let enrollment = find_mut(rows, "enrollment", &required(data, "id")?)?;
            if enrollment["status"] != "Enrolled" {
                return Err("Course already completed".into());
            }
            enrollment["status"] = json!("Completed");
            enrollment["completed"] = json!(ctx.now);
        }
        _ => return Err("Unknown training action".into()),
    }
    Ok(())
}

fn shift(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
    db: &Connection,
) -> Result<(), String> {
    if matches!(action, "clock.in" | "clock.out") {
        let own = |r: &&Value| r["kind"] == "shift" && r["staffId"] == ctx.actor;
        let present = rows.iter().filter(own).find(|r| r["status"] == "Present");
        if action == "clock.out" {
            let id = required(present.ok_or("Clock in first")?, "id")?;
            return shift(rows, ctx, "staff.leave", &json!({"id":id}), db);
        }
        if present.is_some() {
            return Err("Already clocked in".into());
        }
        let current = rows.iter().filter(own).find(|r| {
            r["status"] == "Scheduled"
                && r["start"].as_str().is_some_and(|v| v <= ctx.now.as_str())
                && r["end"].as_str().is_some_and(|v| v > ctx.now.as_str())
        });
        if let Some(row) = current {
            let id = required(row, "id")?;
            return shift(rows, ctx, "staff.arrive", &json!({"id":id}), db);
        }
        rows.push(
            json!({"kind":"shift","id":ctx.id,"staffId":ctx.actor,"name":ctx.actor_name,
            "status":"Present","arrival":ctx.now,"clockedInBy":ctx.actor}),
        );
        return Ok(());
    }
    if action == "staff.schedule" {
        let id = required(data, "staffId")?;
        let user = ctx
            .staff
            .iter()
            .find(|u| {
                u.user_id == id && u.status == "ACTIVE" && u.departments.contains(&ctx.department)
            })
            .ok_or("Choose active staff in this department")?;
        let start = required(data, "start")?;
        let end = required(data, "end")?;
        for date in [&start, &end] {
            let valid: bool = db
                .query_row(
                    "SELECT strftime('%Y-%m-%dT%H:%M:00.000Z',?1,'+0 days') IS ?1",
                    [date],
                    |r| r.get(0),
                )
                .map_err(storage)?;
            if !valid {
                return Err("Invalid shift date".into());
            }
        }
        if start >= end
            || rows.iter().any(|r| {
                r["kind"] == "shift"
                    && r["staffId"] == id
                    && r["start"].as_str().is_some_and(|s| s < end.as_str())
                    && r["end"].as_str().is_some_and(|e| e > start.as_str())
            })
        {
            return Err("Invalid or overlapping shift".into());
        }
        rows.push(json!({"kind":"shift","id":ctx.id,"staffId":id,"name":user.display_name,"start":start,"end":end,"status":"Scheduled"}));
    } else {
        let id = required(data, "id")?;
        let staff = find_mut(rows, "shift", &id)?["staffId"].clone();
        if action == "staff.arrive"
            && rows
                .iter()
                .any(|r| r["kind"] == "shift" && r["staffId"] == staff && r["status"] == "Present")
        {
            return Err("Already clocked in".into());
        }
        let row = find_mut(rows, "shift", &id)?;
        match (action, row["status"].as_str()) {
            ("staff.arrive", Some("Scheduled")) => {
                row["status"] = json!("Present");
                row["arrival"] = json!(ctx.now);
                row["clockedInBy"] = json!(ctx.actor);
            }
            ("staff.leave", Some("Present")) => {
                if row["arrival"]
                    .as_str()
                    .is_some_and(|v| v > ctx.now.as_str())
                {
                    return Err("Clock-out precedes clock-in".into());
                }
                row["clockedOutBy"] = json!(ctx.actor);
                row["status"] = json!("Complete");
                row["departure"] = json!(ctx.now);
            }
            _ => return Err("Invalid attendance transition".into()),
        }
    }
    Ok(())
}

// ponytail: one versioned snapshot per department keeps demo edits atomic.
// Replace with indexed repositories before sharing a large census between workstations.
fn execute(
    db: &mut Connection,
    ctx: &mut Context,
    action: &str,
    data: &Value,
    version: i64,
) -> Result<Value, String> {
    let allowed = pages(&ctx.role);
    let page = action.split('.').next().unwrap_or("");
    if allowed.is_empty()
        || (!matches!(action, "load" | "clock.in" | "clock.out") && !allowed.contains(&page))
    {
        return Err("Workspace action denied".into());
    }
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(storage)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS census(dept TEXT PRIMARY KEY, version INTEGER NOT NULL, records TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS activity(dept TEXT, actor TEXT, action TEXT, occurred TEXT, version INTEGER);
        CREATE INDEX IF NOT EXISTS activity_dept ON activity(dept);
        CREATE TABLE IF NOT EXISTS checkpoints(dept TEXT, version INTEGER, occurred TEXT, records TEXT,
            PRIMARY KEY(dept,version));").map_err(storage)?;
    let dept = &ctx.department;
    ctx.now = tx
        .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |r| {
            r.get(0)
        })
        .map_err(storage)?;
    tx.execute(
        "INSERT OR IGNORE INTO census VALUES(?1,0,?2)",
        params![dept, json!(demo(dept)).to_string()],
    )
    .map_err(storage)?;
    let (mut current, raw): (i64, String) = tx
        .query_row(
            "SELECT version, records FROM census WHERE dept=?1",
            [dept],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(storage)?;
    let mut rows: Vec<Value> = serde_json::from_str(&raw)
        .map_err(|_| "Unreadable department snapshot. Restore from backup.")?;
    if action != "load" {
        if current != version {
            return Err("Records changed. Refresh before retrying.".into());
        }
        if !data.is_object() || data.to_string().len() > 65536 {
            return Err("Invalid record or record too large".into());
        }
        match page {
            "history" if action == "history.checkpoint" || action == "history.restore" => {
                if action == "history.restore" {
                    let target = data["version"].as_i64().ok_or("Select a checkpoint")?;
                    let snapshot: String = tx
                        .query_row(
                            "SELECT records FROM checkpoints WHERE dept=?1 AND version=?2",
                            params![dept, target],
                            |r| r.get(0),
                        )
                        .map_err(storage)?;
                    let restored: Vec<Value> =
                        serde_json::from_str(&snapshot).map_err(|_| "Invalid checkpoint")?;
                    let protected = |records: &[Value]| {
                        records
                            .iter()
                            .filter(|r| {
                                r["kind"] == "invoice"
                                    && (r["checkoutLocked"] == true
                                        || r["checkoutStatus"] == "SUCCESS")
                            })
                            .cloned()
                            .collect::<Vec<_>>()
                    };
                    if protected(&rows) != protected(&restored) {
                        return Err(
                            "Cannot overwrite a pending or verified PesePay checkout".into()
                        );
                    }
                    rows = restored;
                }
                // Before a restore, preserve the current version for undo.
                tx.execute(
                    "INSERT INTO checkpoints VALUES(?1,?2,?3,?4)",
                    params![dept, current, ctx.now, raw],
                )
                .map_err(storage)?;
                tx.execute(
                    "DELETE FROM checkpoints WHERE dept=?1 AND version NOT IN
                    (SELECT version FROM checkpoints WHERE dept=?1 ORDER BY version DESC LIMIT 5)",
                    [dept],
                )
                .map_err(storage)?;
            }
            "reminders" if action == "reminders.save" => reminder_settings(&mut rows, data)?,
            "tasks" => task(&mut rows, ctx, action, data, &tx)?,
            "courses" => training(&mut rows, ctx, action, data)?,
            "staff" | "clock" => shift(&mut rows, ctx, action, data, &tx)?,
            "appointments" if action == "appointments.payment" => {
                payments::collect(&mut rows, ctx, &required(data, "appointmentId")?, data)?;
            }
            "appointments" if action == "appointments.book" => {
                care::apply(&mut rows, ctx, action, data)?;
                if !data["payment"].is_null() {
                    payments::collect(&mut rows, ctx, &ctx.id, &data["payment"])?;
                }
            }
            "appointments" if action == "appointments.checkout" => {
                payments::checkout(&mut rows, ctx, data, ctx.gateway.as_ref())?;
            }
            "appointments" if matches!(action, "appointments.cancel" | "appointments.noShow") => {
                let id = required(data, "id")?;
                if rows.iter().any(|r| {
                    r["kind"] == "invoice"
                        && r["appointmentId"] == id
                        && (r["checkoutLocked"] == true || r["claim"] == "Submitted")
                }) {
                    return Err(
                        "Resolve the pending checkout or claim before changing this appointment"
                            .into(),
                    );
                }
                care::apply(&mut rows, ctx, action, data)?;
            }
            "patients" | "appointments" | "queue" | "encounters" | "beds" => {
                care::apply(&mut rows, ctx, action, data)?
            }
            "inventory" | "prescriptions" | "laboratory" | "equipment" | "expenses" | "billing"
            | "reports" => operations::apply(&mut rows, ctx, action, data)?,
            _ => return Err("Unknown management action".into()),
        }
        current += 1;
        tx.execute(
            "UPDATE census SET version=?1,records=?2 WHERE dept=?3",
            params![current, json!(rows).to_string(), dept],
        )
        .map_err(storage)?;
    }
    tx.execute(
        "INSERT INTO activity VALUES(?1,?2,?3,?4,?5)",
        params![dept, ctx.actor, action, ctx.now, current],
    )
    .map_err(storage)?;
    let mut activity = vec![];
    let mut checkpoints = vec![];
    if allowed.contains(&"history") {
        let mut stmt=tx.prepare("SELECT actor,action,occurred,version FROM activity WHERE dept=?1 ORDER BY rowid DESC LIMIT 100").map_err(storage)?;
        activity = stmt
            .query_map([dept], |r| {
                Ok(
                    json!({"actor":r.get::<_,String>(0)?,"action":r.get::<_,String>(1)?,
            "time":r.get::<_,String>(2)?,"version":r.get::<_,i64>(3)?}),
                )
            })
            .map_err(storage)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage)?;
        let mut saved = tx
            .prepare("SELECT version,occurred FROM checkpoints WHERE dept=?1 ORDER BY version DESC")
            .map_err(storage)?;
        checkpoints = saved
            .query_map([dept], |r| {
                Ok(json!({"version":r.get::<_,i64>(0)?,"time":r.get::<_,String>(1)?}))
            })
            .map_err(storage)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(storage)?;
    }
    tx.commit().map_err(storage)?;
    let mine: Vec<Value> = rows
        .iter()
        .filter(|r| r["kind"] == "shift" && r["staffId"] == ctx.actor)
        .cloned()
        .collect();
    Ok(
        json!({"myShifts":mine,"rows":visible(rows,&ctx.role),"pages":allowed,"version":current,"role":ctx.role,
        "activity":activity,"checkpoints":checkpoints}),
    )
}

#[tauri::command]
pub async fn management_command(
    app: tauri::AppHandle,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
    sim: State<'_, Arc<SimulationManager>>,
    department: String,
    action: String,
    data: Value,
    version: i64,
) -> Result<Value, String> {
    // Never hold the authentication mutex or a SQLite transaction across a network request.
    let dispatch = |version: i64, gateway: Option<Value>| -> Result<Value, String> {
        let store = auth.lock().map_err(|_| "Session unavailable")?;
        let session = store.current_session().ok_or("Please sign in again")?;
        if !store.has_permission("management", "read") || !session.departments.contains(&department)
        {
            let _ = store.record_security_event("AUTHORIZATION_DENIED", "management", "access");
            return Err("Department access denied".into());
        }
        let role = session.roles.first().ok_or("Role required")?.clone();
        let mut monitors = serde_json::Map::new();
        if pages(&role).contains(&"encounters") && store.has_permission("patients", "read") {
            for p in sim
                .get_ward_state()
                .patients
                .into_iter()
                .filter(|p| p.department == department)
            {
                monitors.insert(p.id, json!(format!("{} · {}", p.bed, p.name)));
            }
        }
        let mut ctx = Context {
            staff: if role == "ADMIN" {
                store
                    .list_users()
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .filter(|u| u.departments.contains(&department))
                    .collect()
            } else {
                vec![]
            },
            actor: session.user_id,
            actor_name: session.display_name,
            department: department.clone(),
            gateway,
            role,
            monitor_ids: monitors.keys().cloned().collect(),
            id: Uuid::new_v4().to_string(),
            ..Default::default()
        };
        let path = app
            .path()
            .app_data_dir()
            .map_err(|_| "Data folder unavailable")?
            .join("pms-management-demo.sqlite3");
        let mut db = Connection::open(path).map_err(storage)?;
        let mut response = execute(&mut db, &mut ctx, &action, &data, version)?;
        response["monitorPatients"] = Value::Object(monitors);
        response["staff"] = json!(ctx.staff);
        response["gatewayConfigured"] = json!(payments::config().is_ok());
        Ok(response)
    };
    if action != "appointments.checkout" {
        return dispatch(version, None);
    }
    payments::config()?;
    let reserved = dispatch(version, None)?;
    let next = reserved["version"].as_i64().ok_or("Missing version")?;
    let invoice = reserved["rows"]
        .as_array()
        .and_then(|rows| {
            rows.iter()
                .find(|r| r["kind"] == "invoice" && r["id"] == data["invoiceId"])
        })
        .ok_or("Missing appointment invoice")?;
    let check_only = data["checkOnly"] == true;
    let result = payments::request(invoice, check_only).await?;
    let mut response = dispatch(next, Some(result.clone()))?;
    if !check_only
        && matches!(
            result["status"].as_str(),
            Some("INITIATED" | "PENDING" | "PROCESSING" | "PARTIALLY_PAID")
        )
    {
        response["checkoutUrl"] = result["redirectUrl"].clone();
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recovery_preserves_history_and_an_undo_point() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            department: "ED".into(),
            role: "ADMIN".into(),
            id: "p".into(),
            ..Default::default()
        };
        let empty = json!({});
        let before = execute(&mut db, &mut ctx, "history.checkpoint", &empty, 0).unwrap();
        let add = json!({"name":"Synthetic","dob":"2001-01-01"});
        let changed = execute(&mut db, &mut ctx, "patients.register", &add, 1).unwrap();
        let restored = execute(
            &mut db,
            &mut ctx,
            "history.restore",
            &json!({"version":0}),
            2,
        )
        .unwrap();
        assert_eq!(before["rows"], restored["rows"]);
        assert_eq!(restored["activity"][1]["action"], "patients.register");
        let undone = execute(
            &mut db,
            &mut ctx,
            "history.restore",
            &json!({"version":2}),
            3,
        )
        .unwrap();
        assert_eq!(changed["rows"], undone["rows"]);
        ctx.role = "DOCTOR".into();
        assert!(
            execute(
                &mut db,
                &mut ctx,
                "history.restore",
                &json!({"version":0}),
                4
            )
            .is_err()
        );
        assert_eq!(
            execute(&mut db, &mut ctx, "load", &empty, 0).unwrap()["activity"],
            json!([])
        );
    }
    #[test]
    fn personal_clock_is_scoped_and_persistent() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            role: "NURSE".into(),
            actor: "me".into(),
            actor_name: "Demo".into(),
            department: "ED".into(),
            id: "s".into(),
            ..Default::default()
        };
        let input = json!({"staffId":"other","arrival":"fake"});
        assert!(execute(&mut db, &mut ctx, "clock.out", &input, 0).is_err());
        let saved = execute(&mut db, &mut ctx, "clock.in", &input, 0).unwrap();
        assert_eq!(saved["myShifts"][0]["staffId"], "me");
        assert_ne!(saved["myShifts"][0]["arrival"], "fake");
        assert!(execute(&mut db, &mut ctx, "clock.in", &input, 1).is_err());
        ctx.actor = "other".into();
        assert_eq!(
            execute(&mut db, &mut ctx, "load", &input, 1).unwrap()["myShifts"],
            json!([])
        );
        assert!(execute(&mut db, &mut ctx, "clock.out", &input, 1).is_err());
        ctx.actor = "me".into();
        let done = execute(&mut db, &mut ctx, "clock.out", &input, 1).unwrap();
        assert!(done["myShifts"][0]["departure"].is_string());
        assert_eq!(done["myShifts"][0]["status"], "Complete");
    }

    #[test]
    fn shifts_require_active_staff_and_ordered_attendance() {
        let db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            department: "ED".into(),
            id: "s".into(),
            ..Default::default()
        };
        let mut rows = vec![];
        let data = json!({"staffId":"u","start":"2026-12-01T10:00:00.000Z","end":"2026-12-01T14:00:00.000Z"});
        assert!(shift(&mut rows, &ctx, "staff.schedule", &data, &db).is_err());
        ctx.staff.push(crate::auth::UserSummary {
            user_id: "u".into(),
            username: "user".into(),
            display_name: "Demo".into(),
            status: "ACTIVE".into(),
            roles: vec![],
            departments: vec!["ED".into()],
        });
        shift(&mut rows, &ctx, "staff.schedule", &data, &db).unwrap();
        assert!(shift(&mut rows, &ctx, "staff.schedule", &data, &db).is_err());
        let id = json!({"id":"s"});
        assert!(shift(&mut rows, &ctx, "staff.leave", &id, &db).is_err());
        shift(&mut rows, &ctx, "staff.arrive", &id, &db).unwrap();
        shift(&mut rows, &ctx, "staff.leave", &id, &db).unwrap();
        assert_eq!(rows[0]["status"], "Complete");
    }
    #[test]
    fn course_lifecycle_is_scoped_and_versioned() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            department: "ED".into(),
            role: "ADMIN".into(),
            id: "c".into(),
            staff: vec![crate::auth::UserSummary {
                user_id: "u".into(),
                username: "user".into(),
                display_name: "Demo".into(),
                status: "ACTIVE".into(),
                roles: vec![],
                departments: vec!["ED".into()],
            }],
            ..Default::default()
        };
        let course = json!({"name":"Safety","format":"Practical"});
        let enrollment = json!({"courseId":"c","staffId":"u"});
        let complete = json!({"id":"e"});
        assert!(
            execute(
                &mut db,
                &mut ctx,
                "courses.create",
                &json!({"name":"A","format":"X"}),
                0
            )
            .is_err()
        );
        execute(&mut db, &mut ctx, "courses.create", &course, 0).unwrap();
        assert!(execute(&mut db, &mut ctx, "courses.create", &course, 1).is_err());
        ctx.id = "e".into();
        ctx.staff[0].status = "INACTIVE".into();
        assert!(execute(&mut db, &mut ctx, "courses.enroll", &enrollment, 1).is_err());
        ctx.staff[0].status = "ACTIVE".into();
        execute(&mut db, &mut ctx, "courses.enroll", &enrollment, 1).unwrap();
        assert!(execute(&mut db, &mut ctx, "courses.enroll", &enrollment, 2).is_err());
        execute(&mut db, &mut ctx, "courses.complete", &complete, 2).unwrap();
        assert!(execute(&mut db, &mut ctx, "courses.complete", &complete, 3).is_err());
        let saved = execute(&mut db, &mut ctx, "load", &json!({}), 0).unwrap();
        assert_eq!(
            saved["rows"].as_array().unwrap().last().unwrap()["status"],
            "Completed"
        );
        ctx.role = "DOCTOR".into();
        assert!(execute(&mut db, &mut ctx, "courses.create", &course, 3).is_err());
        let filtered = execute(&mut db, &mut ctx, "load", &json!({}), 0).unwrap();
        assert_eq!(filtered["rows"].as_array().unwrap().len(), demo("ED").len());
        ctx.role = "ADMIN".into();
        ctx.department = "ICU".into();
        assert!(execute(&mut db, &mut ctx, "courses.enroll", &enrollment, 0).is_err());
    }
    #[test]
    fn reminder_preferences_reject_invalid_values_and_replace_only_the_current_department() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            department: "ED".into(),
            role: "ADMIN".into(),
            ..Default::default()
        };
        let mut data = json!({"day":true,"hours":true,"week":false,"custom":false,"minutes":30,
          "email":true,"sms":false,"emailText":"Hello","smsText":"Test","scope":"All appointments","stop":"Confirms","cutoff":"Never"});
        execute(&mut db, &mut ctx, "reminders.save", &data, 0).unwrap();
        for (field, value) in [
            ("minutes", json!(0)),
            ("day", json!("false")),
            ("scope", json!("Other")),
            ("emailText", json!(" ")),
        ] {
            let mut bad = data.clone();
            bad[field] = value;
            assert!(execute(&mut db, &mut ctx, "reminders.save", &bad, 1).is_err());
        }
        data["sms"] = json!(true);
        let saved = execute(&mut db, &mut ctx, "reminders.save", &data, 1).unwrap();
        let prefs: Vec<_> = saved["rows"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|r| r["kind"] == "reminders")
            .collect();
        assert_eq!(prefs.len(), 1);
        assert_eq!(prefs[0]["sms"], true);
        ctx.role = "RECEPTIONIST".into();
        assert!(execute(&mut db, &mut ctx, "reminders.save", &data, 2).is_err());
        assert_eq!(
            execute(&mut db, &mut ctx, "load", &data, 2).unwrap()["rows"],
            json!(
                demo("ED")
                    .into_iter()
                    .filter(|r| r["kind"] == "patient")
                    .collect::<Vec<_>>()
            )
        );
        ctx.role = "ADMIN".into();
        ctx.department = "ICU".into();
        assert_eq!(
            execute(&mut db, &mut ctx, "load", &data, 0).unwrap()["rows"],
            json!(demo("ICU"))
        );
    }
    #[test]
    fn task_assignments_and_transitions_are_guarded() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            department: "ED".into(),
            role: "ADMIN".into(),
            id: "a".into(),
            ..Default::default()
        };
        let mut data = json!({"staffId":"u","name":"Demo","due":"2026-02-29"});
        assert!(execute(&mut db, &mut ctx, "tasks.create", &data, 0).is_err());
        ctx.staff.push(crate::auth::UserSummary {
            user_id: "u".into(),
            username: "user".into(),
            display_name: "Test".into(),
            status: "ACTIVE".into(),
            roles: vec![],
            departments: vec!["ED".into()],
        });
        assert!(execute(&mut db, &mut ctx, "tasks.create", &data, 0).is_err());
        data["due"] = json!("2026-03-01");
        execute(&mut db, &mut ctx, "tasks.create", &data, 0).unwrap();
        let id = json!({"id":"a"});
        execute(&mut db, &mut ctx, "tasks.complete", &id, 1).unwrap();
        assert!(execute(&mut db, &mut ctx, "tasks.complete", &id, 2).is_err());
        execute(&mut db, &mut ctx, "tasks.reopen", &id, 2).unwrap();
        ctx.role = "DOCTOR".into();
        assert!(execute(&mut db, &mut ctx, "tasks.complete", &id, 3).is_err());
    }
    #[test]
    fn least_privilege() {
        let patient = json!({"id":"p","kind":"patient","name":"Demo","monitorId":"m","phone":"1"});
        let rows = vec![patient, json!({"kind":"note"}), json!({"kind":"invoice"})];
        assert!(visible(rows.clone(), "UNKNOWN").is_empty());
        let desk = visible(rows.clone(), "RECEPTIONIST");
        assert_eq!(desk.len(), 1);
        assert!(desk[0].get("monitorId").is_none());
        let history = vec![
            json!({"kind":"bedEvent"}),
            json!({"kind":"scheduleEvent","status":"Priority"}),
        ];
        assert!(visible(history.clone(), "COORDINATOR").is_empty());
        assert_eq!(visible(history, "DOCTOR").len(), 2);
        let finance = visible(rows, "ACCOUNTANT");
        assert_eq!(finance.len(), 2);
        assert!(finance[0].get("phone").is_none());
    }
    #[test]
    fn versioned_writes_and_department_isolation() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut ctx = Context {
            department: "ED".into(),
            role: "RECEPTIONIST".into(),
            id: "p".into(),
            ..Default::default()
        };
        let add = json!({"name":"Synthetic","dob":"2001-01-01"});
        assert!(execute(&mut db, &mut ctx, "billing.new", &add, 0).is_err());
        let saved = execute(&mut db, &mut ctx, "patients.register", &add, 0).unwrap();
        assert_eq!(saved["version"], 1);
        assert!(execute(&mut db, &mut ctx, "patients.register", &add, 0).is_err());
        ctx.department = "ICU".into();
        assert_eq!(
            execute(&mut db, &mut ctx, "load", &json!({}), 0).unwrap()["version"],
            0
        );
        ctx.department = "ED".into();
        assert_eq!(
            execute(&mut db, &mut ctx, "load", &json!({}), 0).unwrap()["rows"],
            saved["rows"]
        );
    }
}
