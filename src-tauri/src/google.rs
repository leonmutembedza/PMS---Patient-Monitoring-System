use crate::auth::{AuthStore, UserSession};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand_core::{OsRng, RngCore};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

fn random_value() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

fn receive_code(listener: TcpListener, state: &str) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let until = Instant::now() + Duration::from_secs(120);
    while Instant::now() < until {
        let (mut stream, _) = match listener.accept() {
            Ok(connection) => connection,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(_) => return Err("Could not receive Google's response.".into()),
        };
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .map_err(|e| e.to_string())?;
        let mut line = String::new();
        if BufReader::new((&stream).take(8192))
            .read_line(&mut line)
            .is_err()
        {
            continue;
        }
        let mut parts = line.split_whitespace();
        if parts.next() != Some("GET") {
            continue;
        }
        let Some(path) = parts.next().filter(|p| p.starts_with("/?")) else {
            continue;
        };
        let Ok(url) = Url::parse(&format!("http://127.0.0.1{path}")) else {
            continue;
        };
        if !url.query_pairs().any(|(k, v)| k == "state" && v == state) {
            continue;
        }
        let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to PMS to finish signing in.");
        return url
            .query_pairs()
            .find(|(k, _)| k == "code")
            .map(|(_, v)| v.into_owned())
            .ok_or_else(|| "Google sign-in was cancelled or declined.".into());
    }
    Err("Google sign-in timed out. Please try again.".into())
}

#[derive(Deserialize)]
struct Token {
    access_token: String,
}
#[derive(Deserialize)]
struct Identity {
    sub: String,
}

fn authenticate(app: AppHandle) -> Result<String, String> {
    let client_id = std::env::var("PMS_GOOGLE_CLIENT_ID").ok().filter(|v| !v.trim().is_empty())
        .ok_or("Google sign-in needs a Desktop OAuth client. Configure PMS_GOOGLE_CLIENT_ID and restart PMS.")?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|_| "Cannot open the local sign-in callback.")?;
    let redirect = format!(
        "http://{}/",
        listener.local_addr().map_err(|e| e.to_string())?
    );
    let verifier = random_value();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_value();
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
    url.query_pairs_mut().extend_pairs([
        ("client_id", client_id.as_str()),
        ("redirect_uri", &redirect),
        ("response_type", "code"),
        ("scope", "openid"),
        ("prompt", "select_account"),
        ("state", &state),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
    ]);
    app.opener()
        .open_url(url.as_str(), None::<String>)
        .map_err(|_| "Could not open your browser.")?;
    let code = receive_code(listener, &state)?;
    let http = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "HTTPS client unavailable.")?;
    let secret = std::env::var("PMS_GOOGLE_CLIENT_SECRET").ok();
    let mut form = vec![
        ("client_id", client_id.as_str()),
        ("redirect_uri", &redirect),
        ("grant_type", "authorization_code"),
        ("code", &code),
        ("code_verifier", &verifier),
    ];
    if let Some(value) = secret.as_deref() {
        form.push(("client_secret", value));
    }
    let token: Token = http.post("https://oauth2.googleapis.com/token").form(&form).send()
        .and_then(|r| r.error_for_status()).and_then(|r| r.json()).map_err(|_| "Google token exchange failed. Check the desktop client configuration and try again.")?;
    let identity: Identity = http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(token.access_token)
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json())
        .map_err(|_| "Could not verify the Google account.")?;
    if identity.sub.is_empty() {
        return Err("Google returned no account identifier.".into());
    }
    Ok(identity.sub)
}

#[tauri::command]
pub async fn login_google(
    app: AppHandle,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
    credentials: Option<(String, String)>,
) -> Result<UserSession, String> {
    let subject = tauri::async_runtime::spawn_blocking(move || authenticate(app))
        .await
        .map_err(|_| "Google sign-in interrupted.")??;
    auth.lock()
        .map_err(|_| "Authentication unavailable.")?
        .google_login(&subject, credentials)
}
