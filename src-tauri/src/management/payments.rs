use super::*;

fn authorize(ctx: &Context) -> Result<(), String> {
    match ctx.role.as_str() {
        "ADMIN" | "RECEPTIONIST" => Ok(()),
        _ => Err("Appointment payment denied".into()),
    }
}

fn balance(invoice: &Value) -> Result<i64, String> {
    let total = invoice["total"].as_i64().ok_or("Missing invoice total")?;
    let due = total - invoice["paid"].as_i64().ok_or("Missing invoice balance")?;
    if due <= 0 {
        return Err("Invoice already settled".into());
    }
    Ok(due)
}

fn post(
    rows: &mut Vec<Value>,
    ctx: &Context,
    id: &str,
    reference: &str,
    method: &str,
) -> Result<(), String> {
    let invoice = find_mut(rows, "invoice", id)?;
    let due = balance(invoice)?;
    let amount = format!("{}.{:02}", due / 100, due % 100);
    operations::apply(
        rows,
        ctx,
        "billing.payment",
        &json!({
            "invoiceId":id, "event":"Payment","amountUsd":amount,"reference":reference,
            "reason":format!("Appointment · {method}")
        }),
    )?;
    rows.last_mut().unwrap()["method"] = json!(method);
    find_mut(rows, "invoice", id)?["method"] = json!(method);
    Ok(())
}

// The booking, invoice and any cash receipt or claim share execute's SQLite transaction.
pub(super) fn collect(
    rows: &mut Vec<Value>,
    ctx: &Context,
    appointment: &str,
    data: &Value,
) -> Result<(), String> {
    authorize(ctx)?;
    let visit = find_mut(rows, "appointment", appointment)?;
    if !matches!(
        visit["status"].as_str(),
        Some("Scheduled" | "Confirmed" | "Checked in" | "Completed")
    ) {
        return Err("This appointment cannot be charged".into());
    }
    let patient = required(visit, "patientId")?;
    let method = required(data, "method")?;
    let id = if let Some(inv) = rows
        .iter()
        .find(|r| r["kind"] == "invoice" && r["appointmentId"] == appointment)
    {
        if inv["patientId"] != patient || inv["currency"] != "USD" {
            return Err("Invalid invoice".into());
        }
        if inv["checkoutLocked"] == true
            || matches!(inv["claim"].as_str(), Some("Submitted" | "Approved"))
        {
            return Err("Resolve the existing payment or claim first".into());
        }
        let due = balance(inv)?;
        if data["invoiceId"] != inv["id"] || data["due"] != due {
            return Err("Refresh the invoice before collecting payment".into());
        }
        required(inv, "id")?
    } else {
        if data["invoiceId"].is_string() {
            return Err("Appointment invoice missing".into());
        }
        let fee = operations::cents(data, "amountUsd")?;
        let id = Uuid::new_v4().to_string();
        rows.push(
            json!({"kind":"invoice","id":id,"actor":ctx.actor,"at":ctx.now,
            "appointmentId":appointment,"patientId":patient,"service":"Appointment","price":fee,
            "quantity":1,"total":fee,"paid":0,"currency":"USD","claim":"None"}),
        );
        id
    };
    let invoice = find_mut(rows, "invoice", &id)?;
    invoice["method"] = json!(method);
    match method.as_str() {
        "Cash" if data["received"] == true => {
            post(rows, ctx, &id, &format!("CASH-{}", ctx.id), "Cash")?;
        }
        "Medical insurance" => {
            let insurer = required(data, "insurer")?;
            let policy = required(data, "policy")?;
            if insurer.len() > 120 || policy.len() > 120 {
                return Err("Insurer or policy too long".into());
            }
            operations::apply(
                rows,
                ctx,
                "billing.claim",
                &json!({"invoiceId":id,"status":"Submitted","policy":policy}),
            )?;
            rows.last_mut().unwrap()["insurer"] = json!(insurer);
        }
        "PesePay" => {
            invoice["gatewayRef"] = Value::Null;
            invoice["checkoutStatus"] = json!("Ready");
            invoice["attemptId"] = json!(Uuid::new_v4().to_string());
        }
        _ => return Err("Select a payment method and confirm any cash received".into()),
    }
    if method != "PesePay" && ctx.id == appointment {
        rows.last_mut().unwrap()["id"] = json!(Uuid::new_v4().to_string());
    }
    Ok(())
}

pub(super) fn checkout(
    rows: &mut Vec<Value>,
    ctx: &Context,
    data: &Value,
    result: Option<&Value>,
) -> Result<(), String> {
    authorize(ctx)?;
    let id = required(data, "invoiceId")?;
    let invoice = find_mut(rows, "invoice", &id)?;
    let appointment = required(invoice, "appointmentId")?;
    let attempt = required(invoice, "attemptId")?;
    let amount = balance(invoice)?;
    if invoice["method"] != "PesePay"
        || invoice["currency"] != "USD"
        || !matches!(invoice["claim"].as_str(), Some("None" | "Denied"))
        || (invoice["checkoutLocked"] != true && invoice["checkoutStatus"] != "Ready")
    {
        return Err("Select PesePay on an unpaid appointment".into());
    }
    if let Some(reply) = result {
        if invoice["checkoutLocked"] != true
            || reply["attemptId"] != attempt
            || reply["amount"] != amount
            || reply["currency"] != "USD"
        {
            return Err("Checkout details do not match the invoice".into());
        }
        let reference = required(reply, "reference")?;
        if invoice["gatewayRef"].is_string() && invoice["gatewayRef"] != reference {
            return Err("Unexpected PesePay reference".into());
        }
        invoice["gatewayRef"] = json!(reference);
        let status = required(reply, "status")?;
        invoice["checkoutStatus"] = json!(status);
        match status.as_str() {
            "SUCCESS" => {
                invoice["checkoutLocked"] = json!(false);
                post(rows, ctx, &id, &format!("PESEPAY-{reference}"), "PesePay")?;
            }
            "FAILED"
            | "CANCELLED"
            | "REVERSED"
            | "TERMINATED"
            | "TIME_OUT"
            | "CLOSED"
            | "CLOSED_PERIOD_ELAPSED"
            | "INSUFFICIENT_FUNDS"
            | "ERROR"
            | "DECLINED"
            | "AUTHORIZATION_FAILED"
            | "SERVICE_UNAVAILABLE" => invoice["checkoutLocked"] = json!(false),
            _ => (),
        }
    } else {
        if data["checkOnly"] == true && invoice["checkoutLocked"] != true {
            return Err("Open checkout first".into());
        }
        let locked = invoice["checkoutLocked"] == true;
        if !locked
            && rows.iter().any(|r| {
                r["kind"] == "appointment"
                    && r["id"] == appointment
                    && matches!(r["status"].as_str(), Some("Cancelled" | "No show"))
            })
        {
            return Err("This appointment cannot be charged".into());
        }
        let invoice = find_mut(rows, "invoice", &id)?;
        invoice["checkoutLocked"] = json!(true);
        invoice["checkoutStatus"] = json!("Pending");
    }
    Ok(())
}

pub(super) async fn request(invoice: &Value, check_only: bool) -> Result<Value, String> {
    let (url, token) = config()?;
    let body = json!({"attemptId":required(invoice,"attemptId")?,"amount":balance(invoice)?,"checkOnly":check_only});
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(22))
        .build()
        .map_err(|_| "Payment client unavailable")?;
    let response = client
        .post(url)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|_| "PesePay gateway unavailable. Resume this checkout to reconcile it.")?;
    if !response.status().is_success() {
        return Err("PesePay gateway could not verify the checkout. Check configuration and retry this attempt.".into());
    }
    let result: Value = response
        .json()
        .await
        .map_err(|_| "Unreadable PesePay result")?;
    if let Some(link) = result["redirectUrl"].as_str() {
        let url = url::Url::parse(link).map_err(|_| "Invalid checkout URL")?;
        if url.scheme() != "https"
            || !url
                .host_str()
                .is_some_and(|host| host.ends_with(".pesepay.com"))
        {
            return Err("Unexpected checkout destination".into());
        }
    }
    Ok(result)
}

pub(super) fn config() -> Result<(url::Url, String), String> {
    let missing = "Configure the PesePay sandbox gateway before opening checkout";
    let token = std::env::var("PMS_GATEWAY_TOKEN").map_err(|_| missing)?;
    let url = url::Url::parse(&std::env::var("PMS_GATEWAY_URL").map_err(|_| missing)?)
        .map_err(|_| missing)?;
    if token.len() < 32
        || !(url.scheme() == "https"
            || url.scheme() == "http" && url.host_str() == Some("127.0.0.1"))
    {
        return Err(missing.into());
    }
    Ok((url, token))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn desk() -> Context {
        Context {
            role: "RECEPTIONIST".into(),
            id: "v".into(),
            department: "ED".into(),
            ..Default::default()
        }
    }
    fn visit() -> Vec<Value> {
        vec![json!({"kind":"appointment","status":"Scheduled","id":"v","patientId":"p"})]
    }
    #[test]
    fn booking_and_cash_are_atomic() {
        let mut db = Connection::open_in_memory().unwrap();
        let mut c = desk();
        c.id = "hours".into();
        let mut data = json!({"provider":"Demo","patientId":"ED-demo-1","start":"2026-02-02T10:00:00.000Z","end":"2026-02-02T11:00:00.000Z"});
        execute(&mut db, &mut c, "appointments.hours", &data, 0).unwrap();
        c.id = "v".into();
        for bad in [
            json!({"method":"Cash","amountUsd":"4"}),
            json!({"method":"Cash","received":true,"amountUsd":"0"}),
            json!({"method":"Other","amountUsd":"4"}),
            json!({"method":"Medical insurance","amountUsd":"4","policy":"a"}),
        ] {
            data["payment"] = bad;
            assert!(execute(&mut db, &mut c, "appointments.book", &data, 1).is_err());
        }
        data["payment"] = json!({"method":"Cash","amountUsd":"4.09","received":true});
        let saved = execute(&mut db, &mut c, "appointments.book", &data, 1).unwrap();
        let rows = saved["rows"].as_array().unwrap();
        let i = rows.iter().find(|r| r["kind"] == "invoice").unwrap();
        assert_eq!(i["paid"], 409);
        assert_eq!(i["appointmentId"], "v");
        assert!(rows.iter().all(|r| r["kind"] != "payment"));
        assert!(
            execute(
                &mut db,
                &mut c,
                "appointments.payment",
                &json!({"appointmentId":"v","method":"Cash","received":true,"amountUsd":"4.09"}),
                2
            )
            .is_err()
        );
        c.role = "ACCOUNTANT".into();
        let saved = execute(&mut db, &mut c, "load", &json!({}), 2).unwrap();
        let receipt = saved["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["kind"] == "payment")
            .unwrap();
        assert_eq!(receipt["method"], "Cash");
        assert_eq!(receipt["balance"], 0);
        assert_ne!(receipt["id"], "v");
    }
    #[test]
    fn insurance_is_a_claim_and_denial_allows_cash() {
        let mut rows = visit();
        let c = desk();
        collect(
            &mut rows,
            &c,
            "v",
            &json!({"method":"Medical insurance","amountUsd":"15","insurer":"Demo","policy":"123"}),
        )
        .unwrap();
        assert_eq!(rows[1]["claim"], "Submitted");
        assert_eq!(rows[1]["paid"], 0);
        assert_eq!(rows[2]["insurer"], "Demo");
        let cash = json!({"method":"Cash","invoiceId":rows[1]["id"],"due":1500,"received":true});
        assert!(collect(&mut rows, &c, "v", &cash).is_err());
        let decision = json!({"invoiceId":rows[1]["id"],"policy":"123","status":"Denied"});
        operations::apply(&mut rows, &c, "billing.claim", &decision).unwrap();
        collect(&mut rows, &c, "v", &cash).unwrap();
        assert_eq!(rows[1]["paid"], 1500);
        assert_eq!(rows.len(), 5);
    }
    #[test]
    fn checkout_is_bound_to_attempt_and_credits_exactly_once() {
        let mut rows = visit();
        let c = desk();
        collect(
            &mut rows,
            &c,
            "v",
            &json!({"method":"PesePay","amountUsd":"10.01","status":"SUCCESS"}),
        )
        .unwrap();
        let data = json!({"invoiceId":rows[1]["id"],"status":"SUCCESS"});
        checkout(&mut rows, &c, &data, None).unwrap();
        let mut result = json!({"attemptId":rows[1]["attemptId"],"amount":1001,"currency":"USD","reference":"test","status":"PARTIALLY_PAID"});
        checkout(&mut rows, &c, &data, Some(&result)).unwrap();
        assert_eq!(rows[1]["paid"], 0);
        let manual = json!({"invoiceId":rows[1]["id"],"event":"Payment","amountUsd":"5","reference":"manual","reason":"demo"});
        assert!(operations::apply(&mut rows, &c, "billing.payment", &manual).is_err());
        result["status"] = json!("SUCCESS");
        for (field, bad) in [
            ("currency", json!("ZWG")),
            ("reference", json!("other")),
            ("amount", json!(1000)),
            ("attemptId", json!("other")),
        ] {
            let mut other = result.clone();
            other[field] = bad;
            assert!(checkout(&mut rows, &c, &data, Some(&other)).is_err());
        }
        checkout(&mut rows, &c, &data, Some(&result)).unwrap();
        assert_eq!(rows[1]["paid"], 1001);
        assert_eq!(rows[2]["method"], "PesePay");
        assert!(checkout(&mut rows, &c, &data, Some(&result)).is_err());
        assert_eq!(rows.len(), 3);
    }
    #[test]
    fn timeout_unlocks_and_roles_visits_and_balance_are_checked() {
        let mut rows = visit();
        let mut c = desk();
        let pay = json!({"method":"PesePay","amountUsd":"5"});
        c.role = "DOCTOR".into();
        assert!(collect(&mut rows, &c, "v", &pay).is_err());
        c.role = "ADMIN".into();
        for state in ["Cancelled", "No show"] {
            rows[0]["status"] = json!(state);
            assert!(collect(&mut rows, &c, "v", &pay).is_err());
        }
        rows[0]["status"] = json!("Completed");
        collect(&mut rows, &c, "v", &pay).unwrap();
        let mut data = json!({"invoiceId":rows[1]["id"],"method":"Cash","due":499,"received":true});
        checkout(&mut rows, &c, &data, None).unwrap();
        let result = json!({"attemptId":rows[1]["attemptId"],"amount":500,"currency":"USD","reference":"test","status":"TIME_OUT"});
        checkout(&mut rows, &c, &data, Some(&result)).unwrap();
        assert_eq!(rows[1]["paid"], 0);
        assert!(collect(&mut rows, &c, "v", &data).is_err());
        data["due"] = json!(500);
        collect(&mut rows, &c, "v", &data).unwrap();
        assert_eq!(rows[1]["paid"], 500);
    }
}
