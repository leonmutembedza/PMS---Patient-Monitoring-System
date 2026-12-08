mod ai_insights;
mod auth;
mod clinical;
mod data;
mod engine;
mod google;
mod interop;
mod mimic;
mod models;
mod repository;

use engine::SimulationManager;
use models::{PatientCohortRecord, WardSimulationState};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

use auth::{AuditEvent, AuthError, AuthStore, UserSession, UserSummary};

fn require_permission(
    auth: &State<'_, Arc<Mutex<AuthStore>>>,
    resource: &str,
    action: &str,
) -> Result<(), String> {
    let store = auth
        .lock()
        .map_err(|_| "authentication state is unavailable".to_string())?;
    if store.has_permission(resource, action) {
        Ok(())
    } else {
        let _ = store.record_security_event("AUTHORIZATION_DENIED", resource, action);
        Err(format!("permission denied: {resource}:{action}"))
    }
}

#[tauri::command]
async fn generate_patient_insight(
    input: ai_insights::PatientInsightInput,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<String, String> {
    require_permission(&auth, "patients", "read")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .record_security_event(
            "AI_INSIGHT_REQUESTED",
            "external_ai",
            "openrouter:nvidia/nemotron-3-ultra-550b-a55b:free",
        )
        .map_err(|error| error.to_string())?;
    ai_insights::generate_patient_insight(input).await
}

#[tauri::command]
fn bootstrap_admin(
    username: String,
    password: String,
    display_name: String,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<(), String> {
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .bootstrap_admin(&username, &password, &display_name)
        .map_err(|error: AuthError| error.to_string())
}

#[tauri::command]
fn login(
    username: String,
    password: String,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<UserSession, String> {
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .login(&username, &password)
        .map_err(|error: AuthError| error.to_string())
}

#[tauri::command]
fn logout(auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<(), String> {
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .logout()
        .map_err(|error: AuthError| error.to_string())
}

#[tauri::command]
fn get_current_user(auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<Option<UserSession>, String> {
    Ok(auth
        .lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .current_session())
}

#[tauri::command]
fn has_permission(
    resource: String,
    action: String,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<bool, String> {
    Ok(auth
        .lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .has_permission(&resource, &action))
}

#[tauri::command]
fn list_users(auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<Vec<UserSummary>, String> {
    require_permission(&auth, "administration", "manage")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .list_users()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn create_user(
    username: String,
    password: String,
    role: String,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<UserSummary, String> {
    require_permission(&auth, "administration", "manage")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .create_user(&username, &password, &role)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_user_role(
    user_id: String,
    role: String,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<(), String> {
    require_permission(&auth, "administration", "manage")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .set_user_role(&user_id, &role)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn delete_user(user_id: String, auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<(), String> {
    require_permission(&auth, "administration", "manage")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .delete_user(&user_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_audit_events(
    limit: u32,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<Vec<AuditEvent>, String> {
    require_permission(&auth, "audit", "read")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .list_audit_events(limit)
        .map_err(|error| error.to_string())
}

// Tauri IPC Commands
#[tauri::command]
fn get_ward_state(
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "patients", "read")?;
    Ok(sim.get_ward_state())
}

#[tauri::command]
fn get_patient_details(
    patient_id: String,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<Option<PatientCohortRecord>, String> {
    require_permission(&auth, "patients", "read")?;
    let state = sim.inner.lock().unwrap();
    Ok(state.cohort.iter().find(|p| p.id == patient_id).cloned())
}

#[tauri::command]
fn set_playback(
    is_playing: bool,
    speed: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "observations", "read")?;
    Ok(sim.set_playback(is_playing, speed))
}

#[tauri::command]
fn scrub_time(
    target_minute: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "observations", "read")?;
    Ok(sim.scrub_time(target_minute))
}

#[tauri::command]
fn acknowledge_alert(
    alert_id: String,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "alerts", "acknowledge")?;
    Ok(sim.acknowledge_alert(&alert_id))
}

#[tauri::command]
fn snooze_alert(
    alert_id: String,
    minutes: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "alerts", "acknowledge")?;
    Ok(sim.snooze_alert(&alert_id, minutes))
}

#[tauri::command]
fn simulation_tick(
    delta_minutes: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "observations", "read")?;
    Ok(sim.tick(delta_minutes))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sim_manager = Arc::new(SimulationManager::new());
    let sim_for_bg = Arc::clone(&sim_manager);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(sim_manager)
        .setup(move |app| {
            let app_data_dir: PathBuf = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?;
            std::fs::create_dir_all(&app_data_dir).map_err(|error| error.to_string())?;
            let auth_db_path = app_data_dir.join("pms-auth.sqlite3");
            let auth_store = AuthStore::open(auth_db_path).map_err(|error| error.to_string())?;
            app.manage(Arc::new(Mutex::new(auth_store)));
            let handle: AppHandle = app.handle().clone();
            // Background real-time simulation tick thread (pushes state via window.emit every 1 sec)
            std::thread::spawn(move || {
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(1000));
                    let updated_state = sim_for_bg.tick(1);
                    let _ = handle.emit("simulation-update", &updated_state);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap_admin,
            login,
            google::login_google,
            logout,
            get_current_user,
            has_permission,
            list_users,
            create_user,
            set_user_role,
            delete_user,
            list_audit_events,
            generate_patient_insight,
            get_ward_state,
            get_patient_details,
            set_playback,
            scrub_time,
            acknowledge_alert,
            snooze_alert,
            simulation_tick
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
