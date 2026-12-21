//! Shared patient registration and appointment rules for the two PMS adapters.
use super::{Context, find_mut, required};
use serde_json::{Value, json};

pub(super) fn validate_day(day: &str) -> Result<(), String> {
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

pub(super) fn status(row: &Value) -> &str {
    row["status"].as_str().unwrap_or("")
}

pub(super) fn active_patient(rows: &[Value], data: &Value) -> Result<String, String> {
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

pub(super) fn save_patient(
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

pub(super) fn booking(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
) -> Result<(), String> {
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
