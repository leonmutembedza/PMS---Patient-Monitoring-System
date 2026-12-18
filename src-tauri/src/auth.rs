use argon2::{
    Argon2,
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
};
use rand_core::OsRng;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
pub struct Department {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Error)]
pub enum AuthError {
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("password hashing error: {0}")]
    PasswordHash(String),
    #[error("invalid credentials")]
    InvalidCredentials,
    #[error("user is disabled")]
    UserDisabled,
    #[error("an administrator already exists")]
    AdminAlreadyExists,
    #[error("username and password are required")]
    MissingCredentials,
    #[error("password must be at least 12 characters")]
    WeakPassword,
    #[error("username is already in use")]
    DuplicateUsername,
    #[error("unknown role")]
    UnknownRole,
    #[error("select at least one valid department")]
    InvalidDepartments,
    #[error("use a 1–16 character code starting with a letter (A–Z, 0–9, - or _) and a name up to 80 characters")]
    InvalidDepartmentDetails,
    #[error("department code or name is already in use. Restore an archived department with its original code and name")]
    DepartmentConflict,
    #[error("reassign staff before deleting this department")]
    DepartmentAssigned,
    #[error("keep at least one active department")]
    LastDepartment,
    #[error("you cannot delete your own account")]
    CannotDeleteSelf,
    #[error("another administrator must change your access")]
    CannotChangeOwnAccess,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserSession {
    pub session_id: String,
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub roles: Vec<String>,
    pub permissions: Vec<String>,
    pub departments: Vec<String>,
    pub issued_at: u64,
    pub expires_at: u64,
}

impl UserSession {
    pub fn can_monitor(&self) -> bool {
        self.permissions.iter().any(|grant| grant == "monitoring:read")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UserSummary {
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub status: String,
    pub roles: Vec<String>,
    pub departments: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditEvent {
    pub id: String,
    pub actor_user_id: Option<String>,
    pub action: String,
    pub resource_type: Option<String>,
    pub resource_id: Option<String>,
    pub created_at: String,
}

pub struct AuthStore {
    connection: Connection,
    current_session: Option<UserSession>,
}

impl AuthStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, AuthError> {
        let connection = Connection::open(path)?;
        let mut store = Self {
            connection,
            current_session: None,
        };
        store.initialize_schema()?;
        Ok(store)
    }

    #[cfg(test)]
    fn in_memory() -> Result<Self, AuthError> {
        let connection = Connection::open_in_memory()?;
        let mut store = Self {
            connection,
            current_session: None,
        };
        store.initialize_schema()?;
        Ok(store)
    }

    fn initialize_schema(&mut self) -> Result<(), AuthError> {
        self.connection.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS users (
                 id TEXT PRIMARY KEY,
                 username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                 display_name TEXT NOT NULL,
                 password_hash TEXT NOT NULL,
                 status TEXT NOT NULL DEFAULT 'ACTIVE',
                 created_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS google_accounts (
                 subject TEXT PRIMARY KEY NOT NULL,
                 user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
             );
             CREATE TABLE IF NOT EXISTS roles (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL UNIQUE
             );
             CREATE TABLE IF NOT EXISTS permissions (
                 id TEXT PRIMARY KEY,
                 resource TEXT NOT NULL,
                 action TEXT NOT NULL,
                 UNIQUE(resource, action)
             );
             CREATE TABLE IF NOT EXISTS user_roles (
                 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                 role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
                 PRIMARY KEY(user_id, role_id)
             );
             CREATE TABLE IF NOT EXISTS role_permissions (
                 role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
                 permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
                 PRIMARY KEY(role_id, permission_id)
             );
             CREATE TABLE IF NOT EXISTS audit_events (
                 id TEXT PRIMARY KEY,
                 actor_user_id TEXT REFERENCES users(id),
                 action TEXT NOT NULL,
                 resource_type TEXT,
                 resource_id TEXT,
                 metadata_json TEXT,
                 created_at TEXT NOT NULL
             );",
        )?;
        self.initialize_departments()?;
        self.seed_role_permissions()?;
        Ok(())
    }

    fn initialize_departments(&mut self) -> Result<(), AuthError> {
        let tx = self.connection.transaction()?;
        let exists = |table: &str| tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [table], |r| r.get::<_, bool>(0),
        );
        if exists("departments")? {
            return Ok(());
        }
        // The original assignment table constrained codes with a fixed CHECK list.
        let legacy = exists("user_departments")?;
        if legacy {
            tx.execute_batch("ALTER TABLE user_departments RENAME TO legacy_assignments")?;
        }
        tx.execute_batch(
            "CREATE TABLE departments (
                 id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL COLLATE NOCASE,
                 active INTEGER NOT NULL DEFAULT 1
             );
             INSERT INTO departments(id, name) VALUES
                 ('ICU','Intensive Care Unit'), ('ED','Emergency Department'),
                 ('WARD','General Medical Ward'), ('SURG','Surgical Inpatient Ward'),
                 ('CARD','Cardiovascular Care Unit'), ('NEURO','Neurological Care Unit'),
                 ('OTHER','Other Hospital Units');
             CREATE TABLE user_departments (
                 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                 department_id TEXT NOT NULL REFERENCES departments(id),
                 PRIMARY KEY(user_id, department_id)
             );"
        )?;
        if legacy {
            tx.execute_batch(
                "INSERT INTO user_departments SELECT user_id, department_id FROM legacy_assignments;
                 DROP TABLE legacy_assignments;"
            )?;
        } else {
            // Only users predating department assignments receive the initial defaults.
            tx.execute_batch("INSERT INTO user_departments SELECT u.id,d.id FROM users u CROSS JOIN departments d")?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn departments(&self) -> Result<Vec<Department>, AuthError> {
        let mut stmt = self.connection.prepare("SELECT id,name FROM departments WHERE active ORDER BY rowid")?;
        Ok(stmt.query_map([], |row| Ok(Department { id: row.get(0)?, name: row.get(1)? }))?
            .collect::<Result<Vec<_>, _>>()?)
    }

    fn active_ids(&self) -> Result<Vec<String>, AuthError> {
        Ok(self.departments()?.into_iter().map(|d| d.id).collect())
    }

    fn validate_departments(&self, departments: &[String]) -> Result<(), AuthError> {
        let active = self.active_ids()?;
        if departments.is_empty() || departments.iter().any(|d| !active.contains(d)) {
            return Err(AuthError::InvalidDepartments);
        }
        Ok(())
    }

    pub fn add_department(&mut self, id: &str, name: &str) -> Result<(), AuthError> {
        let id = id.trim().to_ascii_uppercase();
        let name = name.trim();
        if id.len() > 16 || !id.starts_with(|c: char| c.is_ascii_alphabetic())
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
            || name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control)
        {
            return Err(AuthError::InvalidDepartmentDetails);
        }
        let tx = self.connection.unchecked_transaction()?;
        let changed = tx.execute(
            "INSERT OR IGNORE INTO departments(id,name) VALUES(?1,?2)
             ON CONFLICT(id) DO UPDATE SET active=1
             WHERE active=0 AND name COLLATE BINARY=excluded.name",
            params![id,name],
        )?;
        if changed != 1 {
            return Err(AuthError::DepartmentConflict);
        }
        self.record_security_event("ADD_DEPARTMENT","departments",&id)?;
        tx.commit()?;
        Ok(())
    }

    pub fn delete_department(&mut self, id: &str) -> Result<(), AuthError> {
        let tx = self.connection.unchecked_transaction()?;
        let active = self.active_ids()?;
        if !active.iter().any(|code| code == id) {
            return Err(AuthError::InvalidDepartments);
        }
        if active.len() == 1 {
            return Err(AuthError::LastDepartment);
        }
        let assigned: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM user_departments d WHERE department_id=?1
             AND NOT EXISTS(SELECT 1 FROM user_roles u JOIN roles r ON r.id=u.role_id
                            WHERE u.user_id=d.user_id AND r.name='ADMIN'))",
            [id], |r| r.get(0),
        )?;
        if assigned {
            return Err(AuthError::DepartmentAssigned);
        }
        tx.execute("UPDATE departments SET active=0 WHERE id=?1", [id])?;
        tx.execute("DELETE FROM user_departments WHERE department_id=?1", [id])?;
        self.record_security_event("ARCHIVE_DEPARTMENT","departments",id)?;
        tx.commit()?;
        Ok(())
    }

    fn seed_role_permissions(&self) -> Result<(), AuthError> {
        let permissions = [
            ("monitoring", "read"),
            ("management", "read"),
            ("insights", "use"),
            ("playback", "manage"),
            ("patients", "read"),
            ("patients", "write"),
            ("observations", "read"),
            ("alerts", "acknowledge"),
            ("administration", "manage"),
            ("audit", "read"),
            ("exports", "create"),
        ];
        for (resource, action) in permissions {
            self.connection.execute(
                "INSERT OR IGNORE INTO permissions(id, resource, action) VALUES (?1, ?2, ?3)",
                params![Uuid::new_v4().to_string(), resource, action],
            )?;
        }
        for role in [
            "ADMIN", "CLINICIAN", "NURSE", "DOCTOR", "RECEPTIONIST",
            "PHARMACIST", "LAB_TECH", "ACCOUNTANT", "COORDINATOR",
        ] {
            self.connection.execute(
                "INSERT OR IGNORE INTO roles(id, name) VALUES (?1, ?2)",
                params![Uuid::new_v4().to_string(), role],
            )?;
            self.connection.execute(
                "INSERT OR IGNORE INTO role_permissions(role_id, permission_id)
                 SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
                 WHERE r.name = ?1 AND p.action = 'read'
                 AND (p.resource = 'management' OR
                     (r.name = 'COORDINATOR' AND p.resource IN ('monitoring','patients','observations')))",
                [role],
            )?;
        }
        let clinical_role_ids = self
            .connection
            .prepare("SELECT id FROM roles WHERE name IN ('CLINICIAN', 'NURSE', 'DOCTOR')")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let clinical_permission_ids = self.connection.prepare(
            "SELECT id FROM permissions WHERE (resource, action) IN (('monitoring','read'), ('insights','use'), ('playback','manage'), ('patients','read'), ('patients','write'), ('observations','read'), ('alerts','acknowledge'), ('exports','create'))"
        )?.query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        for role_id in clinical_role_ids {
            for permission_id in &clinical_permission_ids {
                self.connection.execute(
                    "INSERT OR IGNORE INTO role_permissions(role_id, permission_id) VALUES (?1, ?2)",
                    params![role_id, permission_id],
                )?;
            }
        }
        let admin_id: String =
            self.connection
                .query_row("SELECT id FROM roles WHERE name = 'ADMIN'", [], |row| {
                    row.get(0)
                })?;
        let permission_ids = self
            .connection
            .prepare("SELECT id FROM permissions")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        for permission_id in permission_ids {
            self.connection.execute(
                "INSERT OR IGNORE INTO role_permissions(role_id, permission_id) VALUES (?1, ?2)",
                params![admin_id, permission_id],
            )?;
        }
        Ok(())
    }

    pub fn bootstrap_admin(
        &self,
        username: &str,
        password: &str,
        display_name: &str,
    ) -> Result<(), AuthError> {
        if username.trim().is_empty() || display_name.trim().is_empty() {
            return Err(AuthError::MissingCredentials);
        }
        if password.chars().count() < 12 {
            return Err(AuthError::WeakPassword);
        }
        let count: i64 = self
            .connection
            .query_row("SELECT COUNT(*) FROM users", [], |row| row.get(0))?;
        if count > 0 {
            return Err(AuthError::AdminAlreadyExists);
        }
        let password_hash = hash_password(password)?;
        let user_id = Uuid::new_v4().to_string();
        self.connection.execute(
            "INSERT INTO users(id, username, display_name, password_hash, created_at) VALUES (?1, ?2, ?3, ?4, datetime('now'))",
            params![user_id, username.trim(), display_name.trim(), password_hash],
        )?;
        let role_id: String =
            self.connection
                .query_row("SELECT id FROM roles WHERE name = 'ADMIN'", [], |row| {
                    row.get(0)
                })?;
        self.connection.execute(
            "INSERT INTO user_roles(user_id, role_id) VALUES (?1, ?2)",
            params![user_id, role_id],
        )?;
        self.insert_user_departments(&user_id, &self.active_ids()?)?;
        self.record_audit(
            Some(&user_id),
            "BOOTSTRAP_ADMIN",
            Some("users"),
            Some(&user_id),
        )?;
        Ok(())
    }

    pub fn login(&mut self, username: &str, password: &str) -> Result<UserSession, AuthError> {
        let (id, username, name) = self.verify_password(username, password)?;
        self.start_session(id, username, name, "LOGIN")
    }

    fn verify_password(
        &self,
        username: &str,
        password: &str,
    ) -> Result<(String, String, String), AuthError> {
        let row = self.connection.query_row(
            "SELECT id, username, display_name, password_hash, status FROM users WHERE username = ?1",
            params![username.trim()],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, String>(3)?, row.get::<_, String>(4)?)),
        ).optional()?.ok_or(AuthError::InvalidCredentials)?;
        if row.4 != "ACTIVE" {
            return Err(AuthError::UserDisabled);
        }
        let parsed =
            PasswordHash::new(&row.3).map_err(|e| AuthError::PasswordHash(e.to_string()))?;
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .map_err(|_| AuthError::InvalidCredentials)?;
        Ok((row.0, row.1, row.2))
    }

    pub fn google_login(
        &mut self,
        subject: &str,
        credentials: Option<(String, String)>,
    ) -> Result<UserSession, String> {
        if let Some((username, password)) = credentials {
            let (id, _, _) = self
                .verify_password(&username, &password)
                .map_err(|e| e.to_string())?;
            let linked = self.connection.execute(
                "INSERT INTO google_accounts(subject, user_id) VALUES (?1, ?2) ON CONFLICT(subject) DO UPDATE SET subject=excluded.subject WHERE google_accounts.user_id=excluded.user_id",
                params![subject, id],
            ).map_err(|_| "This Google account or staff account already has a link.".to_string())?;
            if linked != 1 {
                return Err("This Google account is already linked to another user.".into());
            }
        }
        let (id, username, name) = self.connection.query_row(
            "SELECT u.id, u.username, u.display_name FROM users u JOIN google_accounts g ON u.id=g.user_id WHERE g.subject=?1 AND u.status='ACTIVE'",
            [subject], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        ).optional().map_err(|e| e.to_string())?.ok_or("No active staff account is linked. For first-time setup, choose Link a Google account.")?;
        self.start_session(id, username, name, "GOOGLE_LOGIN")
            .map_err(|e| e.to_string())
    }

    fn start_session(
        &mut self,
        id: String,
        username: String,
        name: String,
        action: &str,
    ) -> Result<UserSession, AuthError> {
        let roles = self.user_roles(&id)?;
        let permissions = self.user_permissions(&id)?;
        let departments = self.effective_departments(&id, &roles)?;
        let session = UserSession {
            session_id: Uuid::new_v4().to_string(),
            user_id: id,
            username,
            display_name: name,
            roles,
            permissions,
            departments,
            issued_at: now_epoch_seconds(),
            expires_at: now_epoch_seconds() + 8 * 60 * 60,
        };
        self.record_audit(
            Some(&session.user_id),
            action,
            Some("users"),
            Some(&session.user_id),
        )?;
        self.current_session = Some(session.clone());
        Ok(session)
    }

    pub fn logout(&mut self) -> Result<(), AuthError> {
        if let Some(session) = self.current_session.take() {
            self.record_audit(
                Some(&session.user_id),
                "LOGOUT",
                Some("users"),
                Some(&session.user_id),
            )?;
        }
        Ok(())
    }

    pub fn current_session(&self) -> Option<UserSession> {
        let mut session = self.current_session
            .as_ref()
            .filter(|session| !session_is_expired(session))
            .cloned()?;
        self.connection.query_row(
            "SELECT 1 FROM users WHERE id = ?1 AND status = 'ACTIVE'",
            [&session.user_id],
            |_| Ok(()),
        ).ok()?;
        session.roles = self.user_roles(&session.user_id).ok()?;
        session.permissions = self.user_permissions(&session.user_id).ok()?;
        session.departments = self.effective_departments(&session.user_id, &session.roles).ok()?;
        Some(session)
    }

    pub fn has_permission(&self, resource: &str, action: &str) -> bool {
        self.current_session().is_some_and(|session| {
            session
                .permissions
                .iter()
                .any(|permission| permission == &format!("{resource}:{action}"))
        })
    }

    pub fn has_department_access(&self, department: &str) -> bool {
        self.current_session().is_some_and(|session| {
            session.departments.iter().any(|allowed| allowed == department)
        })
    }

    pub fn create_user(
        &self,
        username: &str,
        password: &str,
        role: &str,
        departments: &[String],
    ) -> Result<UserSummary, AuthError> {
        if username.trim().is_empty() {
            return Err(AuthError::MissingCredentials);
        }
        if password.chars().count() < 12 {
            return Err(AuthError::WeakPassword);
        }
        self.validate_departments(departments)?;
        let role_id: String = self
            .connection
            .query_row(
                "SELECT id FROM roles WHERE name = ?1",
                params![role.to_uppercase()],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(AuthError::UnknownRole)?;
        let user_id = Uuid::new_v4().to_string();
        self.connection.execute(
            "INSERT INTO users(id, username, display_name, password_hash, created_at) VALUES (?1, ?2, ?3, ?4, datetime('now'))",
            params![user_id, username.trim(), username.trim(), hash_password(password)?],
        ).map_err(|error| if matches!(error, rusqlite::Error::SqliteFailure(_, _)) { AuthError::DuplicateUsername } else { AuthError::Database(error) })?;
        self.connection.execute(
            "INSERT INTO user_roles(user_id, role_id) VALUES (?1, ?2)",
            params![user_id, role_id],
        )?;
        self.insert_user_departments(&user_id, departments)?;
        self.record_audit(
            self.current_session
                .as_ref()
                .map(|session| session.user_id.as_str()),
            "CREATE_USER",
            Some("users"),
            Some(&user_id),
        )?;
        let roles = vec![role.to_uppercase()];
        let effective_departments = if roles.iter().any(|role| role == "ADMIN") {
            self.active_ids()?
        } else {
            departments.to_vec()
        };
        Ok(UserSummary {
            user_id,
            username: username.trim().to_string(),
            display_name: username.trim().to_string(),
            status: "ACTIVE".to_string(),
            roles,
            departments: effective_departments,
        })
    }

    pub fn list_users(&self) -> Result<Vec<UserSummary>, AuthError> {
        let mut statement = self
            .connection
            .prepare("SELECT id, username, display_name, status FROM users ORDER BY username")?;
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?;
        rows.map(|row| {
            let (user_id, username, display_name, status) = row?;
            let roles = self.user_roles(&user_id)?;
            let departments = self.effective_departments(&user_id, &roles)?;
            Ok(UserSummary {
                roles,
                departments,
                user_id,
                username,
                display_name,
                status,
            })
        })
        .collect()
    }

    pub fn set_user_departments(
        &mut self,
        user_id: &str,
        departments: &[String],
    ) -> Result<(), AuthError> {
        self.validate_departments(departments)?;
        let actor_id = self.current_session.as_ref().map(|session| session.user_id.clone());
        let transaction = self.connection.transaction()?;
        transaction.execute("DELETE FROM user_departments WHERE user_id = ?1", [user_id])?;
        for department in departments {
            transaction.execute(
                "INSERT INTO user_departments(user_id, department_id) VALUES (?1, ?2)",
                params![user_id, department],
            )?;
        }
        transaction.commit()?;
        self.record_audit(
            actor_id.as_deref(),
            "SET_USER_DEPARTMENTS",
            Some("users"),
            Some(user_id),
        )?;
        Ok(())
    }

    pub fn set_user_role(&self, user_id: &str, role: &str) -> Result<(), AuthError> {
        if self.current_session.as_ref().is_some_and(|s| s.user_id == user_id) {
            return Err(AuthError::CannotChangeOwnAccess);
        }
        let role_id: String = self
            .connection
            .query_row(
                "SELECT id FROM roles WHERE name = ?1",
                params![role.to_uppercase()],
                |row| row.get(0),
            )
            .optional()?
            .ok_or(AuthError::UnknownRole)?;
        self.connection.execute(
            "DELETE FROM user_roles WHERE user_id = ?1",
            params![user_id],
        )?;
        self.connection.execute(
            "INSERT INTO user_roles(user_id, role_id) VALUES (?1, ?2)",
            params![user_id, role_id],
        )?;
        self.record_audit(
            self.current_session
                .as_ref()
                .map(|session| session.user_id.as_str()),
            "SET_USER_ROLE",
            Some("users"),
            Some(user_id),
        )?;
        Ok(())
    }

    pub fn set_user_active(&mut self, user_id: &str, active: bool) -> Result<(), AuthError> {
        let actor = self.current_session().ok_or(AuthError::InvalidCredentials)?;
        if actor.user_id == user_id {
            return Err(AuthError::CannotChangeOwnAccess);
        }
        let transaction = self.connection.transaction()?;
        let status = if active { "ACTIVE" } else { "DISABLED" };
        if transaction.execute(
            "UPDATE users SET status = ?1 WHERE id = ?2",
            params![status, user_id],
        )? != 1 {
            return Err(AuthError::InvalidCredentials);
        }
        let action = if active { "REACTIVATE_USER" } else { "SUSPEND_USER" };
        transaction.execute(
            "INSERT INTO audit_events(id, actor_user_id, action, resource_type, resource_id, created_at)
             VALUES (?1, ?2, ?3, 'users', ?4, CURRENT_TIMESTAMP)",
            params![Uuid::new_v4().to_string(), actor.user_id, action, user_id],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn delete_user(&mut self, user_id: &str) -> Result<(), AuthError> {
        let actor_id = self
            .current_session
            .as_ref()
            .map(|session| session.user_id.clone());
        if actor_id.as_deref() == Some(user_id) {
            return Err(AuthError::CannotDeleteSelf);
        }
        let transaction = self.connection.transaction()?;
        transaction.execute(
            "UPDATE audit_events SET actor_user_id = NULL WHERE actor_user_id = ?1",
            [user_id],
        )?;
        let deleted = transaction.execute("DELETE FROM users WHERE id = ?1", [user_id])?;
        if deleted == 0 {
            return Err(AuthError::InvalidCredentials);
        }
        transaction.commit()?;
        self.record_audit(
            actor_id.as_deref(),
            "DELETE_USER",
            Some("users"),
            Some(user_id),
        )?;
        Ok(())
    }

    pub fn list_audit_events(&self, limit: u32) -> Result<Vec<AuditEvent>, AuthError> {
        let capped_limit = limit.clamp(1, 500);
        let mut statement = self.connection.prepare("SELECT id, actor_user_id, action, resource_type, resource_id, created_at FROM audit_events ORDER BY created_at DESC, rowid DESC LIMIT ?1")?;
        let rows = statement.query_map(params![capped_limit], |row| {
            Ok(AuditEvent {
                id: row.get(0)?,
                actor_user_id: row.get(1)?,
                action: row.get(2)?,
                resource_type: row.get(3)?,
                resource_id: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(AuthError::from)
    }

    pub fn authorize_alert(
        &self,
        department: &str,
        alert_id: &str,
        action: &str,
    ) -> Result<Vec<String>, String> {
        let session = self.current_session().ok_or("authentication required")?;
        if !session.can_monitor()
            || !session.permissions.iter().any(|grant| grant == "alerts:acknowledge")
            || !session.departments.iter().any(|d| d == department)
        {
            let _ = self.record_security_event("AUTHORIZATION_DENIED", "alerts", action);
            return Err("Alert access denied".into());
        }
        self.record_security_event(action, "alerts", alert_id).map_err(|e| e.to_string())?;
        Ok(session.departments)
    }

    pub fn record_security_event(
        &self,
        action: &str,
        resource: &str,
        detail: &str,
    ) -> Result<(), AuthError> {
        let actor = self
            .current_session
            .as_ref()
            .map(|session| session.user_id.as_str());
        self.record_audit(actor, action, Some(resource), Some(detail))
    }

    fn user_roles(&self, user_id: &str) -> Result<Vec<String>, AuthError> {
        let mut statement = self.connection.prepare("SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?1")?;
        Ok(statement
            .query_map(params![user_id], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?)
    }

    fn user_departments(&self, user_id: &str) -> Result<Vec<String>, AuthError> {
        let mut statement = self.connection.prepare(
            "SELECT department_id FROM user_departments WHERE user_id = ?1 ORDER BY department_id",
        )?;
        Ok(statement
            .query_map(params![user_id], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?)
    }

    fn effective_departments(
        &self,
        user_id: &str,
        roles: &[String],
    ) -> Result<Vec<String>, AuthError> {
        if roles.iter().any(|role| role == "ADMIN") {
            return self.active_ids();
        }
        self.user_departments(user_id)
    }

    fn insert_user_departments(
        &self,
        user_id: &str,
        departments: &[String],
    ) -> Result<(), AuthError> {
        for department in departments {
            self.connection.execute(
                "INSERT OR IGNORE INTO user_departments(user_id, department_id) VALUES (?1, ?2)",
                params![user_id, department],
            )?;
        }
        Ok(())
    }

    fn user_permissions(&self, user_id: &str) -> Result<Vec<String>, AuthError> {
        let mut statement = self.connection.prepare("SELECT p.resource || ':' || p.action FROM permissions p JOIN role_permissions rp ON rp.permission_id = p.id JOIN user_roles ur ON ur.role_id = rp.role_id WHERE ur.user_id = ?1")?;
        Ok(statement
            .query_map(params![user_id], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?)
    }

    fn record_audit(
        &self,
        actor_user_id: Option<&str>,
        action: &str,
        resource_type: Option<&str>,
        resource_id: Option<&str>,
    ) -> Result<(), AuthError> {
        self.connection.execute(
            "INSERT INTO audit_events(id, actor_user_id, action, resource_type, resource_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))",
            params![Uuid::new_v4().to_string(), actor_user_id, action, resource_type, resource_id],
        )?;
        Ok(())
    }
}

fn now_epoch_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn session_is_expired(session: &UserSession) -> bool {
    now_epoch_seconds() >= session.expires_at
}

fn hash_password(password: &str) -> Result<String, AuthError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|e| AuthError::PasswordHash(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_grants_follow_role_changes_and_survive_reseeding() {
        let mut store = AuthStore::in_memory().unwrap();
        store.bootstrap_admin("admin", "correct horse battery", "Admin").unwrap();
        let admin = store.login("admin", "correct horse battery").unwrap();
        assert!(admin.can_monitor());
        assert!(store.has_permission("management", "read"));
        assert!(store.set_user_role(&admin.user_id, "RECEPTIONIST").is_err());
        let staff = store.create_user("staff", "another secure password", "DOCTOR", &["ED".into()]).unwrap();
        store.seed_role_permissions().unwrap();
        for role in ["DOCTOR", "NURSE", "CLINICIAN", "COORDINATOR", "RECEPTIONIST", "PHARMACIST", "LAB_TECH", "ACCOUNTANT"] {
            store.set_user_role(&staff.user_id, role).unwrap();
            let grants = store.user_permissions(&staff.user_id).unwrap();
            let clinical = matches!(role, "DOCTOR" | "NURSE" | "CLINICIAN");
            let monitoring = clinical || role == "COORDINATOR";
            assert!(grants.contains(&"management:read".to_string()));
            for grant in ["monitoring:read", "patients:read", "observations:read"] {
                assert_eq!(grants.contains(&grant.to_string()), monitoring, "{role}: {grant}");
            }
            for grant in ["playback:manage", "alerts:acknowledge", "exports:create", "insights:use"] {
                assert_eq!(grants.contains(&grant.to_string()), clinical, "{role}: {grant}");
            }
        }
        assert!(!store.login("staff", "another secure password").unwrap().can_monitor());
    }

    #[test]
    fn bootstrap_login_permission_and_logout_work() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "System Administrator")
            .unwrap();
        let session = store.login("admin", "correct horse battery").unwrap();
        assert!(session.expires_at > session.issued_at);
        assert!(!session.session_id.is_empty());
        assert_eq!(session.username, "admin");
        assert!(store.has_permission("patients", "read"));
        assert!(store.has_permission("administration", "manage"));
        store.logout().unwrap();
        assert!(store.current_session().is_none());
    }

    #[test]
    fn weak_password_and_wrong_password_are_rejected() {
        let mut store = AuthStore::in_memory().unwrap();
        assert!(matches!(
            store.bootstrap_admin("admin", "short", "Admin"),
            Err(AuthError::WeakPassword)
        ));
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        assert!(matches!(
            store.login("admin", "wrong password"),
            Err(AuthError::InvalidCredentials)
        ));
    }

    #[test]
    fn administrators_can_create_and_assign_users() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        store.login("admin", "correct horse battery").unwrap();
        let user = store
            .create_user("nurse", "another secure password", "NURSE", &["ICU".into()])
            .unwrap();
        assert_eq!(user.roles, vec!["NURSE"]);
        assert_eq!(store.list_users().unwrap().len(), 2);
        store.set_user_role(&user.user_id, "ADMIN").unwrap();
        assert_eq!(
            store
                .list_users()
                .unwrap()
                .iter()
                .find(|item| item.user_id == user.user_id)
                .unwrap()
                .roles,
            vec!["ADMIN"]
        );
    }

    #[test]
    fn department_directory_preserves_access_and_archives_across_restart() {
        let mut store = AuthStore::in_memory().unwrap();
        store.bootstrap_admin("admin", "correct horse battery", "Admin").unwrap();
        store.login("admin", "correct horse battery").unwrap();
        for (code, name) in [("", "Test"), ("1X", "Bad"), ("LONG CODE", "Bad"), ("X", " ")] {
            assert!(matches!(store.add_department(code, name), Err(AuthError::InvalidDepartmentDetails)));
        }
        store.add_department(" ortho ", "Orthopedics").unwrap();
        assert!(store.has_department_access("ORTHO"));
        assert!(store.add_department("ORTHO", "Other").is_err());
        assert!(store.add_department("AA", "orthopedics").is_err());
        let user = store.create_user("test", "correct horse battery", "NURSE", &["ORTHO".into()]).unwrap();
        assert!(matches!(store.delete_department("ORTHO"), Err(AuthError::DepartmentAssigned)));
        store.set_user_departments(&user.user_id, &["ED".into()]).unwrap();
        store.delete_department("ORTHO").unwrap();
        store.delete_department("ICU").unwrap();
        store.initialize_schema().unwrap();
        assert!(!store.has_department_access("ICU"));
        assert!(!store.has_department_access("ORTHO"));
        assert!(store.set_user_departments(&user.user_id, &["ORTHO".into()]).is_err());
        assert!(store.add_department("ORTHO", "New unit").is_err());
        store.add_department("ORTHO", "Orthopedics").unwrap();
        assert_eq!(store.user_departments(&user.user_id).unwrap(), vec!["ED"]);
        assert_eq!(store.list_audit_events(1).unwrap()[0].action, "ADD_DEPARTMENT");
        for id in store.active_ids().unwrap() {
            if id != "ED" {
                store.delete_department(&id).unwrap();
            }
        }
        assert!(matches!(store.delete_department("ED"), Err(AuthError::LastDepartment)));
    }

    #[test]
    fn legacy_assignments_survive_directory_migration() {
        let mut store = AuthStore::in_memory().unwrap();
        store.connection.execute_batch(
            "DROP TABLE user_departments;
             DROP TABLE departments;
             CREATE TABLE user_departments(user_id TEXT, department_id TEXT CHECK(department_id IN ('ED','ICU')));
             INSERT INTO users VALUES('u','nurse','Nurse','unused','ACTIVE','now');
             INSERT INTO user_departments VALUES('u','ED');"
        ).unwrap();
        store.initialize_schema().unwrap();
        assert_eq!(store.user_departments("u").unwrap(), vec!["ED"]);
        store.add_department("TEST", "New department").unwrap();
        store.set_user_departments("u", &["TEST".into()]).unwrap();
        assert_eq!(store.user_departments("u").unwrap(), vec!["TEST"]);
    }

    #[test]
    fn administrators_can_limit_staff_to_selected_departments() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        store.login("admin", "correct horse battery").unwrap();
        let nurse = store
            .create_user(
                "nurse",
                "another secure password",
                "NURSE",
                &["ICU".into(), "ED".into()],
            )
            .unwrap();

        store
            .set_user_departments(&nurse.user_id, &["WARD".into()])
            .unwrap();
        let listed = store
            .list_users()
            .unwrap()
            .into_iter()
            .find(|user| user.user_id == nurse.user_id)
            .unwrap();
        assert_eq!(listed.departments, vec!["WARD"]);

        store.logout().unwrap();
        let session = store.login("nurse", "another secure password").unwrap();
        assert_eq!(session.departments, vec!["WARD"]);
        assert!(store.has_department_access("WARD"));
        assert!(!store.has_department_access("ICU"));

        store
            .set_user_departments(&nurse.user_id, &["ED".into()])
            .unwrap();
        assert_eq!(store.current_session().unwrap().departments, vec!["ED"]);
        assert!(store.has_department_access("ED"));
        assert!(!store.has_department_access("WARD"));
    }

    #[test]
    fn department_access_rejects_empty_or_unknown_assignments() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        store.login("admin", "correct horse battery").unwrap();
        let nurse = store
            .create_user("nurse", "another secure password", "NURSE", &["ICU".into()])
            .unwrap();

        assert!(matches!(
            store.set_user_departments(&nurse.user_id, &[]),
            Err(AuthError::InvalidDepartments)
        ));
        assert!(matches!(
            store.set_user_departments(&nurse.user_id, &["UNKNOWN".into()]),
            Err(AuthError::InvalidDepartments)
        ));
    }

    #[test]
    fn administrators_can_change_roles_and_delete_staff_but_not_themselves() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        let admin = store.login("admin", "correct horse battery").unwrap();
        let nurse = store
            .create_user("nurse", "another secure password", "NURSE", &["ICU".into()])
            .unwrap();

        store.set_user_role(&nurse.user_id, "DOCTOR").unwrap();
        let doctor = store
            .list_users()
            .unwrap()
            .into_iter()
            .find(|user| user.user_id == nurse.user_id)
            .unwrap();
        assert_eq!(doctor.roles, vec!["DOCTOR"]);

        assert!(matches!(
            store.delete_user(&admin.user_id),
            Err(AuthError::CannotDeleteSelf)
        ));
        store.delete_user(&nurse.user_id).unwrap();
        assert!(store
            .list_users()
            .unwrap()
            .iter()
            .all(|user| user.user_id != nurse.user_id));
        assert!(store
            .list_audit_events(20)
            .unwrap()
            .iter()
            .any(|event| event.action == "DELETE_USER"));
    }

    #[test]
    fn google_login_requires_link_and_active_local_user() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        assert!(store.google_login("subject", None).is_err());
        assert!(
            store
                .google_login("subject", Some(("admin".into(), "wrong".into())))
                .is_err()
        );
        let credentials = Some(("admin".into(), "correct horse battery".into()));
        let linked = store.google_login("subject", credentials.clone()).unwrap();
        assert!(store.google_login("another-subject", credentials).is_err());
        store.logout().unwrap();
        let session = store.google_login("subject", None).unwrap();
        assert_eq!(session.user_id, linked.user_id);
        assert_eq!(session.roles, linked.roles);
        store.logout().unwrap();
        store
            .connection
            .execute("UPDATE users SET status='DISABLED'", [])
            .unwrap();
        assert!(store.google_login("subject", None).is_err());
        assert!(store.current_session().is_none());
    }

    #[test]
    fn suspension_preserves_staff_assignments_and_blocks_session_access() {
        let mut store = AuthStore::in_memory().unwrap();
        store.bootstrap_admin("admin", "correct horse battery", "Admin").unwrap();
        let admin = store.login("admin", "correct horse battery").unwrap();
        let staff = store.create_user("staff", "another secure password", "NURSE", &["ED".into()]).unwrap();
        assert!(store.set_user_active(&admin.user_id, false).is_err());
        assert!(store.set_user_active("missing", false).is_err());
        store.set_user_active(&staff.user_id, false).unwrap();
        assert!(matches!(store.login("staff", "another secure password"), Err(AuthError::UserDisabled)));
        assert!(store.list_audit_events(10).unwrap().iter().any(|e| e.action == "SUSPEND_USER"));
        store.set_user_active(&staff.user_id, true).unwrap();
        let session = store.login("staff", "another secure password").unwrap();
        assert_eq!(session.departments, vec!["ED"]);
        store.connection.execute("UPDATE users SET status='DISABLED' WHERE id=?1", [staff.user_id]).unwrap();
        assert!(store.current_session().is_none());
    }

    #[test]
    fn alert_authorization_requires_department_access_and_logs_requests() {
        let mut store = AuthStore::in_memory().unwrap();
        assert!(store.authorize_alert("ED", "demo", "SNOOZE_REQUESTED").is_err());
        store.create_user("nurse", "another secure password", "NURSE", &["ED".into()]).unwrap();
        let user = store.login("nurse", "another secure password").unwrap();
        assert!(store.authorize_alert("ICU", "demo", "SNOOZE_REQUESTED").is_err());
        assert_eq!(store.authorize_alert("ED", "demo", "ACKNOWLEDGEMENT_REQUESTED").unwrap(), vec!["ED"]);
        let events = store.list_audit_events(2).unwrap();
        assert_eq!(events[0].action, "ACKNOWLEDGEMENT_REQUESTED");
        assert_eq!(events[0].actor_user_id.as_deref(), Some(user.user_id.as_str()));
        assert_eq!(events[1].action, "AUTHORIZATION_DENIED");
    }

    #[test]
    fn expired_sessions_fail_closed() {
        let mut store = AuthStore::in_memory().unwrap();
        store
            .bootstrap_admin("admin", "correct horse battery", "Admin")
            .unwrap();
        let mut session = store.login("admin", "correct horse battery").unwrap();
        session.expires_at = 0;
        store.current_session = Some(session);
        assert!(store.current_session().is_none());
        assert!(!store.has_permission("patients", "read"));
    }
}
