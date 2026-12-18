//! Single-workstation synthetic management records. Never feed rows to AI or simulation.
mod care;
mod operations;

use crate::{auth::AuthStore, engine::SimulationManager};
use rusqlite::{Connection, TransactionBehavior, params};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use tauri::{Manager, State};
use uuid::Uuid;

#[derive(Default)]
struct Context {
    actor: String,
    department: String,
    role: String,
    id: String,
    now: String,
    monitor_ids: Vec<String>,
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
                "service" | "invoice" | "payment" | "claim" => has("billing"),
                "expense" | "export" => has("reports"),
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

fn shift(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
    db: &Connection,
) -> Result<(), String> {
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
        let row = find_mut(rows, "shift", &required(data, "id")?)?;
        match (action, row["status"].as_str()) {
            ("staff.arrive", Some("Scheduled")) => {
                row["status"] = json!("Present");
                row["arrival"] = json!(ctx.now);
            }
            ("staff.leave", Some("Present")) => {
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
    if allowed.is_empty() || (action != "load" && !allowed.contains(&page)) {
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
                    rows = serde_json::from_str(&snapshot).map_err(|_| "Invalid checkpoint")?;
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
            "staff" => shift(&mut rows, ctx, action, data, &tx)?,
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
    Ok(
        json!({"rows":visible(rows,&ctx.role),"pages":allowed,"version":current,"role":ctx.role,
        "activity":activity,"checkpoints":checkpoints}),
    )
}

#[tauri::command]
pub fn management_command(
    app: tauri::AppHandle,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
    sim: State<'_, Arc<SimulationManager>>,
    department: String,
    action: String,
    data: Value,
    version: i64,
) -> Result<Value, String> {
    let store = auth.lock().map_err(|_| "Session unavailable")?;
    let session = store.current_session().ok_or("Please sign in again")?;
    if !store.has_permission("management", "read") || !session.departments.contains(&department) {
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
        department,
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
