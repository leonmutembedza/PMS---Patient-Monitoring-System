use super::*;

fn count(data: &Value, field: &str) -> Result<i64, String> {
    let n = required(data, field)?
        .parse::<i64>()
        .map_err(|_| format!("Enter a whole number for {field}"))?;
    if !(1..=1_000_000).contains(&n) {
        return Err(format!("{field} must be between 1 and 1,000,000"));
    }
    Ok(n)
}

fn date(data: &Value, field: &str) -> Result<String, String> {
    let s = required(data, field)?;
    let invalid = format!("Invalid {field} date");
    let [y, m, d]: [usize; 3] = s
        .split('-')
        .map(str::parse)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid.clone())?
        .try_into()
        .map_err(|_| invalid.clone())?;
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let days = [
        0,
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    if !(1900..=9999).contains(&y)
        || d < 1
        || d > *days.get(m).unwrap_or(&0)
        || s != format!("{y:04}-{m:02}-{d:02}")
    {
        return Err(invalid);
    }
    Ok(s)
}

fn today(ctx: &Context) -> &str {
    ctx.now.split('T').next().unwrap_or_default()
}

pub(super) fn apply(
    rows: &mut Vec<Value>,
    ctx: &Context,
    action: &str,
    data: &Value,
) -> Result<(), String> {
    let mut entry = match action {
        "inventory.receive" => {
            let code = required(data, "batch")?;
            if rows
                .iter()
                .any(|r| r["kind"] == "batch" && r["batch"] == code)
            {
                return Err("Batch exists. Record a receipt against the existing batch.".into());
            }
            let expiry = date(data, "expiry")?;
            if expiry.as_str() < today(ctx) {
                return Err("Cannot receive expired stock".into());
            }
            json!({"kind":"batch","batch":code,"name":required(data,"name")?,
                "brand":required(data,"brand")?,"form":required(data,"form")?,"strength":required(data,"strength")?,
                "supplier":required(data,"supplier")?,"quantity":count(data,"quantity")?,
                "reorderAt":count(data,"reorderAt")?,"expiry":expiry,"received":count(data,"quantity")?})
        }
        "inventory.move" => {
            let quantity = count(data, "quantity")?;
            let reason = required(data, "reason")?;
            let movement = required(data, "movement")?;
            let delta = match movement.as_str() {
                "Receipt" | "Return" | "Increase" => quantity,
                "Issue" | "Damage" | "Expiry" | "Decrease" => -quantity,
                _ => return Err("Invalid stock movement".into()),
            };
            let batch = find_mut(rows, "batch", &required(data, "batchId")?)?;
            let expired = batch["expiry"].as_str().unwrap_or("") < today(ctx);
            if expired && matches!(movement.as_str(), "Receipt" | "Issue") {
                return Err("Expired batch".into());
            }
            change_stock(batch, delta)?;
            json!({"kind":"movement","batchId":batch["id"],"batch":batch["batch"],"movement":movement,
                "change":delta,"balance":batch["quantity"],"reason":reason})
        }
        "prescriptions.order" => {
            authorize(ctx, &["DOCTOR", "CLINICIAN"])?;
            let visit = open_visit(rows, &required(data, "encounterId")?)?;
            let batch = find_mut(rows, "batch", &required(data, "batchId")?)?;
            usable(batch, ctx)?;
            json!({"kind":"prescription","patientId":visit["patientId"],"encounterId":visit["id"],
                "batchId":batch["id"],"batch":batch["batch"],"name":batch["name"],"strength":batch["strength"],
                "dose":required(data,"dose")?,"quantity":count(data,"quantity")?,"status":"Ordered"})
        }
        "prescriptions.dispense" | "prescriptions.administer" => {
            let dispensing = action == "prescriptions.dispense";
            authorize(
                ctx,
                if dispensing {
                    &["PHARMACIST"]
                } else {
                    &["NURSE", "DOCTOR", "CLINICIAN"]
                },
            )?;
            let id = required(data, "id")?;
            let order = find_mut(rows, "prescription", &id)?.clone();
            let expected = if dispensing { "Ordered" } else { "Dispensed" };
            if order["status"] != expected {
                return Err(format!("Expected {expected} prescription"));
            }
            open_visit(rows, &required(&order, "encounterId")?)?;
            let batch = find_mut(rows, "batch", &required(&order, "batchId")?)?;
            usable(batch, ctx)?;
            let mut event = json!({"kind":"administration","prescriptionId":id,"name":order["name"],"dose":order["dose"],
                "patientId":order["patientId"],"encounterId":order["encounterId"],"batch":batch["batch"]});
            if dispensing {
                let quantity = order["quantity"]
                    .as_i64()
                    .filter(|n| *n > 0)
                    .ok_or("Invalid quantity")?;
                change_stock(batch, -quantity)?;
                event["kind"] = json!("dispense");
                event["movement"] = json!("Dispense");
                event["change"] = json!(-quantity);
                event["balance"] = batch["quantity"].clone();
                event["reason"] = json!("Prescription");
            }
            find_mut(rows, "prescription", &id)?["status"] = json!(if dispensing {
                "Dispensed"
            } else {
                "Administered"
            });
            event
        }
        "laboratory.request" => {
            authorize(ctx, &["DOCTOR", "CLINICIAN"])?;
            let visit = open_visit(rows, &required(data, "encounterId")?)?;
            json!({"kind":"lab","patientId":visit["patientId"],"encounterId":visit["id"],
                "name":required(data,"name")?,"status":"Requested"})
        }
        "laboratory.collect" | "laboratory.verify" | "laboratory.result" => {
            authorize(ctx, &["LAB_TECH"])?;
            let lab = find_mut(rows, "lab", &required(data, "id")?)?;
            let mut event = json!({"kind":"result","labId":lab["id"],"patientId":lab["patientId"],
                "encounterId":lab["encounterId"],"name":lab["name"]});
            match (action, lab["status"].as_str()) {
                ("laboratory.collect", Some("Requested")) => {
                    event["stage"] = json!("Collected");
                    lab["collectedAt"] = json!(ctx.now);
                }
                ("laboratory.verify", Some("Reported")) => {
                    event["stage"] = json!("Verified");
                    event["resultId"] = lab["resultId"].clone();
                }
                ("laboratory.result", Some("Collected" | "Verified")) => {
                    for key in ["value", "units", "reference", "source"] {
                        event[key] = json!(required(data, key)?);
                    }
                    if lab["status"] == "Verified" {
                        event["amendment"] = json!(required(data, "amendment")?);
                        event["replaces"] = lab["resultId"].clone();
                    }
                    lab["resultId"] = json!(ctx.id);
                    event["stage"] = json!("Reported");
                }
                _ => return Err("Invalid laboratory transition".into()),
            }
            lab["status"] = event["stage"].clone();
            event
        }
        "equipment.register" => {
            let serial = required(data, "serial")?;
            if rows
                .iter()
                .any(|r| r["kind"] == "asset" && r["serial"] == serial)
            {
                return Err("Duplicate serial".into());
            }
            json!({"kind":"asset","name":required(data,"name")?,"serial":serial,
                "condition":required(data,"condition")?,"maintenance":date(data,"maintenance")?,"status":"Available"})
        }
        "equipment.lend" => {
            let patient = required(data, "patientId")?;
            find_mut(rows, "patient", &patient)?;
            let due = date(data, "due")?;
            let asset = find_mut(rows, "asset", &required(data, "assetId")?)?;
            if asset["status"] != "Available"
                || due.as_str() < today(ctx)
                || due.as_str() >= asset["maintenance"].as_str().unwrap_or("")
            {
                return Err("Select an available asset and return date before maintenance".into());
            }
            asset["status"] = json!("On loan");
            json!({"kind":"loan","assetId":asset["id"],"serial":asset["serial"],"patientId":patient,"due":due})
        }
        "equipment.return" => {
            let loan = find_mut(rows, "loan", &required(data, "id")?)?.clone();
            if !loan["returned"].is_null() {
                return Err("Asset already returned".into());
            }
            let condition = required(data, "condition")?;
            let status = required(data, "status")?;
            if status != "Available" && status != "Maintenance" {
                return Err("Invalid asset status".into());
            }
            let asset = find_mut(rows, "asset", &required(&loan, "assetId")?)?;
            asset["condition"] = json!(condition);
            asset["status"] = json!(status);
            find_mut(rows, "loan", &required(data, "id")?)?["returned"] = json!(ctx.now);
            json!({"kind":"assetreturn","serial":loan["serial"],"condition":condition,"status":status,"loanId":loan["id"]})
        }
        "equipment.service" => {
            let next = date(data, "maintenance")?;
            let condition = required(data, "condition")?;
            let asset = find_mut(rows, "asset", &required(data, "assetId")?)?;
            if asset["status"] == "On loan" || next.as_str() <= today(ctx) {
                return Err("Return the device and select a future service date".into());
            }
            asset["status"] = json!("Available");
            asset["maintenance"] = json!(next);
            asset["condition"] = json!(condition);
            json!({"kind":"assetreturn","serial":asset["serial"],"condition":condition,"status":"Serviced"})
        }
        "billing.service" => {
            let name = required(data, "name")?;
            if rows
                .iter()
                .any(|r| r["kind"] == "service" && r["name"] == name)
            {
                return Err("Service exists".into());
            }
            json!({"kind":"service","name":name,"price":cents(data,"priceUsd")?,"currency":"USD"})
        }
        "billing.invoice" => {
            let patient = required(data, "patientId")?;
            find_mut(rows, "patient", &patient)?;
            let units = count(data, "quantity")?;
            let service = find_mut(rows, "service", &required(data, "serviceId")?)?;
            let total = service["price"]
                .as_i64()
                .and_then(|price| price.checked_mul(units))
                .filter(|n| (1..=100_000_000_000).contains(n))
                .ok_or("Invoice outside demo limit")?;
            json!({"kind":"invoice","patientId":patient,"service":service["name"],"price":service["price"],"quantity":units,
                "total":total,"paid":0,"currency":"USD","claim":"None"})
        }
        "billing.payment" => {
            let reference = required(data, "reference")?;
            if rows
                .iter()
                .any(|r| r["kind"] == "payment" && r["reference"] == reference)
            {
                return Err("Payment reference already used".into());
            }
            let amount = cents(data, "amountUsd")?;
            let event = required(data, "event")?;
            let reason = required(data, "reason")?;
            let invoice = find_mut(rows, "invoice", &required(data, "invoiceId")?)?;
            if invoice["checkoutLocked"] == true {
                return Err("Check the outstanding PesePay checkout first".into());
            }
            if event == "Payment"
                && invoice["appointmentId"].is_string()
                && invoice["claim"] == "Submitted"
            {
                return Err("Record the insurer decision first".into());
            }
            let total = invoice["total"].as_i64().ok_or("Missing invoice total")?;
            let paid = invoice["paid"]
                .as_i64()
                .ok_or("Missing invoice amount paid")?;
            let (cash, adjustment) = match event.as_str() {
                "Payment" => (amount, 0),
                "Refund" => (-amount, 0),
                "Credit" => (0, -amount),
                "Charge" => (0, amount),
                _ => return Err("Unknown transaction".into()),
            };
            let new_paid = paid.checked_add(cash).ok_or("Payment limit exceeded")?;
            let new_total = total
                .checked_add(adjustment)
                .ok_or("Invoice limit exceeded")?;
            if new_paid < 0 || new_paid > new_total || new_total > 100_000_000_000 {
                return Err("Transaction exceeds available balance or demo limit".into());
            }
            invoice["total"] = json!(new_total);
            invoice["paid"] = json!(new_paid);
            if invoice["appointmentId"].is_string()
                && event == "Payment"
                && invoice["claim"] != "Approved"
            {
                invoice["method"] = json!("Manual");
            }
            json!({"kind":"payment","event":event,"reference":reference,"reason":reason,
                "invoiceId":invoice["id"],"patientId":invoice["patientId"],"service":invoice["service"],
                "amount":cash,"adjustment":adjustment,"balance":new_total-new_paid,"currency":"USD"})
        }
        "billing.claim" => {
            let status = required(data, "status")?;
            let policy = required(data, "policy")?;
            let invoice = find_mut(rows, "invoice", &required(data, "invoiceId")?)?;
            if invoice["checkoutLocked"] == true
                || (invoice["appointmentId"].is_string() && invoice["paid"] == invoice["total"])
            {
                return Err("No claim can be submitted for this invoice".into());
            }
            if invoice["appointmentId"].is_string() && status == "Submitted" {
                invoice["method"] = json!("Medical insurance");
            }
            match (invoice["claim"].as_str(), status.as_str()) {
                (Some("None" | "Denied"), "Submitted")
                | (Some("Submitted"), "Approved" | "Denied") => (),
                _ => return Err("Submit the claim before recording a decision".into()),
            }
            invoice["claim"] = json!(status);
            json!({"kind":"claim","policy":policy,"invoiceId":invoice["id"],"patientId":invoice["patientId"],"status":status})
        }
        "billing.receipt" => {
            authorize(ctx, &["ACCOUNTANT"])?;
            let payment = find_mut(rows, "payment", &required(data, "id")?)?;
            json!({"kind":"export","report":"receipt","paymentId":payment["id"]})
        }
        "expenses.record" => {
            let category = required(data, "category")?;
            let reference = required(data, "reference")?;
            if rows
                .iter()
                .any(|r| r["kind"] == "expense" && r["reference"] == reference)
            {
                return Err("Expense already recorded".into());
            }
            json!({"kind":"expense","category":category,"reference":reference,
                "description":required(data,"description")?,"amount":cents(data,"amountUsd")?,"currency":"USD"})
        }
        "reports.export" => {
            authorize(ctx, &["ACCOUNTANT"])?;
            json!({"kind":"export","report":"department financial summary"})
        }
        _ => return Err("Unsupported operation".into()),
    };
    entry["id"] = json!(ctx.id);
    entry["actor"] = json!(ctx.actor);
    entry["at"] = json!(ctx.now);
    rows.push(entry);
    Ok(())
}

fn change_stock(batch: &mut Value, delta: i64) -> Result<(), String> {
    let balance = batch["quantity"]
        .as_i64()
        .and_then(|n| n.checked_add(delta))
        .filter(|n| (0..=1_000_000_000).contains(n))
        .ok_or("Insufficient stock or stock limit exceeded")?;
    batch["quantity"] = json!(balance);
    Ok(())
}

#[cfg(test)]
fn demo() -> Context {
    Context {
        now: "2026-01-01T12:00:00Z".into(),
        role: "ADMIN".into(),
        id: "new".into(),
        ..Context::default()
    }
}

#[test]
fn stock_limits_and_expired_batches() {
    assert!(date(&json!({"expiry":"2026-02-29"}), "expiry").is_err());
    let mut rows = vec![json!({"kind":"batch","id":"b","quantity":2,"expiry":"2026-02-01"})];
    let mut issue = json!({"movement":"Issue","batchId":"b","quantity":"3","reason":"demo"});
    assert!(apply(&mut rows, &demo(), "inventory.move", &issue).is_err());
    assert_eq!(rows[0]["quantity"], 2);
    issue["quantity"] = json!("2");
    rows[0]["expiry"] = json!("2025-01-01");
    assert!(apply(&mut rows, &demo(), "inventory.move", &issue).is_err());
    issue["movement"] = json!("Expiry");
    apply(&mut rows, &demo(), "inventory.move", &issue).unwrap();
    assert_eq!(rows[0]["quantity"], 0);
    assert_eq!(rows[1]["change"], -2);
}

fn authorize(ctx: &Context, roles: &[&str]) -> Result<(), String> {
    if ctx.role != "ADMIN" && !roles.contains(&ctx.role.as_str()) {
        return Err("Action not permitted".into());
    }
    Ok(())
}

fn open_visit(rows: &mut [Value], id: &str) -> Result<Value, String> {
    let visit = find_mut(rows, "encounter", id)?;
    if visit["status"] != "Open" && visit["status"] != "Admitted" {
        return Err("Active encounter required".into());
    }
    Ok(visit.clone())
}

fn usable(batch: &Value, ctx: &Context) -> Result<(), String> {
    if batch["expiry"].as_str().unwrap_or("") < today(ctx) {
        return Err("Expired batch".into());
    }
    Ok(())
}

#[test]
fn dispense_once_then_administer() {
    let mut rows = vec![
        json!({"kind":"batch","id":"b","expiry":"2027-01-01","quantity":3}),
        json!({"kind":"encounter","id":"e","patientId":"p","status":"Open"}),
    ];
    let order = json!({"batchId":"b","encounterId":"e","quantity":"2","dose":"Demo"});
    apply(&mut rows, &demo(), "prescriptions.order", &order).unwrap();
    let data = json!({"id":"new"});
    let mut nurse = demo();
    nurse.role = "NURSE".into();
    assert!(apply(&mut rows, &nurse, "prescriptions.dispense", &data).is_err());
    assert!(apply(&mut rows, &nurse, "prescriptions.administer", &data).is_err());
    apply(&mut rows, &demo(), "prescriptions.dispense", &data).unwrap();
    assert!(apply(&mut rows, &demo(), "prescriptions.dispense", &data).is_err());
    apply(&mut rows, &nurse, "prescriptions.administer", &data).unwrap();
    assert_eq!(rows[0]["quantity"], 1);
    assert_eq!(rows[2]["status"], "Administered");
}

#[test]
fn results_require_units_and_reverification_after_amendment() {
    let mut rows = vec![json!({"kind":"lab","id":"l","status":"Requested"})];
    let mut data = json!({"id":"l","value":"demo","reference":"test","source":"fixture"});
    assert!(apply(&mut rows, &demo(), "laboratory.verify", &data).is_err());
    apply(&mut rows, &demo(), "laboratory.collect", &data).unwrap();
    assert!(apply(&mut rows, &demo(), "laboratory.result", &data).is_err());
    data["units"] = json!("unit");
    apply(&mut rows, &demo(), "laboratory.result", &data).unwrap();
    apply(&mut rows, &demo(), "laboratory.verify", &data).unwrap();
    assert!(apply(&mut rows, &demo(), "laboratory.result", &data).is_err());
    data["amendment"] = json!("Correction");
    data["value"] = json!("revised");
    apply(&mut rows, &demo(), "laboratory.result", &data).unwrap();
    assert_eq!(rows[2]["value"], "demo");
    assert_eq!(rows[0]["status"], "Reported");
}

#[test]
fn loan_cannot_overlap_or_cross_maintenance() {
    let mut rows = vec![
        json!({"kind":"asset","id":"a","maintenance":"2026-03-01","status":"Available"}),
        json!({"kind":"patient","id":"p"}),
    ];
    let mut data = json!({"patientId":"p","assetId":"a","due":"2026-03-01"});
    assert!(apply(&mut rows, &demo(), "equipment.lend", &data).is_err());
    data["due"] = json!("2026-01-02");
    apply(&mut rows, &demo(), "equipment.lend", &data).unwrap();
    assert!(apply(&mut rows, &demo(), "equipment.lend", &data).is_err());
    let ret = json!({"id":"new","condition":"Demo","status":"Maintenance"});
    apply(&mut rows, &demo(), "equipment.return", &ret).unwrap();
    assert!(apply(&mut rows, &demo(), "equipment.return", &ret).is_err());
    assert_eq!(rows[0]["status"], "Maintenance");
}

pub(super) fn cents(data: &Value, key: &str) -> Result<i64, String> {
    let money = required(data, key)?;
    let (whole, frac) = money.split_once('.').unwrap_or((&money, "00"));
    if whole.is_empty()
        || !(1..=2).contains(&frac.len())
        || !whole
            .bytes()
            .chain(frac.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return Err("Use a positive USD amount with up to two decimals".into());
    }
    format!("{whole}{frac:0<2}")
        .parse::<i64>()
        .ok()
        .filter(|n| (1..=100_000_000_000).contains(n))
        .ok_or("Amount outside demo range".into())
}

#[test]
fn payment_retries_refunds_and_adjustments_reconcile() {
    let mut rows = vec![json!({"kind":"invoice","id":"i","total":1050,"paid":0,"claim":"None"})];
    for amount in ["0", "-1", "1.555", "1e5", "1.", "1.2.3", "99"] {
        let p = json!({"invoiceId":"i","amountUsd":amount,"reference":"r","event":"Payment","reason":"test"});
        assert!(apply(&mut rows, &demo(), "billing.payment", &p).is_err());
    }
    let mut p = json!({"invoiceId":"i","amountUsd":"5.1","reference":"r","event":"Payment","reason":"demo"});
    apply(&mut rows, &demo(), "billing.payment", &p).unwrap();
    assert!(apply(&mut rows, &demo(), "billing.payment", &p).is_err());
    assert_eq!(rows[0]["paid"], 510);
    p["event"] = json!("Refund");
    p["reference"] = json!("refund");
    p["amountUsd"] = json!("5.11");
    assert!(apply(&mut rows, &demo(), "billing.payment", &p).is_err());
    p["amountUsd"] = json!("0.01");
    apply(&mut rows, &demo(), "billing.payment", &p).unwrap();
    p["event"] = json!("Credit");
    p["reference"] = json!("credit");
    apply(&mut rows, &demo(), "billing.payment", &p).unwrap();
    assert_eq!(rows[0]["paid"], 509);
    assert_eq!(rows[0]["total"], 1049);
    assert_eq!(rows[3]["balance"], 540);
    let mut claim = json!({"invoiceId":"i","status":"Approved","policy":"demo"});
    assert!(apply(&mut rows, &demo(), "billing.claim", &claim).is_err());
    claim["status"] = json!("Submitted");
    apply(&mut rows, &demo(), "billing.claim", &claim).unwrap();
    assert_eq!(rows[0]["claim"], "Submitted");
}

#[test]
fn record_expenses_once() {
    let mut rows = vec![];
    let expense =
        json!({"category":"Inventory","description":"demo","amountUsd":"4.09","reference":"test"});
    apply(&mut rows, &demo(), "expenses.record", &expense).unwrap();
    assert!(apply(&mut rows, &demo(), "expenses.record", &expense).is_err());
    assert_eq!(rows[0]["amount"], 409);
}

#[test]
fn restrict_reports() {
    let mut rows = vec![];
    let mut doctor = demo();
    doctor.role = "DOCTOR".into();
    assert!(apply(&mut rows, &doctor, "reports.export", &json!({})).is_err());
    apply(&mut rows, &demo(), "reports.export", &json!({})).unwrap();
    assert_eq!(rows[0]["kind"], "export");
}
