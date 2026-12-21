use super::{Failure, apply, internal};
use postgres::{
    Client, Config,
    config::{Host, SslMode},
};
use postgres_native_tls::MakeTlsConnector;
use serde_json::Value;

pub struct Store(Config, MakeTlsConnector);

impl Store {
    pub fn open(url: String) -> Result<Self, Failure> {
        let mut config: Config = url.parse().map_err(internal)?;
        config.connect_timeout(std::time::Duration::from_secs(5));
        let mut mode = SslMode::Require;
        #[cfg(unix)]
        if !config.get_hosts().is_empty()
            && config.get_hostaddrs().is_empty()
            && config
                .get_hosts()
                .iter()
                .all(|h| matches!(h, Host::Unix(_)))
        {
            mode = SslMode::Disable;
        }
        config.ssl_mode(mode);
        let store = Self(
            config,
            MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(internal)?),
        );
        store
            .connect()?
            .batch_execute(include_str!("../migrations/001_pilot.sql"))
            .map_err(internal)?;
        Ok(store)
    }

    fn connect(&self) -> Result<Client, Failure> {
        self.0.connect(self.1.clone()).map_err(internal)
    }

    pub fn ready(&self) -> bool {
        self.connect().is_ok_and(|mut c| c.batch_execute("SELECT version,records FROM pms_departments LIMIT 0; SELECT id FROM pms_audit LIMIT 0").is_ok())
    }

    pub fn records(
        &self,
        user: &str,
        dept: &str,
        action: &str,
        input: &Value,
    ) -> Result<Value, Failure> {
        let mut client = self.connect()?;
        let mut tx = client.transaction().map_err(internal)?;
        tx.execute(
            "INSERT INTO pms_departments(id) VALUES ($1) ON CONFLICT DO NOTHING",
            &[&dept],
        )
        .map_err(internal)?;
        let row=tx.query_one("SELECT version,records::text,to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') FROM pms_departments WHERE id=$1 FOR UPDATE",&[&dept]).map_err(internal)?;
        let (version, rows) = apply(
            input,
            action,
            row.try_get(0).map_err(internal)?,
            row.try_get(1).map_err(internal)?,
            row.try_get(2).map_err(internal)?,
        )?;
        if action != "load" {
            let raw = serde_json::to_string(&rows).map_err(internal)?;
            tx.execute(
                "UPDATE pms_departments SET version=$1,records=$2::text::jsonb WHERE id=$3",
                &[&version, &raw, &dept],
            )
            .map_err(internal)?;
        }
        tx.execute(
            "INSERT INTO pms_audit(actor,department,action,version) VALUES ($1,$2,$3,$4)",
            &[&user, &dept, &action, &version],
        )
        .map_err(internal)?;
        tx.commit().map_err(internal)?;
        Ok(serde_json::json!({"rows":rows,"version":version}))
    }
}
