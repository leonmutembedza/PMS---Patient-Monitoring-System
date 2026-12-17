use super::*;

fn validate_day(day: &str) -> Result<(),String> {
    let bad = "Invalid calendar date";
    if !day.is_ascii() || day.len()!=10 || &day[4..5]!="-" || &day[7..8]!="-" ||
        day.bytes().filter(u8::is_ascii_digit).count()!=8 {return Err(bad.into())}
    let year = day[..4].parse::<u32>().map_err(|_| bad)?;
    let month=&day[5..7];
    let d=day[8..].parse::<u8>().map_err(|_| bad)?;
    let max = match month {
      "01"|"03"|"05"|"07"|"08"|"10"|"12"=>31,
      "04"|"06"|"09"|"11"=>30,
      "02" if year%400==0 || (year%4==0 && year%100!=0)=>29,
      "02"=>28,
      _=>0
    };
    if year==0 || d==0 || d>max {return Err(bad.into())}
    Ok(())
}

fn status(row: &Value) -> &str {
    row["status"].as_str().unwrap_or("")
}

fn active_patient(rows: &[Value], data: &Value) -> Result<String, String> {
    let id = required(data,"patientId")?;
    if rows.iter().any(|r| r["kind"]=="patient" && r["id"]==id && status(r)!="Archived") {
        Ok(id)
    } else {
        Err("Select an active patient in this department".into())
    }
}

fn save_patient(rows: &mut Vec<Value>, ctx: &Context, data: &Value, edit: bool) -> Result<(), String> {
    let name = required(data, "name")?;
    let dob = required(data, "dob")?;
    validate_day(&dob)?;
    if ctx.now.get(..10).is_some_and(|today| dob.as_str() > today) {
        return Err("Date of birth cannot be in the future".into());
    }
    let id = if edit { required(data,"id")? } else { ctx.id.clone() };
    let phone = data["phone"].as_str().unwrap_or("").trim();
    let duplicate = rows.iter().any(|r| r["kind"]=="patient" && r["id"]!=id &&
        ((r["dob"]==dob && r["name"].as_str().unwrap_or("").to_lowercase()==name.to_lowercase()) ||
        (!phone.is_empty() && r["phone"]==phone)));
    if duplicate && data["duplicateReview"]!="Separate patient" {
        return Err("Possible duplicate name and date of birth or phone number. Check existing records before choosing Separate patient.".into());
    }
    let patient = if edit {
        let patient = find_mut(rows,"patient",&id)?;
        if status(patient)=="Archived" {return Err("Restore this record before editing".into())}
        patient
    } else {
        let mrn = format!("MRN-{}", id.chars().take(10).collect::<String>().to_uppercase());
        if rows.iter().any(|r| r["kind"]=="patient" && r["mrn"]==mrn) {
            return Err("Record number conflict. Please retry.".into())
        }
        rows.push(json!({"id":id,"kind":"patient","mrn":mrn,"status":"Active","created":ctx.now}));
        rows.last_mut().unwrap()
    };
    patient["name"] = json!(name);
    patient["dob"] = json!(dob);
    for key in ["phone","email","address","emergencyContact","insurance","policy","coverageUntil","careTeam","sex"] {
        if let Some(value) = data[key].as_str() {
            patient[key] = json!(value.trim());
        }
    }
    patient["updated"] = json!(ctx.now);
    Ok(())
}

pub(super) fn apply(rows: &mut Vec<Value>, ctx: &Context, action: &str, data: &Value) -> Result<(), String> {
    match action {
        "patients.register" | "patients.edit" => save_patient(rows, ctx, data, action=="patients.edit"),
        "patients.archive" | "patients.restore" => {
            let id = required(data,"id")?;
            if action=="patients.archive" && rows.iter().any(|r| r["patientId"]==id &&
                matches!(status(r),"Scheduled"|"Confirmed"|"Checked in"|"Waiting"|"Called"|"Consultation"|"Open"|"Admitted")) {
                return Err("Complete or cancel outstanding care first".into());
            }
            let patient = find_mut(rows,"patient",&id)?;
            patient["status"] = json!(if action=="patients.archive" {"Archived"} else {"Active"});
            Ok(())
        }
        _ => Err("Unknown care action".into())
    }
}

#[cfg(test)]
mod registry_tests {
    use super::*;
    #[test]
    fn registry_preserves_identity_and_checks_duplicates() {
        let mut rows = vec![];
        let mut ctx=Context::default();
        ctx.id="test".into();
        let data=json!({"name":"Example","dob":"2000-02-29","status":"Archived","mrn":"override"});
        apply(&mut rows,&ctx,"patients.register",&data).unwrap();
        assert_eq!(rows[0]["status"],"Active");
        ctx.id="another".into();
        assert!(apply(&mut rows,&ctx,"patients.register",&data).is_err());
        let mut edit=data;
        edit["id"]=json!("test");
        edit["name"]=json!("Changed");
        apply(&mut rows,&ctx,"patients.edit",&edit).unwrap();
        assert_eq!(rows[0]["mrn"],"MRN-TEST");
        assert_eq!(rows[0]["name"],"Changed");
        apply(&mut rows,&ctx,"patients.archive",&edit).unwrap();
        let patient=json!({"patientId":"test"});
        assert!(active_patient(&rows,&patient).is_err());
        apply(&mut rows,&ctx,"patients.restore",&edit).unwrap();
        assert!(active_patient(&rows,&patient).is_ok());
        assert!(validate_day("2025-02-29").is_err());
    }
}
