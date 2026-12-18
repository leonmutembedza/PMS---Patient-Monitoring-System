use super::*;

fn validate_day(day: &str) -> Result<(), String> {
    let bad = "Invalid calendar date";
    if !day.is_ascii()
        || day.len() != 10
        || &day[4..5] != "-"
        || &day[7..8] != "-"
        || day.bytes().filter(u8::is_ascii_digit).count() != 8
    {
        return Err(bad.into());
    }
    let year = day[..4].parse::<u32>().map_err(|_| bad)?;
    let month = &day[5..7];
    let d = day[8..].parse::<u8>().map_err(|_| bad)?;
    let max = match month {
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => 31,
        "04" | "06" | "09" | "11" => 30,
        "02" if year % 400 == 0 || (year % 4 == 0 && year % 100 != 0) => 29,
        "02" => 28,
        _ => 0,
    };
    if year == 0 || d == 0 || d > max {
        return Err(bad.into());
    }
    Ok(())
}

fn status(row: &Value) -> &str {
    row["status"].as_str().unwrap_or("")
}

fn active_patient(rows: &[Value], data: &Value) -> Result<String, String> {
    let id = required(data, "patientId")?;
    if rows
        .iter()
        .any(|r| r["kind"] == "patient" && r["id"] == id && status(r) != "Archived")
    {
        Ok(id)
    } else {
        Err("Select an active patient in this department".into())
    }
}

fn save_patient(
    rows: &mut Vec<Value>,
    ctx: &Context,
    data: &Value,
    edit: bool,
) -> Result<(), String> {
    let name = required(data, "name")?;
    let dob = required(data, "dob")?;
    validate_day(&dob)?;
    if let Some(until) = data["coverageUntil"].as_str().filter(|s| !s.is_empty()) {
        validate_day(until)?;
        if until < dob.as_str() {
            return Err("Insurance coverage cannot end before birth".into());
        }
    }
    if ctx.now.get(..10).is_some_and(|today| dob.as_str() > today) {
        return Err("Date of birth cannot be in the future".into());
    }
    let id = if edit {
        required(data, "id")?
    } else {
        ctx.id.clone()
    };
    let phone = data["phone"].as_str().unwrap_or("").trim();
    let duplicate = rows.iter().any(|r| {
        r["kind"] == "patient"
            && r["id"] != id
            && ((r["dob"] == dob
                && r["name"].as_str().unwrap_or("").to_lowercase() == name.to_lowercase())
                || (!phone.is_empty() && r["phone"] == phone))
    });
    if duplicate && data["duplicateReview"] != "Separate patient" {
        return Err("Possible duplicate name and date of birth or phone number. Check existing records before choosing Separate patient.".into());
    }
    let patient = if edit {
        let patient = find_mut(rows, "patient", &id)?;
        if status(patient) == "Archived" {
            return Err("Restore this record before editing".into());
        }
        patient
    } else {
        let mrn = format!(
            "MRN-{}",
            id.chars().take(10).collect::<String>().to_uppercase()
        );
        if rows
            .iter()
            .any(|r| r["kind"] == "patient" && r["mrn"] == mrn)
        {
            return Err("Record number conflict. Please retry.".into());
        }
        rows.push(json!({"id":id,"kind":"patient","mrn":mrn,"status":"Active","created":ctx.now}));
        rows.last_mut().unwrap()
    };
    patient["name"] = json!(name);
    patient["dob"] = json!(dob);
    for key in [
        "phone",
        "email",
        "address",
        "emergencyContact",
        "insurance",
        "policy",
        "coverageUntil",
        "careTeam",
        "sex",
    ] {
        if let Some(value) = data[key].as_str() {
            patient[key] = json!(value.trim());
        }
    }
    patient["updated"] = json!(ctx.now);
    Ok(())
}

pub(super) fn apply(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
) -> Result<(), String> {
    match action {
        "patients.assign" if ctx.role == "ADMIN" => {
            let id = active_patient(rows, data)?;
            let staff_id = required(data, "staffId")?;
            let patient = find_mut(rows, "patient", &id)?;
            let mut ids = patient["assignedStaff"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            ids.retain(|v| v != &staff_id);
            if data["remove"] != true {
                if !ctx.staff.iter().any(|u| {
                    u.user_id == staff_id
                        && u.status == "ACTIVE"
                        && u.departments.contains(&ctx.department)
                        && u.roles
                            .iter()
                            .any(|role| matches!(role.as_str(), "DOCTOR" | "CLINICIAN" | "NURSE"))
                }) {
                    return Err("Select an active clinician in this department".into());
                }
                ids.push(json!(staff_id));
            }
            patient["assignedStaff"] = Value::Array(ids);
            Ok(())
        }
        "patients.register" | "patients.edit" => {
            save_patient(rows, ctx, data, action == "patients.edit")
        }
        "patients.archive" | "patients.restore" => {
            if !matches!(
                ctx.role.as_str(),
                "ADMIN" | "DOCTOR" | "NURSE" | "CLINICIAN"
            ) {
                return Err("Clinical permission required".into());
            }
            let id = required(data, "id")?;
            if action == "patients.archive"
                && rows.iter().any(|r| {
                    r["patientId"] == id
                        && matches!(
                            status(r),
                            "Scheduled"
                                | "Confirmed"
                                | "Checked in"
                                | "Waiting"
                                | "Called"
                                | "Consultation"
                                | "Open"
                                | "Admitted"
                        )
                })
            {
                return Err("Complete or cancel outstanding care first".into());
            }
            let patient = find_mut(rows, "patient", &id)?;
            patient["status"] = json!(if action == "patients.archive" {
                "Archived"
            } else {
                "Active"
            });
            Ok(())
        }
        "appointments.book" | "appointments.hours" | "appointments.reschedule" => {
            booking(rows, ctx, action, data)
        }
        _ if action.starts_with("appointments.") || action.starts_with("queue.") => {
            visit(rows, ctx, action, data)
        }
        _ if action.starts_with("encounters.") => consultation(rows, ctx, action, data),
        _ if action.starts_with("beds.") => beds(rows, ctx, action, data),
        _ => Err("Unknown care action".into()),
    }
}

#[cfg(test)]
mod registry_tests {
    use super::*;
    #[test]
    fn assignments_require_admin_and_active_department_clinician() {
        let mut rows = vec![json!({"kind":"patient","id":"p"})];
        let mut ctx = Context {
            department: "ED".into(),
            role: "NURSE".into(),
            ..Default::default()
        };
        let mut data = json!({"patientId":"p","staffId":"u"});
        let assign = |rows: &mut Vec<Value>, ctx: &Context, data: &Value| {
            apply(rows, ctx, "patients.assign", data)
        };
        assert!(assign(&mut rows, &ctx, &data).is_err());
        ctx.role = "ADMIN".into();
        ctx.staff.push(crate::auth::UserSummary {
            user_id: "u".into(),
            username: "staff".into(),
            display_name: "Demo".into(),
            status: "ACTIVE".into(),
            roles: vec!["NURSE".into()],
            departments: vec!["ICU".into()],
        });
        assert!(assign(&mut rows, &ctx, &data).is_err());
        ctx.department = "ICU".into();
        for _ in 0..2 {
            assign(&mut rows, &ctx, &data).unwrap();
        }
        assert_eq!(rows[0]["assignedStaff"], json!(["u"]));
        data["remove"] = json!(true);
        assign(&mut rows, &ctx, &data).unwrap();
        assert_eq!(rows[0]["assignedStaff"], json!([]));
    }
    #[test]
    fn registry_preserves_identity_and_checks_duplicates() {
        let mut rows = vec![];
        let mut ctx = Context::default();
        ctx.id = "test".into();
        let data =
            json!({"name":"Example","dob":"2000-02-29","status":"Archived","mrn":"override"});
        apply(&mut rows, &ctx, "patients.register", &data).unwrap();
        assert_eq!(rows[0]["status"], "Active");
        ctx.id = "another".into();
        assert!(apply(&mut rows, &ctx, "patients.register", &data).is_err());
        let mut edit = data;
        edit["id"] = json!("test");
        edit["name"] = json!("Changed");
        edit["coverageUntil"] = json!("1999-12-31");
        assert!(apply(&mut rows, &ctx, "patients.edit", &edit).is_err());
        edit["coverageUntil"] = json!("2027-01-01");
        apply(&mut rows, &ctx, "patients.edit", &edit).unwrap();
        assert_eq!(rows[0]["mrn"], "MRN-TEST");
        assert_eq!(rows[0]["name"], "Changed");
        ctx.role = "RECEPTIONIST".into();
        assert!(apply(&mut rows, &ctx, "patients.archive", &edit).is_err());
        ctx.role = "ADMIN".into();
        apply(&mut rows, &ctx, "patients.archive", &edit).unwrap();
        let patient = json!({"patientId":"test"});
        assert!(active_patient(&rows, &patient).is_err());
        apply(&mut rows, &ctx, "patients.restore", &edit).unwrap();
        assert!(active_patient(&rows, &patient).is_ok());
        assert!(validate_day("2025-02-29").is_err());
    }
}

// Fixed half-hour slots, normalized to UTC by the date-time picker.
fn slot(data: &Value, key: &str) -> Result<String, String> {
    let v = required(data, key)?;
    if v.len() != 24
        || !v.is_ascii()
        || &v[10..11] != "T"
        || !matches!(&v[13..], ":00:00.000Z" | ":30:00.000Z")
        || !v[11..13].bytes().all(|c| c.is_ascii_digit())
        || &v[11..13] > "23"
    {
        return Err("Select a half-hour time slot".into());
    }
    validate_day(&v[..10])?;
    Ok(v)
}

fn booking(rows: &mut Vec<Value>, ctx: &Context, action: &str, data: &Value) -> Result<(), String> {
    let start = slot(data, "start")?;
    let provider = required(data, "provider")?;
    let same_provider = |r: &Value| {
        r["provider"]
            .as_str()
            .is_some_and(|p| p.to_lowercase() == provider.to_lowercase())
    };
    if action == "appointments.hours" {
        let end = slot(data, "end")?;
        if end <= start {
            return Err("Availability must end after it starts".into());
        }
        if rows.iter().any(|r| {
            r["kind"] == "availability"
                && same_provider(r)
                && r["start"].as_str().unwrap_or("") < end.as_str()
                && r["end"].as_str().unwrap_or("") > start.as_str()
        }) {
            return Err("Provider availability overlaps".into());
        }
        rows.push(
            json!({"kind":"availability","id":ctx.id,"provider":provider,"start":start,"end":end}),
        );
        return Ok(());
    }
    let id = if action == "appointments.reschedule" {
        required(data, "id")?
    } else {
        ctx.id.clone()
    };
    let patient = active_patient(rows, data)?;
    if !rows.iter().any(|r| {
        r["kind"] == "availability"
            && same_provider(r)
            && r["start"].as_str().unwrap_or("") <= start.as_str()
            && start.as_str() < r["end"].as_str().unwrap_or("")
    }) {
        return Err("Provider unavailable. Add hours or select another slot.".into());
    }
    if rows.iter().any(|r| {
        r["kind"] == "appointment"
            && r["id"] != id
            && r["start"] == start
            && (same_provider(r) || r["patientId"] == patient)
            && !matches!(status(r), "Cancelled" | "No show")
    }) {
        return Err("Provider or patient already booked for this slot".into());
    }
    if action == "appointments.reschedule" {
        let r = find_mut(rows, "appointment", &id)?;
        if r["patientId"] != patient || !matches!(status(r), "Scheduled" | "Confirmed") {
            return Err("Cannot reschedule this booking".into());
        }
        let previous = json!({"kind":"scheduleEvent","id":ctx.id,"patientId":patient,"appointmentId":id,"start":r["start"],"provider":r["provider"],"status":"Rescheduled","created":ctx.now});
        r["provider"] = json!(provider);
        r["start"] = json!(start);
        r["status"] = json!("Scheduled");
        rows.push(previous);
    } else {
        rows.push(json!({"kind":"appointment","id":id,"patientId":patient,"provider":provider,"start":start,"status":"Scheduled","created":ctx.now}));
    }
    Ok(())
}

fn visit(rows: &mut Vec<Value>, ctx: &Context, action: &str, data: &Value) -> Result<(), String> {
    let patient = active_patient(rows, data)?;
    if matches!(action, "appointments.checkin" | "queue.walkin") {
        let appointment = data["id"].as_str().unwrap_or("");
        if action == "appointments.checkin"
            && !appointment.is_empty()
            && rows.iter().any(|r| {
                r["kind"] == "queue"
                    && r["appointmentId"] == appointment
                    && r["patientId"] == patient
            })
        {
            return Ok(());
        }
        if rows.iter().any(|r| {
            r["patientId"] == patient
                && matches!(
                    status(r),
                    "Waiting" | "Called" | "Consultation" | "Open" | "Admitted"
                )
        }) {
            return Err("Patient is already in care".into());
        }
        if action == "appointments.checkin" {
            let r = find_mut(rows, "appointment", appointment)?;
            if r["patientId"] != patient || !matches!(status(r), "Scheduled" | "Confirmed") {
                return Err("Cannot check in this appointment".into());
            }
            r["status"] = json!("Checked in");
        }
        let number = rows.iter().filter(|r| r["kind"] == "queue").count() + 1;
        rows.push(json!({"kind":"queue","id":ctx.id,"number":number,"patientId":patient,"arrived":ctx.now,
            "appointmentId":if action=="appointments.checkin" {appointment} else {""},"status":"Waiting","location":"Reception"}));
        return Ok(());
    }
    let id = required(data, "id")?;
    if action.starts_with("appointments.") {
        let r = find_mut(rows, "appointment", &id)?;
        if r["patientId"] != patient {
            return Err("Invalid booking".into());
        }
        r["status"] = json!(match (action, status(r)) {
            ("appointments.confirm", "Scheduled") => "Confirmed",
            ("appointments.cancel", "Scheduled" | "Confirmed") => "Cancelled",
            ("appointments.noShow", "Confirmed") => "No show",
            _ => return Err("Invalid booking transition".into()),
        });
        return Ok(());
    }
    let r = find_mut(rows, "queue", &id)?;
    if r["patientId"] != patient {
        return Err("Invalid queue entry".into());
    }
    match (action, status(r)) {
        ("queue.call", "Waiting") => r["status"] = json!("Called"),
        ("queue.return", "Called") => r["status"] = json!("Waiting"),
        ("queue.unavailable", "Called" | "Waiting") => {
            r["status"] = json!("Unavailable");
            let appointment = r["appointmentId"].as_str().unwrap_or("").to_string();
            if !appointment.is_empty() {
                find_mut(rows, "appointment", &appointment)?["status"] = json!("No show");
            }
        }
        ("queue.transfer", "Called" | "Waiting") => {
            r["location"] = json!(required(data, "location")?)
        }
        ("queue.priority", "Waiting") => {
            if !matches!(
                ctx.role.as_str(),
                "ADMIN" | "DOCTOR" | "CLINICIAN" | "NURSE"
            ) {
                return Err("Clinical permission required".into());
            }
            r["priority"] = json!("Priority");
            rows.push(json!({"kind":"scheduleEvent","id":ctx.id,"created":ctx.now,"patientId":patient,"event":required(data,"reason")?,"status":"Priority","actor":ctx.actor}));
        }
        _ => return Err("Invalid queue action".into()),
    }
    Ok(())
}

#[cfg(test)]
mod scheduling_tests {
    use super::*;
    #[test]
    fn booking_conflicts_rescheduling_and_idempotent_checkin() {
        let mut rows = vec![
            json!({"kind":"patient","id":"p"}),
            json!({"kind":"patient","id":"q"}),
        ];
        let mut c = Context::default();
        c.id = "hours".into();
        let mut data = json!({"patientId":"p","provider":"Demo","start":"2026-07-02T09:00:00.000Z","end":"2026-07-02T10:00:00.000Z"});
        assert!(booking(&mut rows, &c, "appointments.book", &data).is_err());
        booking(&mut rows, &c, "appointments.hours", &data).unwrap();
        c.id = "book".into();
        booking(&mut rows, &c, "appointments.book", &data).unwrap();
        c.id = "other".into();
        data["patientId"] = json!("q");
        assert!(booking(&mut rows, &c, "appointments.book", &data).is_err());
        data["patientId"] = json!("p");
        data["id"] = json!("book");
        data["start"] = json!("2026-07-02T09:30:00.000Z");
        booking(&mut rows, &c, "appointments.reschedule", &data).unwrap();
        assert_eq!(rows.last().unwrap()["status"], "Rescheduled");
        c.id = "check".into();
        for _ in 0..2 {
            visit(&mut rows, &c, "appointments.checkin", &data).unwrap();
        }
        assert_eq!(rows.iter().filter(|r| r["kind"] == "queue").count(), 1);
        assert!(visit(&mut rows, &c, "appointments.cancel", &data).is_err());
        data["id"] = json!("check");
        visit(&mut rows, &c, "queue.call", &data).unwrap();
        assert!(visit(&mut rows, &c, "queue.call", &data).is_err());
        visit(&mut rows, &c, "queue.return", &data).unwrap();
        visit(&mut rows, &c, "queue.unavailable", &data).unwrap();
        assert_eq!(rows[3]["status"], "No show");
    }
}

fn consultation(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
) -> Result<(), String> {
    let patient = active_patient(rows, data)?;
    if action == "encounters.start" {
        if rows.iter().any(|r| {
            r["patientId"] == patient
                && r["kind"] == "encounter"
                && matches!(status(r), "Open" | "Admitted")
        }) {
            return Err("Patient has an active encounter".into());
        }
        let reason = required(data, "reason")?;
        let mut queue = json!(null);
        if let Some(q) = rows.iter_mut().find(|r| {
            r["patientId"] == patient
                && r["kind"] == "queue"
                && matches!(status(r), "Waiting" | "Called")
        }) {
            q["status"] = json!("Consultation");
            queue = q["id"].clone();
        }
        rows.push(
            json!({"kind":"encounter","id":ctx.id,"patientId":patient,"created":ctx.now,
            "reason":reason,"status":"Open","actor":ctx.actor,"queueId":queue}),
        );
        return Ok(());
    }
    let id = required(data, "encounterId")?;
    let encounter = find_mut(rows, "encounter", &id)?;
    if encounter["patientId"] != patient {
        return Err("Encounter does not match patient".into());
    }
    let active = matches!(status(encounter), "Open" | "Admitted");
    match action {
        "encounters.note" if active => {
            let category = required(data, "category")?;
            let text = required(data, "text")?;
            rows.push(json!({"kind":"note","id":ctx.id,"patientId":patient,"encounterId":id,"created":ctx.now,
                "category":category,"actor":ctx.actor,"text":text,"status":"Draft"}));
        }
        "encounters.sign" | "encounters.amend" => {
            let previous = required(data, "id")?;
            let note = find_mut(rows, "note", &previous)?;
            if note["encounterId"] != id {
                return Err("Note does not match encounter".into());
            }
            if action == "encounters.sign" && status(note) == "Draft" && note["actor"] == ctx.actor
            {
                note["status"] = json!("Signed");
                note["signed"] = json!(ctx.now);
            } else if action == "encounters.amend" && status(note) == "Signed" {
                let text = required(data, "text")?;
                let amended = json!({"kind":"note","id":ctx.id,"patientId":patient,"encounterId":id,
                    "category":note["category"],"created":ctx.now,"actor":ctx.actor,"text":text,"status":"Signed",
                    "signed":ctx.now,"amends":previous});
                rows.push(amended);
            } else {
                return Err(
                    "Only authors can sign their drafts. Only signed notes accept amendments."
                        .into(),
                );
            }
        }
        "encounters.document" => {
            let (name, content) = read_attachment(data)?;
            let source = required(data, "source")?;
            let category = required(data, "category")?;
            rows.push(json!({"kind":"document","id":ctx.id,"patientId":patient,"encounterId":id,
                "category":category,"name":name,"source":source,"content":content,"created":ctx.now,"actor":ctx.actor,"status":"Attached"}));
        }
        "encounters.complete" if status(encounter) == "Open" => {
            finish(rows, ctx, &id, "Completed", required(data, "summary")?)?
        }
        _ => return Err("This encounter action is unavailable".into()),
    }
    Ok(())
}

// Keep attachments as inert text. Never resolve a supplied name as a filesystem path.
fn read_attachment(data: &Value) -> Result<(String, String), String> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let name = required(data, "name")?;
    if name.len() > 200
        || !name.to_lowercase().ends_with(".txt")
        || name.contains(['/', '\\', ':'])
        || name.chars().any(char::is_control)
    {
        return Err("Choose a plain .txt file".into());
    }
    let bytes = STANDARD
        .decode(required(data, "content")?)
        .map_err(|_| "Invalid attachment encoding")?;
    if bytes.len() > 32 * 1024 {
        return Err("Attachment exceeds 32 KiB".into());
    }
    let content = String::from_utf8(bytes).map_err(|_| "Choose a UTF-8 text file")?;
    if content.trim().is_empty()
        || content
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return Err("Choose a nonempty plain text file".into());
    }
    Ok((name, content))
}

#[test]
fn attachment_is_bounded_and_stays_plain_text() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let text = "<b>Demo</b>\nŁódź";
    let mut data = json!({"name":"report.txt","content":STANDARD.encode(text)});
    assert_eq!(read_attachment(&data).unwrap().1, text);
    for bad in ["../demo.txt", "demo.exe", "demo.txt.html"] {
        data["name"] = json!(bad);
        assert!(read_attachment(&data).is_err());
    }
    data["name"] = json!("report.txt");
    for bad in [vec![0xff], vec![0], vec![b'a'; 32769]] {
        data["content"] = json!(STANDARD.encode(bad));
        assert!(read_attachment(&data).is_err());
    }
    data["content"] = json!(STANDARD.encode([b'a'; 32768]));
    assert!(read_attachment(&data).is_ok());
}

fn finish(
    rows: &mut [Value],
    ctx: &Context,
    id: &str,
    state: &str,
    summary: String,
) -> Result<(), String> {
    if rows
        .iter()
        .any(|r| r["encounterId"] == id && r["kind"] == "note" && status(r) == "Draft")
    {
        return Err("Sign outstanding drafts before closing the encounter".into());
    }
    let encounter = find_mut(rows, "encounter", id)?;
    encounter["status"] = json!(state);
    encounter["summary"] = json!(summary);
    encounter["closed"] = json!(ctx.now);
    encounter["closedBy"] = json!(ctx.actor);
    if let Some(queue) = encounter["queueId"].as_str().map(String::from) {
        let q = find_mut(rows, "queue", &queue)?;
        q["status"] = json!("Completed");
        let appt = q["appointmentId"].as_str().unwrap_or("").to_string();
        if !appt.is_empty() {
            find_mut(rows, "appointment", &appt)?["status"] = json!("Completed")
        }
    }
    Ok(())
}

#[cfg(test)]
mod visit_tests {
    use super::*;
    #[test]
    fn signs_drafts_before_closure_and_retains_amended_content() {
        let mut rows = vec![
            json!({"kind":"patient","id":"p"}),
            json!({"kind":"queue","id":"q","patientId":"p","status":"Called"}),
        ];
        let mut c = Context::default();
        c.id = "visit".into();
        let data = json!({"patientId":"p","reason":"Review","encounterId":"visit","id":"draft","text":"Original","category":"History","summary":"Summary"});
        apply(&mut rows, &c, "encounters.start", &data).unwrap();
        assert_eq!(rows[1]["status"], "Consultation");
        assert!(apply(&mut rows, &c, "encounters.start", &data).is_err());
        c.id = "draft".into();
        apply(&mut rows, &c, "encounters.note", &data).unwrap();
        assert!(apply(&mut rows, &c, "encounters.complete", &data).is_err());
        apply(&mut rows, &c, "encounters.sign", &data).unwrap();
        assert!(apply(&mut rows, &c, "encounters.sign", &data).is_err());
        apply(&mut rows, &c, "encounters.complete", &data).unwrap();
        assert_eq!(rows[1]["status"], "Completed");
        let original = rows[3].clone();
        let mut amendment = data;
        amendment["text"] = json!("Correction");
        c.id = "amend".into();
        apply(&mut rows, &c, "encounters.amend", &amendment).unwrap();
        assert_eq!(rows[3], original);
        assert_eq!(rows[4]["amends"], "draft");
    }
}

fn beds(rows: &mut Vec<Value>, ctx: &Context, action: &str, data: &Value) -> Result<(), String> {
    if action == "beds.add" {
        let name = required(data, "name")?;
        let ward = required(data, "ward")?;
        if rows.iter().any(|r| {
            r["kind"] == "bed"
                && r["name"].as_str().unwrap_or("").to_lowercase() == name.to_lowercase()
        }) {
            return Err("Bed name already used within this department".into());
        }
        rows.push(json!({"kind":"bed","name":name,"ward":ward,"status":"Available","id":ctx.id}));
        return Ok(());
    }
    if action == "beds.state" {
        let r = find_mut(rows, "bed", &required(data, "bedId")?)?;
        let next = required(data, "status")?;
        if status(r) == "Occupied"
            || !matches!(
                next.as_str(),
                "Available" | "Reserved" | "Cleaning" | "Out of service"
            )
        {
            return Err("Cannot override occupancy".into());
        }
        r["status"] = json!(next);
        return Ok(());
    }
    if !matches!(
        ctx.role.as_str(),
        "ADMIN" | "DOCTOR" | "CLINICIAN" | "NURSE"
    ) {
        return Err("Clinical permission required".into());
    }
    let id = required(data, "encounterId")?;
    let encounter = find_mut(rows, "encounter", &id)?;
    let patient = required(encounter, "patientId")?;
    let previous = encounter["bedId"].as_str().unwrap_or("").to_string();
    match (action, status(encounter)) {
        ("beds.admit", "Open") | ("beds.transfer", "Admitted") => {
            let destination = required(data, "bedId")?;
            let bed = find_mut(rows, "bed", &destination)?;
            if status(bed) != "Available" {
                return Err("Select an available bed".into());
            }
            let name = bed["name"].clone();
            bed["status"] = json!("Occupied");
            bed["patientId"] = json!(patient);
            let e = find_mut(rows, "encounter", &id)?;
            e["status"] = json!("Admitted");
            e["bedId"] = json!(destination);
            rows.push(json!({"kind":"bedEvent","id":ctx.id,"patientId":patient,"encounterId":id,
                "name":name,"previousBed":previous,"bedId":destination,"created":ctx.now,"actor":ctx.actor,"status":if previous.is_empty(){"Admitted"}else{"Transferred"}}));
        }
        ("beds.discharge", "Admitted") => {
            finish(rows, ctx, &id, "Discharged", required(data, "summary")?)?;
            let p = find_mut(rows, "patient", &patient)?;
            p["monitorId"] = Value::Null;
            rows.push(
                json!({"kind":"bedEvent","id":ctx.id,"patientId":patient,"encounterId":id,
                "previousBed":previous,"created":ctx.now,"actor":ctx.actor,"status":"Discharged"}),
            );
        }
        ("beds.link", "Admitted") => {
            let monitor = required(data, "monitorId")?;
            if !ctx.monitor_ids.contains(&monitor)
                || rows
                    .iter()
                    .any(|r| r["kind"] == "patient" && r["monitorId"] == monitor)
            {
                return Err("Select an authorized, unassigned simulation source".into());
            }
            let p = find_mut(rows, "patient", &patient)?;
            p["monitorId"] = json!(monitor);
            return Ok(());
        }
        ("beds.unlink", "Admitted") => {
            find_mut(rows, "patient", &patient)?["monitorId"] = Value::Null;
            return Ok(());
        }
        _ => return Err("Invalid admission transition".into()),
    }
    if !previous.is_empty() {
        let prior = find_mut(rows, "bed", &previous)?;
        prior["status"] = json!("Cleaning");
        prior["patientId"] = Value::Null;
    }
    Ok(())
}

#[cfg(test)]
mod admission_tests {
    use super::*;
    #[test]
    fn guarded_beds_transfer_and_discharge_release_the_link() {
        let mut rows = vec![
            json!({"kind":"patient","id":"p"}),
            json!({"kind":"encounter","id":"e","patientId":"p","status":"Open"}),
            json!({"kind":"bed","id":"a","status":"Available"}),
            json!({"kind":"bed","id":"b","status":"Reserved"}),
        ];
        let mut c = Context::default();
        c.role = "COORDINATOR".into();
        let mut args = json!({"encounterId":"e","bedId":"a","summary":"Demo","monitorId":"m","status":"Available"});
        assert!(beds(&mut rows, &c, "beds.admit", &args).is_err());
        c.role = "DOCTOR".into();
        beds(&mut rows, &c, "beds.admit", &args).unwrap();
        assert!(beds(&mut rows, &c, "beds.state", &args).is_err());
        assert!(beds(&mut rows, &c, "beds.link", &args).is_err());
        c.monitor_ids.push("m".into());
        beds(&mut rows, &c, "beds.link", &args).unwrap();
        args["bedId"] = json!("b");
        let before = rows.clone();
        assert!(beds(&mut rows, &c, "beds.transfer", &args).is_err());
        assert_eq!(rows, before);
        beds(&mut rows, &c, "beds.state", &args).unwrap();
        beds(&mut rows, &c, "beds.transfer", &args).unwrap();
        assert_eq!(rows[2]["status"], "Cleaning");
        assert_eq!(rows[3]["status"], "Occupied");
        beds(&mut rows, &c, "beds.discharge", &args).unwrap();
        assert_eq!(rows[3]["status"], "Cleaning");
        assert!(rows[0]["monitorId"].is_null());
        assert_eq!(rows[1]["status"], "Discharged");
    }
}
