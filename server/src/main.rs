//! Loopback-only synthetic browser pilot. Never open the desktop database.
use argon2::{Argon2, PasswordHash, PasswordVerifier};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tower_http::services::ServeDir;
use uuid::Uuid;

#[path = "../../shared/scheduling.rs"]
mod scheduling;
struct Context {
    id: String,
    now: String,
}
fn required(data: &Value, key: &str) -> Result<String, String> {
    data[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .ok_or_else(|| format!("Enter {key}"))
}
fn find_mut<'a>(rows: &'a mut [Value], kind: &str, id: &str) -> Result<&'a mut Value, String> {
    rows.iter_mut()
        .find(|r| r["kind"] == kind && r["id"] == id)
        .ok_or_else(|| "Record unavailable".into())
}

mod pg;
enum Storage {
    Local(Mutex<Connection>),
    Postgres(Box<pg::Store>),
}
struct App {
    origin: String,
    accounts: Value,
    sessions: Mutex<HashMap<String, (String, Instant)>>,
    attempts: Mutex<Vec<Instant>>,
    db: Storage,
}
type Shared = Arc<App>;
type Failure = (StatusCode, String);
fn internal(_: impl std::fmt::Debug) -> Failure {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        "Service unavailable".into(),
    )
}
fn denied() -> Failure {
    (StatusCode::FORBIDDEN, "Access denied".into())
}
fn token(headers: &HeaderMap) -> &str {
    headers
        .get("cookie")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .split(';')
        .find_map(|s| s.trim().strip_prefix("pms_pilot="))
        .unwrap_or("")
}
fn cookie(value: &str, age: u32, data: Value) -> Response {
    let value = format!("pms_pilot={value}; HttpOnly; SameSite=Strict; Path=/api; Max-Age={age}");
    ([("set-cookie", value)], Json(data)).into_response()
}
fn identity(user: &str, account: &Value) -> Value {
    json!({"username":user,"role":account["role"],"departments":account["departments"]})
}

async fn api(
    State(app): State<Shared>,
    headers: HeaderMap,
    Json(input): Json<Value>,
) -> Result<Response, Failure> {
    if headers.get("origin").and_then(|v| v.to_str().ok()) != Some(app.origin.as_str()) {
        return Err(denied());
    }
    let action = input["action"].as_str().ok_or_else(denied)?;
    let sid = token(&headers);
    if action == "logout" {
        app.sessions.lock().map_err(internal)?.remove(sid);
        return Ok(cookie("", 0, json!({})));
    }
    if action == "login" {
        {
            let mut attempts = app.attempts.lock().map_err(internal)?;
            attempts.retain(|t| t.elapsed().as_secs() < 60);
            if attempts.len() >= 12 {
                return Err((StatusCode::TOO_MANY_REQUESTS, "Retry in one minute".into()));
            }
            attempts.push(Instant::now());
        }
        let name = input["username"].as_str().ok_or_else(denied)?;
        let account = &app.accounts[name];
        let hash = account["hash"].as_str().ok_or_else(denied)?.to_owned();
        let password = input["password"].as_str().ok_or_else(denied)?.to_owned();
        let ok = tokio::task::spawn_blocking(move || {
            PasswordHash::new(&hash).is_ok_and(|h| {
                Argon2::default()
                    .verify_password(password.as_bytes(), &h)
                    .is_ok()
            })
        })
        .await
        .map_err(internal)?;
        if !ok {
            return Err(denied());
        }
        let key = Uuid::new_v4().to_string();
        let mut sessions = app.sessions.lock().map_err(internal)?;
        sessions.remove(sid);
        sessions.insert(
            key.clone(),
            (name.to_owned(), Instant::now() + Duration::from_secs(3600)),
        );
        return Ok(cookie(&key, 3600, identity(name, account)));
    }
    let user = {
        let mut sessions = app.sessions.lock().map_err(internal)?;
        sessions.retain(|_, (_, end)| *end > Instant::now());
        sessions
            .get(sid)
            .ok_or((StatusCode::UNAUTHORIZED, "Sign in again".into()))?
            .0
            .clone()
    };
    let account = &app.accounts[&user];
    if action == "session" {
        return Ok(Json(identity(&user, account)).into_response());
    }
    if !account["departments"]
        .as_array()
        .is_some_and(|ds| ds.contains(&input["department"]))
    {
        return Err(denied());
    }
    if action != "load"
        && (account["role"] != "RECEPTIONIST"
            || !matches!(
                action,
                "patients.register"
                    | "appointments.hours"
                    | "appointments.book"
                    | "appointments.reschedule"
            ))
    {
        return Err(denied());
    }
    tokio::task::spawn_blocking(move || records(&app, &user, &input))
        .await
        .map_err(internal)?
        .map(|v| Json(v).into_response())
}

fn apply(
    input: &Value,
    action: &str,
    mut version: i64,
    raw: String,
    now: String,
) -> Result<(i64, Vec<Value>), Failure> {
    let mut rows: Vec<Value> = serde_json::from_str(&raw).map_err(internal)?;
    if action != "load" {
        if input["version"] != version {
            return Err((
                StatusCode::CONFLICT,
                "Records changed. Refresh before retrying.".into(),
            ));
        }
        let ctx = Context {
            id: Uuid::new_v4().to_string(),
            now,
        };
        let data = &input["data"];
        if !data.is_object() || !data["payment"].is_null() {
            return Err((
                StatusCode::BAD_REQUEST,
                "Invalid or unsupported request".into(),
            ));
        }
        match action {
            "patients.register" => scheduling::save_patient(&mut rows, &ctx, data, false),
            "appointments.hours" | "appointments.book" | "appointments.reschedule" => {
                scheduling::booking(&mut rows, &ctx, action, data)
            }
            _ => return Err(denied()),
        }
        .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e))?;
        version += 1;
    }
    Ok((version, rows))
}

fn records(app: &App, user: &str, input: &Value) -> Result<Value, Failure> {
    let dept = input["department"].as_str().ok_or_else(denied)?;
    let action = input["action"].as_str().ok_or_else(denied)?;
    let local = match &app.db {
        Storage::Postgres(store) => return store.records(user, dept, action, input),
        Storage::Local(db) => db,
    };
    let mut db = local.lock().map_err(internal)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(internal)?;
    tx.execute(
        "INSERT OR IGNORE INTO departments VALUES(?1,0,'[]')",
        [dept],
    )
    .map_err(internal)?;
    let (version,raw,now):(i64,String,String)=tx.query_row("SELECT version,records,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM departments WHERE id=?1",[dept],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(internal)?;
    let (version, rows) = apply(input, action, version, raw, now)?;
    if action != "load" {
        tx.execute(
            "UPDATE departments SET version=?1,records=?2 WHERE id=?3",
            params![
                version,
                serde_json::to_string(&rows).map_err(internal)?,
                dept
            ],
        )
        .map_err(internal)?;
    }
    tx.execute(
        "INSERT INTO audit VALUES(?1,?2,?3,?4,datetime('now'))",
        params![user, dept, action, version],
    )
    .map_err(internal)?;
    tx.commit().map_err(internal)?;
    Ok(json!({"rows":rows,"version":version}))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if env::args().nth(1).as_deref() == Some("hash") {
        use argon2::{PasswordHasher, password_hash::SaltString};
        let mut pw = String::new();
        std::io::stdin().read_line(&mut pw)?;
        let salt = SaltString::encode_b64(Uuid::new_v4().as_bytes()).unwrap();
        println!(
            "{}",
            Argon2::default()
                .hash_password(pw.trim_end().as_bytes(), &salt)
                .unwrap()
        );
        return Ok(());
    }
    let accounts: Value = serde_json::from_str(&env::var("PMS_PILOT_ACCOUNTS")?)?;
    let users = accounts.as_object().ok_or("Expected pilot accounts")?;
    if users.is_empty()
        || users.values().any(|a| {
            !matches!(a["role"].as_str(), Some("RECEPTIONIST" | "CLINICIAN"))
                || !a["departments"]
                    .as_array()
                    .is_some_and(|ds| !ds.is_empty() && ds.iter().all(Value::is_string))
                || !a["hash"]
                    .as_str()
                    .is_some_and(|h| h.starts_with("$argon2id$") && PasswordHash::new(h).is_ok())
        })
    {
        return Err("Invalid pilot account configuration".into());
    }
    let port = env::var("PORT").unwrap_or("8080".into()).parse::<u16>()?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    let origin = format!("http://{}", listener.local_addr()?);
    let db = if let Some(url) = env::var_os("PMS_PILOT_PG") {
        let url = url
            .into_string()
            .map_err(|_| "Invalid PostgreSQL configuration")?;
        if url.trim().is_empty() {
            return Err("Empty PostgreSQL configuration".into());
        }
        let store = tokio::task::spawn_blocking(move || pg::Store::open(url))
            .await?
            .map_err(|_| "PostgreSQL connection or migration failed")?;
        Storage::Postgres(Box::new(store))
    } else {
        let db =
            Connection::open(env::var("PMS_PILOT_DB").unwrap_or("server/pilot.sqlite3".into()))?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS departments(id TEXT PRIMARY KEY,version INTEGER NOT NULL,records TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS audit(actor TEXT,department TEXT,action TEXT,version INTEGER,at TEXT);")?;
        Storage::Local(Mutex::new(db))
    };
    let state = Arc::new(App {
        origin: origin.clone(),
        accounts,
        db,
        sessions: Mutex::default(),
        attempts: Mutex::default(),
    });
    let router = Router::new()
        .route("/api/health", get(|| async { "ok" }))
        .route(
            "/api/ready",
            get(|State(s): State<Shared>| async move {
                if tokio::task::spawn_blocking(move || match &s.db {
                    Storage::Postgres(store) => store.ready(),
                    Storage::Local(local) => local.lock().is_ok_and(|db| {
                        db.query_row("SELECT count(*) FROM departments", [], |_| Ok(()))
                            .is_ok()
                    }),
                })
                .await
                .unwrap_or(false)
                {
                    StatusCode::OK
                } else {
                    StatusCode::SERVICE_UNAVAILABLE
                }
            }),
        )
        .route("/api/command", post(api))
        .route(
            "/api/{*path}",
            axum::routing::any(|| async {
                (
                    StatusCode::NOT_FOUND,
                    Json(json!({"error":"Unknown endpoint"})),
                )
            }),
        )
        .layer(DefaultBodyLimit::max(65536))
        .layer(axum::middleware::from_fn(
            |req: axum::extract::Request, next: axum::middleware::Next| async move {
                let mut res = next.run(req).await;
                res.headers_mut()
                    .insert("cache-control", "no-store".parse().unwrap());
                res.headers_mut()
                    .insert("x-frame-options", "DENY".parse().unwrap());
                res
            },
        ))
        .fallback_service(ServeDir::new("dist-web"))
        .with_state(state);
    println!("{origin}");
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
