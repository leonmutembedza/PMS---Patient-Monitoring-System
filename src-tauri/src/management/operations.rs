use super::*;

fn count(data: &Value, field: &str) -> Result<i64, String> {
    let n = required(data, field)?.parse::<i64>().map_err(|_| format!("Enter a whole number for {field}"))?;
    if !(1..=1_000_000).contains(&n) {
        return Err(format!("{field} must be between 1 and 1,000,000"));
    }
    Ok(n)
}

fn date(data: &Value, field: &str) -> Result<String, String> {
    let s = required(data, field)?;
    let invalid = format!("Invalid {field} date");
    let [y, m, d]: [usize; 3] = s.split('-').map(str::parse).collect::<Result<Vec<_>, _>>()
        .map_err(|_| invalid.clone())?.try_into().map_err(|_| invalid.clone())?;
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let days = [0,31,if leap {29} else {28},31,30,31,30,31,31,30,31,30,31];
    if !(1900..=9999).contains(&y) || d < 1 || d > *days.get(m).unwrap_or(&0) || s != format!("{y:04}-{m:02}-{d:02}") {
        return Err(invalid);
    }
    Ok(s)
}

fn today(ctx: &Context) -> &str {
    ctx.now.split('T').next().unwrap_or_default()
}

pub(super) fn apply(rows: &mut Vec<Value>, ctx: &Context, action: &str, data: &Value) -> Result<(), String> {
    let mut entry = match action {
        "inventory.receive" => {
            let code = required(data,"batch")?;
            if rows.iter().any(|r| r["kind"]=="batch" && r["batch"]==code) {
                return Err("Batch exists. Record a receipt against the existing batch.".into());
            }
            let expiry = date(data,"expiry")?;
            if expiry.as_str() < today(ctx) { return Err("Cannot receive expired stock".into()); }
            json!({"kind":"batch","batch":code,"name":required(data,"name")?,
                "brand":required(data,"brand")?,"form":required(data,"form")?,"strength":required(data,"strength")?,
                "supplier":required(data,"supplier")?,"quantity":count(data,"quantity")?,
                "reorderAt":count(data,"reorderAt")?,"expiry":expiry,"received":count(data,"quantity")?})
        }
        "inventory.move" => {
            let quantity = count(data,"quantity")?;
            let reason = required(data,"reason")?;
            let movement = required(data,"movement")?;
            let delta = match movement.as_str() {
                "Receipt" | "Return" | "Increase" => quantity,
                "Issue" | "Damage" | "Expiry" | "Decrease" => -quantity,
                _ => return Err("Invalid stock movement".into()),
            };
            let batch = find_mut(rows,"batch",&required(data,"batchId")?)?;
            let expired = batch["expiry"].as_str().unwrap_or("") < today(ctx);
            if expired && matches!(movement.as_str(), "Receipt" | "Issue") {
                return Err("Expired batch".into());
            }
            change_stock(batch, delta)?;
            json!({"kind":"movement","batchId":batch["id"],"batch":batch["batch"],"movement":movement,
                "change":delta,"balance":batch["quantity"],"reason":reason})
        }
        "prescriptions.order" => {
            authorize(ctx,&["DOCTOR","CLINICIAN"])?;
            let visit = open_visit(rows,&required(data,"encounterId")?)?;
            let batch = find_mut(rows,"batch",&required(data,"batchId")?)?;
            usable(batch,ctx)?;
            json!({"kind":"prescription","patientId":visit["patientId"],"encounterId":visit["id"],
                "batchId":batch["id"],"batch":batch["batch"],"name":batch["name"],"strength":batch["strength"],
                "dose":required(data,"dose")?,"quantity":count(data,"quantity")?,"status":"Ordered"})
        }
        "prescriptions.dispense" | "prescriptions.administer" => {
            let dispensing=action=="prescriptions.dispense";
            authorize(ctx, if dispensing { &["PHARMACIST"] } else { &["NURSE","DOCTOR","CLINICIAN"] })?;
            let id=required(data,"id")?;
            let order=find_mut(rows,"prescription",&id)?.clone();
            let expected=if dispensing {"Ordered"} else {"Dispensed"};
            if order["status"]!=expected {return Err(format!("Expected {expected} prescription"));}
            open_visit(rows,&required(&order,"encounterId")?)?;
            let batch=find_mut(rows,"batch",&required(&order,"batchId")?)?;
            usable(batch,ctx)?;
            let mut event=json!({"kind":"administration","prescriptionId":id,"name":order["name"],"dose":order["dose"],
                "patientId":order["patientId"],"encounterId":order["encounterId"],"batch":batch["batch"]});
            if dispensing {
                let quantity=order["quantity"].as_i64().filter(|n| *n>0).ok_or("Invalid quantity")?;
                change_stock(batch,-quantity)?;
                event["kind"]=json!("dispense");
                event["movement"]=json!("Dispense");
                event["change"]=json!(-quantity);
                event["balance"]=batch["quantity"].clone();
                event["reason"]=json!("Prescription");
            }
            find_mut(rows,"prescription",&id)?["status"]=json!(if dispensing {"Dispensed"} else {"Administered"});
            event
        }
        "laboratory.request" => {
            authorize(ctx,&["DOCTOR","CLINICIAN"])?;
            let visit=open_visit(rows,&required(data,"encounterId")?)?;
            json!({"kind":"lab","patientId":visit["patientId"],"encounterId":visit["id"],
                "name":required(data,"name")?,"status":"Requested"})
        }
        "laboratory.collect" | "laboratory.verify" | "laboratory.result" => {
            authorize(ctx,&["LAB_TECH"])?;
            let lab=find_mut(rows,"lab",&required(data,"id")?)?;
            let mut event=json!({"kind":"result","labId":lab["id"],"patientId":lab["patientId"],
                "encounterId":lab["encounterId"],"name":lab["name"]});
            match (action,lab["status"].as_str()) {
                ("laboratory.collect",Some("Requested")) => {
                    event["stage"]=json!("Collected");
                    lab["collectedAt"]=json!(ctx.now);
                }
                ("laboratory.verify",Some("Reported")) => {
                    event["stage"]=json!("Verified");
                    event["resultId"]=lab["resultId"].clone();
                }
                ("laboratory.result",Some("Collected" | "Verified")) => {
                    for key in ["value","units","reference","source"] {
                        event[key]=json!(required(data,key)?);
                    }
                    if lab["status"]=="Verified" {
                        event["amendment"]=json!(required(data,"amendment")?);
                        event["replaces"]=lab["resultId"].clone();
                    }
                    lab["resultId"]=json!(ctx.id);
                    event["stage"]=json!("Reported");
                }
                _ => return Err("Invalid laboratory transition".into()),
            }
            lab["status"]=event["stage"].clone();
            event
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
    let balance = batch["quantity"].as_i64().and_then(|n| n.checked_add(delta))
        .filter(|n| (0..=1_000_000_000).contains(n)).ok_or("Insufficient stock or stock limit exceeded")?;
    batch["quantity"] = json!(balance);
    Ok(())
}

#[cfg(test)]
fn demo() -> Context {
    Context { now: "2026-01-01T12:00:00Z".into(), role:"ADMIN".into(), id:"new".into(), ..Context::default() }
}

#[test]
fn stock_limits_and_expired_batches() {
    assert!(date(&json!({"expiry":"2026-02-29"}),"expiry").is_err());
    let mut rows = vec![json!({"kind":"batch","id":"b","quantity":2,"expiry":"2026-02-01"})];
    let mut issue = json!({"movement":"Issue","batchId":"b","quantity":"3","reason":"demo"});
    assert!(apply(&mut rows,&demo(),"inventory.move",&issue).is_err());
    assert_eq!(rows[0]["quantity"],2);
    issue["quantity"]=json!("2");
    rows[0]["expiry"]=json!("2025-01-01");
    assert!(apply(&mut rows,&demo(),"inventory.move",&issue).is_err());
    issue["movement"]=json!("Expiry");
    apply(&mut rows,&demo(),"inventory.move",&issue).unwrap();
    assert_eq!(rows[0]["quantity"],0);
    assert_eq!(rows[1]["change"],-2);
}

fn authorize(ctx:&Context,roles:&[&str])->Result<(),String> {
    if ctx.role!="ADMIN" && !roles.contains(&ctx.role.as_str()) { return Err("Action not permitted".into()); }
    Ok(())
}

fn open_visit(rows:&mut [Value], id:&str)->Result<Value,String> {
    let visit=find_mut(rows,"encounter",id)?;
    if visit["status"]!="Open" && visit["status"]!="Admitted" { return Err("Active encounter required".into()); }
    Ok(visit.clone())
}

fn usable(batch:&Value,ctx:&Context)->Result<(),String> {
    if batch["expiry"].as_str().unwrap_or("")<today(ctx) {return Err("Expired batch".into());}
    Ok(())
}

#[test]
fn dispense_once_then_administer() {
    let mut rows=vec![json!({"kind":"batch","id":"b","expiry":"2027-01-01","quantity":3}),
        json!({"kind":"encounter","id":"e","patientId":"p","status":"Open"})];
    let order=json!({"batchId":"b","encounterId":"e","quantity":"2","dose":"Demo"});
    apply(&mut rows,&demo(),"prescriptions.order",&order).unwrap();
    let data=json!({"id":"new"});
    let mut nurse=demo();
    nurse.role="NURSE".into();
    assert!(apply(&mut rows,&nurse,"prescriptions.dispense",&data).is_err());
    assert!(apply(&mut rows,&nurse,"prescriptions.administer",&data).is_err());
    apply(&mut rows,&demo(),"prescriptions.dispense",&data).unwrap();
    assert!(apply(&mut rows,&demo(),"prescriptions.dispense",&data).is_err());
    apply(&mut rows,&nurse,"prescriptions.administer",&data).unwrap();
    assert_eq!(rows[0]["quantity"],1);
    assert_eq!(rows[2]["status"],"Administered");
}

#[test]
fn results_require_units_and_reverification_after_amendment() {
    let mut rows=vec![json!({"kind":"lab","id":"l","status":"Requested"})];
    let mut data=json!({"id":"l","value":"demo","reference":"test","source":"fixture"});
    assert!(apply(&mut rows,&demo(),"laboratory.verify",&data).is_err());
    apply(&mut rows,&demo(),"laboratory.collect",&data).unwrap();
    assert!(apply(&mut rows,&demo(),"laboratory.result",&data).is_err());
    data["units"]=json!("unit");
    apply(&mut rows,&demo(),"laboratory.result",&data).unwrap();
    apply(&mut rows,&demo(),"laboratory.verify",&data).unwrap();
    assert!(apply(&mut rows,&demo(),"laboratory.result",&data).is_err());
    data["amendment"]=json!("Correction");
    data["value"]=json!("revised");
    apply(&mut rows,&demo(),"laboratory.result",&data).unwrap();
    assert_eq!(rows[2]["value"],"demo");
    assert_eq!(rows[0]["status"],"Reported");
}
