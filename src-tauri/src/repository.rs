use crate::data::generate_mimic_cohort;
use crate::models::PatientCohortRecord;

/// Stable boundary between the simulation/application layer and a data source.
/// Demo fixtures and the future MIMIC-IV adapter can implement this contract
/// without exposing source tables to Tauri commands or React.
pub trait CohortRepository: Send + Sync {
    fn load_cohort(&self) -> Vec<PatientCohortRecord>;
}

pub struct SyntheticRepository;

impl CohortRepository for SyntheticRepository {
    fn load_cohort(&self) -> Vec<PatientCohortRecord> {
        generate_mimic_cohort()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn synthetic_repository_returns_domain_records() {
        let cohort = SyntheticRepository.load_cohort();
        assert!(!cohort.is_empty());
        assert!(cohort.iter().all(|patient| !patient.id.is_empty()));
    }
}
