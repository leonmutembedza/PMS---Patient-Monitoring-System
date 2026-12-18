//! Local configuration only. No transport is opened and no patient data is read.
use crate::{auth::AuthStore, require_permission};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::{
    net::IpAddr,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct DeviceProfile {
    #[serde(default)]
    id: String,
    department: String,
    device: String,
    protocol: String,
    host: String,
    port: u16,
    tls: bool,
}

fn validate(profile: &DeviceProfile) -> Result<(), String> {
    if profile.device.is_empty()
        || profile.device.len() > 80
        || profile.device.chars().any(char::is_control)
    {
        return Err("Enter a short device or asset label".into());
    }
    if !matches!(profile.protocol.as_str(), "HL7 v2 / MLLP" | "FHIR REST") {
        return Err("Choose a listed gateway protocol".into());
    }
    if profile.port == 0 {
        return Err("Port must be between 1 and 65535".into());
    }
    if profile.protocol == "FHIR REST" && !profile.tls {
        return Err("FHIR profiles require TLS".into());
    }
    let host = &profile.host;
    let hostname = host.len() <= 253
        && host.bytes().any(|b| b.is_ascii_alphabetic())
        && host.split('.').all(|part| {
            (1..=63).contains(&part.len())
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        });
    if host.parse::<IpAddr>().is_err() && !hostname {
        return Err(
            "Enter a hostname or IP address without a scheme, port, path or credentials".into(),
        );
    }
    Ok(())
}

fn insert(db: &Connection, profile: &DeviceProfile) -> Result<(), String> {
    validate(profile)?;
    let changed = db
        .execute(
            "INSERT OR IGNORE INTO profiles(id,department,device,protocol,host,port,tls)
        VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![
                profile.id,
                profile.department,
                profile.device,
                profile.protocol,
                profile.host,
                profile.port,
                profile.tls
            ],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("This device label already exists in the department".into());
    }
    Ok(())
}

fn list(db: &Connection) -> rusqlite::Result<Vec<DeviceProfile>> {
    db.prepare("SELECT id,department,device,protocol,host,port,tls FROM profiles ORDER BY department, device")?
        .query_map([],|r|Ok(DeviceProfile{id:r.get(0)?,department:r.get(1)?,device:r.get(2)?,protocol:r.get(3)?,host:r.get(4)?,port:r.get(5)?,tls:r.get(6)?}))?.collect()
}

const SCHEMA: &str = "CREATE TABLE IF NOT EXISTS profiles(
    id TEXT PRIMARY KEY, department TEXT NOT NULL, device TEXT NOT NULL COLLATE NOCASE,
    protocol TEXT NOT NULL, host TEXT NOT NULL, port INTEGER NOT NULL, tls INTEGER NOT NULL,
    UNIQUE(department,device))";

type Auth<'a> = State<'a, Arc<Mutex<AuthStore>>>;

fn profiles(
    app: AppHandle,
    auth: Auth<'_>,
    action: &str,
    id: &str,
    change: impl FnOnce(&Connection, &AuthStore) -> Result<(), String>,
) -> Result<Vec<DeviceProfile>, String> {
    require_permission(&auth, "administration", "manage")?;
    let store = auth.lock().map_err(|_| "Session unavailable")?;
    if !store.has_permission("administration", "manage") {
        return Err("Administrator access required".into());
    }
    let path = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("pms-device-profiles.sqlite3");
    let mut db = Connection::open(path).map_err(|e| e.to_string())?;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch(SCHEMA).map_err(|e| e.to_string())?;
    change(&tx, &store)?;
    let result = list(&tx).map_err(|e| e.to_string())?;
    store
        .record_security_event(action, "device_profiles", id)
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(result)
}

#[tauri::command]
pub fn list_device_profiles(app: AppHandle, auth: Auth<'_>) -> Result<Vec<DeviceProfile>, String> {
    profiles(app, auth, "READ_PROFILES", "all", |_, _| Ok(()))
}

#[tauri::command]
pub fn add_device_profile(
    app: AppHandle,
    auth: Auth<'_>,
    mut profile: DeviceProfile,
) -> Result<Vec<DeviceProfile>, String> {
    profile.id = Uuid::new_v4().to_string();
    profile.device = profile.device.trim().to_owned();
    profile.host = profile.host.trim().to_ascii_lowercase();
    profiles(app, auth, "ADD_PROFILE", &profile.id, |db, store| {
        if !store
            .departments()
            .map_err(|e| e.to_string())?
            .iter()
            .any(|d| d.id == profile.department)
        {
            return Err("Choose an active department".into());
        }
        insert(db, &profile)
    })
}

#[tauri::command]
pub fn delete_device_profile(
    app: AppHandle,
    auth: Auth<'_>,
    id: String,
) -> Result<Vec<DeviceProfile>, String> {
    profiles(app, auth, "DELETE_PROFILE", &id, |db, _| {
        if db
            .execute("DELETE FROM profiles WHERE id=?1", [&id])
            .map_err(|e| e.to_string())?
            != 1
        {
            return Err("Profile no longer exists".into());
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> DeviceProfile {
        DeviceProfile {
            id: "one".into(),
            department: "ED".into(),
            device: "Demo".into(),
            protocol: "FHIR REST".into(),
            host: "gateway.example".into(),
            port: 443,
            tls: true,
        }
    }
    #[test]
    fn profiles_accept_only_supported_settings() {
        let mut p = example();
        for invalid in [
            "",
            "host/path",
            "user@host",
            "https://host",
            "bad..dns",
            "1.2.3.400",
            "-x",
            "host:123",
        ] {
            p.host = invalid.into();
            assert!(validate(&p).is_err());
        }
        p.host = "2001:db8::1".into();
        validate(&p).unwrap();
        p.tls = false;
        assert!(validate(&p).is_err());
        p.protocol = "HL7 v2 / MLLP".into();
        validate(&p).unwrap();
        p.port = 0;
        assert!(validate(&p).is_err());
    }
    #[test]
    fn device_labels_are_unique_within_department() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(SCHEMA).unwrap();
        let mut p = example();
        insert(&db, &p).unwrap();
        p.id = "two".into();
        p.device = "demo".into();
        assert!(insert(&db, &p).is_err());
        p.department = "WARD".into();
        insert(&db, &p).unwrap();
        let saved = list(&db).unwrap();
        assert_eq!(saved.len(), 2);
        assert_eq!(saved[0].port, 443);
    }
}
