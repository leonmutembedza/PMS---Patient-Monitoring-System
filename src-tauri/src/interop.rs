use crate::models::{PatientCohortRecord, PatientSnapshot};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct FhirPatient {
    pub resource_type: &'static str,
    pub id: String,
    pub identifier_label: String,
    pub display: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FhirObservation {
    pub resource_type: &'static str,
    pub id: String,
    pub subject: String,
    pub effective_time_offset_min: i32,
    pub heart_rate: Option<f32>,
    pub respiratory_rate: Option<f32>,
    pub oxygen_saturation: Option<f32>,
    pub provenance: &'static str,
}

pub fn patient_resource(patient: &PatientCohortRecord) -> FhirPatient {
    FhirPatient {
        resource_type: "Patient",
        id: patient.id.clone(),
        identifier_label: "internal-pms-id".to_string(),
        display: patient.name.clone(),
    }
}

pub fn observation_resources(patient: &PatientCohortRecord) -> Vec<FhirObservation> {
    patient
        .baseline_trajectory
        .iter()
        .map(|snapshot| observation_resource(patient, snapshot))
        .collect()
}

fn observation_resource(
    patient: &PatientCohortRecord,
    snapshot: &PatientSnapshot,
) -> FhirObservation {
    FhirObservation {
        resource_type: "Observation",
        id: format!("{}-obs-{}", patient.id, snapshot.time_offset_min),
        subject: patient.id.clone(),
        effective_time_offset_min: snapshot.time_offset_min,
        heart_rate: snapshot.vitals.heart_rate,
        respiratory_rate: snapshot.vitals.resp_rate,
        oxygen_saturation: snapshot.vitals.spo2,
        provenance: "pms-domain-v1",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mimic::MimicFixtureRepository;
    use crate::repository::CohortRepository;

    #[test]
    fn maps_fixture_to_fhir_oriented_resources_without_raw_table_names() {
        let repo = MimicFixtureRepository::from_json(r#"{"patients":[{"subject_label":"000123","bed":"ICU-01","age":64,"gender":"F","department":"ICU","admission_diagnosis":"Sepsis","snapshots":[{"time_offset_min":0,"heart_rate":110.0,"resp_rate":24.0,"systolic_bp":90.0,"diastolic_bp":55.0,"spo2":93.0,"temp_c":38.5,"lactate":3.2}]}]}"#).unwrap();
        let patient = &repo.load_cohort()[0];
        assert_eq!(patient_resource(patient).resource_type, "Patient");
        assert_eq!(
            observation_resources(patient)[0].resource_type,
            "Observation"
        );
        assert_eq!(
            observation_resources(patient)[0].provenance,
            "pms-domain-v1"
        );
    }
}
