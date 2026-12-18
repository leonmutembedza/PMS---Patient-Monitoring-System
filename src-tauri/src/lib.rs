mod ai_insights;
mod auth;
mod clinical;
mod connectivity;
mod data;
mod engine;
mod google;
mod interop;
mod management;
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
    let monitoring = matches!(resource, "patients" | "alerts" | "observations" | "playback" | "insights");
    if (!monitoring || store.has_permission("monitoring", "read"))
        && store.has_permission(resource, action)
    {
        Ok(())
    } else {
        let _ = store.record_security_event("AUTHORIZATION_DENIED", resource, action);
        Err(format!("permission denied: {resource}:{action}"))
    }
}

fn current_departments(auth: &State<'_, Arc<Mutex<AuthStore>>>) -> Result<Vec<String>, String> {
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .current_session()
        .map(|session| session.departments)
        .ok_or_else(|| "authentication required".to_string())
}

fn filter_ward_state(
    mut state: WardSimulationState,
    departments: &[String],
) -> WardSimulationState {
    state.allowed_departments = departments.to_vec();
    state
        .patients
        .retain(|patient| departments.iter().any(|department| department == &patient.department));
    state.total_critical_alerts = state
        .patients
        .iter()
        .flat_map(|patient| &patient.active_alerts)
        .filter(|alert| alert.severity == "CRITICAL")
        .count();
    state.total_warning_alerts = state
        .patients
        .iter()
        .flat_map(|patient| &patient.active_alerts)
        .filter(|alert| alert.severity == "WARNING")
        .count();
    state
}

fn require_department_access(
    auth: &State<'_, Arc<Mutex<AuthStore>>>,
    department: &str,
) -> Result<(), String> {
    let store = auth
        .lock()
        .map_err(|_| "authentication state is unavailable".to_string())?;
    if store.has_department_access(department) {
        Ok(())
    } else {
        Err(format!("department access denied: {department}"))
    }
}

fn require_alert_access(
    alert_id: &str,
    action: &str,
    sim: &State<'_, Arc<SimulationManager>>,
    auth: &State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<Vec<String>, String> {
    let store = auth.lock().map_err(|_| "authentication state is unavailable".to_string())?;
    if !store.has_permission("alerts", "acknowledge") {
        let _ = store.record_security_event("AUTHORIZATION_DENIED", "alerts", action);
        return Err("Alert access denied".into());
    }
    let state = sim.get_ward_state();
    let patient = state
        .patients
        .iter()
        .find(|patient| patient.active_alerts.iter().any(|alert| alert.id == alert_id))
        .ok_or_else(|| "alert is no longer active".to_string())?;
    store.authorize_alert(&patient.department, alert_id, action)
}

#[tauri::command]
async fn generate_patient_insight(
    input: ai_insights::PatientInsightInput,
    config: ai_insights::AiProviderConfig,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<String, String> {
    require_permission(&auth, "insights", "use")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .record_security_event(
            "AI_INSIGHT_REQUESTED",
            "external_ai",
            &format!("{}:{}", config.provider, config.model),
        )
        .map_err(|error| error.to_string())?;
    ai_insights::generate_patient_insight(input, config).await
}

#[tauri::command]
fn save_ai_api_key(provider: String, api_key: String, auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<(), String> {
    require_permission(&auth, "insights", "use")?;
    ai_insights::save_api_key(provider, api_key)
}

#[tauri::command]
fn clear_ai_api_key(provider: String, auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<(), String> {
    require_permission(&auth, "insights", "use")?;
    ai_insights::clear_api_key(provider)
}

#[tauri::command]
fn has_ai_api_key(provider: String, auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<bool, String> {
    require_permission(&auth, "insights", "use")?;
    ai_insights::has_api_key(provider)
}

#[tauri::command]
async fn list_openrouter_models(auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<Vec<ai_insights::OpenRouterModel>, String> {
    require_permission(&auth, "insights", "use")?;
    ai_insights::list_openrouter_models().await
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
fn list_departments(auth: State<'_, Arc<Mutex<AuthStore>>>) -> Result<Vec<auth::Department>, String> {
    let store = auth.lock().map_err(|_| "Session unavailable")?;
    let session = store.current_session().ok_or("Sign in to view departments")?;
    let mut list = store.departments().map_err(|e| e.to_string())?;
    list.retain(|d| session.departments.contains(&d.id));
    Ok(list)
}

#[tauri::command]
fn add_department(auth: State<'_, Arc<Mutex<AuthStore>>>, id: String, name: String) -> Result<Vec<auth::Department>, String> {
    let mut store = auth.lock().map_err(|_| "Session unavailable")?;
    if !store.has_permission("administration", "manage") { return Err("Administrator access required".into()); }
    store.add_department(&id, &name).map_err(|e| e.to_string())?;
    store.departments().map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_department(auth: State<'_, Arc<Mutex<AuthStore>>>, id: String) -> Result<Vec<auth::Department>, String> {
    let mut store = auth.lock().map_err(|_| "Session unavailable")?;
    if !store.has_permission("administration", "manage") { return Err("Administrator access required".into()); }
    store.delete_department(&id).map_err(|e| e.to_string())?;
    store.departments().map_err(|e| e.to_string())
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
    departments: Vec<String>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<UserSummary, String> {
    require_permission(&auth, "administration", "manage")?;
    auth.lock()
        .map_err(|_| "authentication state is unavailable".to_string())?
        .create_user(&username, &password, &role, &departments)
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
fn set_user_departments(
    user_id: String,
    departments: Vec<String>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<(), String> {
    require_permission(&auth, "administration", "manage")?;
    let mut store = auth
        .lock()
        .map_err(|_| "authentication state is unavailable".to_string())?;
    store
        .set_user_departments(&user_id, &departments)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_user_active(
    user_id: String,
    active: bool,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<(), String> {
    let mut store = auth.lock().map_err(|_| "authentication state is unavailable".to_string())?;
    if !store.has_permission("administration", "manage") {
        let _ = store.record_security_event("AUTHORIZATION_DENIED", "administration", "manage");
        return Err("permission denied: administration:manage".into());
    }
    store.set_user_active(&user_id, active).map_err(|e| e.to_string())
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
    let departments = current_departments(&auth)?;
    Ok(filter_ward_state(sim.get_ward_state(), &departments))
}

#[tauri::command]
fn get_patient_details(
    patient_id: String,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<Option<PatientCohortRecord>, String> {
    require_permission(&auth, "patients", "read")?;
    let patient = sim
        .inner
        .lock()
        .map_err(|_| "simulation state is unavailable".to_string())?
        .cohort
        .iter()
        .find(|patient| patient.id == patient_id)
        .cloned();
    if let Some(patient) = &patient {
        require_department_access(&auth, &patient.department)?;
    }
    Ok(patient)
}

#[tauri::command]
fn set_playback(
    is_playing: bool,
    speed: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "playback", "manage")?;
    let departments = current_departments(&auth)?;
    Ok(filter_ward_state(sim.set_playback(is_playing, speed), &departments))
}

#[tauri::command]
fn scrub_time(
    target_minute: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "playback", "manage")?;
    let departments = current_departments(&auth)?;
    Ok(filter_ward_state(sim.scrub_time(target_minute), &departments))
}

#[tauri::command]
fn acknowledge_alert(
    alert_id: String,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    let departments = require_alert_access(&alert_id, "ACKNOWLEDGEMENT_REQUESTED", &sim, &auth)?;
    Ok(filter_ward_state(sim.acknowledge_alert(&alert_id), &departments))
}

#[tauri::command]
fn snooze_alert(
    alert_id: String,
    minutes: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    let departments = require_alert_access(&alert_id, "SNOOZE_REQUESTED", &sim, &auth)?;
    Ok(filter_ward_state(sim.snooze_alert(&alert_id, minutes), &departments))
}

#[tauri::command]
fn simulation_tick(
    delta_minutes: i32,
    sim: State<'_, Arc<SimulationManager>>,
    auth: State<'_, Arc<Mutex<AuthStore>>>,
) -> Result<WardSimulationState, String> {
    require_permission(&auth, "playback", "manage")?;
    let departments = current_departments(&auth)?;
    Ok(filter_ward_state(sim.tick(delta_minutes), &departments))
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
            let auth_store = Arc::new(Mutex::new(
                AuthStore::open(auth_db_path).map_err(|error| error.to_string())?,
            ));
            app.manage(Arc::clone(&auth_store));
            let auth_for_bg = Arc::clone(&auth_store);
            let handle: AppHandle = app.handle().clone();
            // Background real-time simulation tick thread (pushes state via window.emit every 1 sec)
            std::thread::spawn(move || {
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(1000));
                    let updated_state = sim_for_bg.tick(1);
                    let session = auth_for_bg
                        .lock()
                        .ok()
                        .and_then(|store| store.current_session())
                        .filter(UserSession::can_monitor);
                    if let Some(session) = session {
                        let scoped_state = filter_ward_state(updated_state, &session.departments);
                        let event = format!("simulation-update-{}", session.session_id);
                        let _ = handle.emit_to("main", &event, &scoped_state);
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            management::management_command,
            bootstrap_admin,
            login,
            google::login_google,
            logout,
            get_current_user,
            has_permission,
            list_users,
            list_departments,
            add_department,
            delete_department,
            connectivity::list_device_profiles,
            connectivity::add_device_profile,
            connectivity::delete_device_profile,
            create_user,
            set_user_role,
            set_user_departments,
            set_user_active,
            delete_user,
            list_audit_events,
            generate_patient_insight,
            save_ai_api_key,
            clear_ai_api_key,
            has_ai_api_key,
            list_openrouter_models,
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

#[cfg(test)]
mod department_access_tests {
    use super::*;
    use models::{ContributingFactor, LabResults, News2Score, PatientSnapshot, VitalSigns};

    fn patient(department: &str) -> PatientCohortRecord {
        PatientCohortRecord {
            id: format!("patient-{department}"),
            bed: "01".into(),
            name: "Synthetic patient".into(),
            age: 50,
            gender: "X".into(),
            department: department.into(),
            admission_diagnosis: "Synthetic diagnosis".into(),
            baseline_trajectory: vec![PatientSnapshot {
                time_offset_min: 0,
                vitals: VitalSigns {
                    heart_rate: Some(80.0),
                    resp_rate: Some(16.0),
                    systolic_bp: Some(120.0),
                    diastolic_bp: Some(80.0),
                    mean_arterial_pressure: Some(93.0),
                    spo2: Some(98.0),
                    temp_c: Some(37.0),
                    on_supplemental_o2: false,
                    consciousness: "ALERT".into(),
                },
                labs: LabResults {
                    lactate: Some(1.0),
                    wbc: Some(7.0),
                    creatinine: Some(0.9),
                    platelets: Some(200.0),
                    bilirubin: Some(0.5),
                    ph: Some(7.4),
                },
                news2: News2Score {
                    total: 0,
                    hr_score: 0,
                    rr_score: 0,
                    sbp_score: 0,
                    spo2_score: 0,
                    temp_score: 0,
                    o2_score: 0,
                    consciousness_score: 0,
                    risk_tier: "LOW".into(),
                },
                sofa_est: 0,
                confidence: "HIGH".into(),
                staleness_minutes: 0,
                contributing_factors: Vec::<ContributingFactor>::new(),
            }],
            medications: vec![],
        }
    }

    fn summary_patient(department: &str) -> models::PatientSummary {
        let cohort = patient(department);
        models::PatientSummary {
            id: cohort.id,
            bed: cohort.bed,
            name: cohort.name,
            age: cohort.age,
            gender: cohort.gender,
            department: cohort.department,
            admission_diagnosis: cohort.admission_diagnosis,
            current_snapshot: cohort.baseline_trajectory[0].clone(),
            previous_score: 0,
            trend_direction: "STABLE".into(),
            active_alerts: vec![],
        }
    }

    #[test]
    fn scoped_ward_state_contains_only_authorized_departments() {
        let state = WardSimulationState {
            current_time_offset_min: 12,
            is_playing: true,
            speed_multiplier: 1,
            allowed_departments: vec![],
            patients: vec![summary_patient("ICU"), summary_patient("WARD")],
            total_critical_alerts: 0,
            total_warning_alerts: 0,
        };

        let scoped = filter_ward_state(state, &["ICU".into()]);

        assert_eq!(scoped.patients.len(), 1);
        assert_eq!(scoped.patients[0].department, "ICU");
        assert_eq!(scoped.current_time_offset_min, 12);
    }
}
