use crate::models::{
    LabResults, MedicationEvent, News2Score, PatientCohortRecord, PatientSnapshot, VitalSigns,
};
use crate::repository::CohortRepository;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct MimicFixture {
    pub patients: Vec<MimicFixturePatient>,
}

#[derive(Debug, Deserialize)]
pub struct MimicFixturePatient {
    pub subject_label: String,
    pub bed: String,
    pub age: u8,
    pub gender: String,
    pub department: String,
    pub admission_diagnosis: String,
    pub snapshots: Vec<MimicFixtureSnapshot>,
}

#[derive(Debug, Deserialize)]
pub struct MimicFixtureSnapshot {
    pub time_offset_min: i32,
    pub heart_rate: Option<f32>,
    pub resp_rate: Option<f32>,
    pub systolic_bp: Option<f32>,
    pub diastolic_bp: Option<f32>,
    pub spo2: Option<f32>,
    pub temp_c: Option<f32>,
    pub lactate: Option<f32>,
}

pub struct MimicFixtureRepository {
    cohort: Vec<PatientCohortRecord>,
}

impl MimicFixtureRepository {
    pub fn from_json(input: &str) -> Result<Self, serde_json::Error> {
        let fixture: MimicFixture = serde_json::from_str(input)?;
        Ok(Self {
            cohort: fixture.patients.into_iter().map(map_patient).collect(),
        })
    }
}

impl CohortRepository for MimicFixtureRepository {
    fn load_cohort(&self) -> Vec<PatientCohortRecord> {
        self.cohort.clone()
    }
}

fn map_patient(patient: MimicFixturePatient) -> PatientCohortRecord {
    let snapshots = patient
        .snapshots
        .into_iter()
        .map(|snapshot| {
            let vitals = VitalSigns {
                heart_rate: snapshot.heart_rate,
                resp_rate: snapshot.resp_rate,
                systolic_bp: snapshot.systolic_bp,
                diastolic_bp: snapshot.diastolic_bp,
                mean_arterial_pressure: None,
                spo2: snapshot.spo2,
                temp_c: snapshot.temp_c,
                on_supplemental_o2: false,
                consciousness: "UNKNOWN".to_string(),
            };
            PatientSnapshot {
                time_offset_min: snapshot.time_offset_min,
                vitals,
                labs: LabResults {
                    lactate: snapshot.lactate,
                    wbc: None,
                    creatinine: None,
                    platelets: None,
                    bilirubin: None,
                    ph: None,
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
                    risk_tier: "NOT_ASSESSED".to_string(),
                },
                sofa_est: 0,
                confidence: "MODERATE".to_string(),
                staleness_minutes: 0,
                contributing_factors: Vec::new(),
            }
        })
        .collect::<Vec<_>>();
    PatientCohortRecord {
        id: format!("mimic-{}", patient.subject_label),
        bed: patient.bed,
        name: format!("MIMIC subject {}", patient.subject_label),
        age: patient.age as u32,
        gender: patient.gender,
        department: patient.department,
        admission_diagnosis: patient.admission_diagnosis,
        baseline_trajectory: snapshots,
        medications: Vec::<MedicationEvent>::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_deidentified_fixture_to_domain_records() {
        let repo = MimicFixtureRepository::from_json(r#"{"patients":[{"subject_label":"000123","bed":"ICU-01","age":64,"gender":"F","department":"ICU","admission_diagnosis":"Sepsis","snapshots":[{"time_offset_min":0,"heart_rate":110.0,"resp_rate":24.0,"systolic_bp":90.0,"diastolic_bp":55.0,"spo2":93.0,"temp_c":38.5,"lactate":3.2}]}]}"#).unwrap();
        let cohort = repo.load_cohort();
        assert_eq!(cohort[0].id, "mimic-000123");
        assert_eq!(cohort[0].name, "MIMIC subject 000123");
        assert_eq!(cohort[0].baseline_trajectory[0].labs.lactate, Some(3.2));
    }
}
