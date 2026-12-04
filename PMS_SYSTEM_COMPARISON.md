# PMS System Comparison and Improvement Roadmap

## Purpose

This document compares the current PMS application with capabilities commonly found in established open-source patient-management and clinical systems. It is intended as a product-planning guide, not a clinical validation or regulatory assessment.

The comparison was informed by Context7 documentation for OpenMRS Patient Management and OpenEMR. OpenMRS documents patient registration, patient search, patient lists, appointments, service queues, bed management, ward workflows, admissions, transfers, and discharge. OpenEMR documents demographics, insurance, care teams, allergies, problems, medications, prescriptions, immunizations, notes, reminders, labs, vitals, appointments, portals, reporting, and FHIR/clinical-document exchange.

- [OpenMRS Patient Management](https://github.com/openmrs/openmrs-esm-patient-management)
- [OpenEMR](https://github.com/openemr/openemr)
- [Tauri documentation](https://v2.tauri.app/)

## Current PMS baseline

PMS currently provides:

- ICU-style patient roster and patient detail views
- Synthetic patient trajectories from `src-tauri/src/data.rs`
- Vital signs, labs, medications, and clinical alerts
- NEWS2 scoring and estimated SOFA information
- Signal-quality and biosignal visualizations
- Playback, scrubbing, acknowledgement, and alert snoozing
- Rust/Tauri backend with React/TypeScript frontend
- Windows and Linux desktop packaging

The current data is placeholder demonstration data. It is not a production EHR, clinical decision-support system, or medical device.

## Capability comparison

| Capability | Current PMS | Common mature PMS/EMR expectation | Recommendation |
| --- | --- | --- | --- |
| Patient identity | Synthetic name and ID | Durable patient identity, duplicate detection, demographics, identifiers | Add a stable patient identity model and duplicate-safe search |
| Patient search | Roster-focused | Search by name, ID, DOB, location, encounter, and status | Add global search with filters and recent patients |
| Registration | Not present | Registration and demographic editing | Add registration/edit workflow before importing MIMIC or live data |
| Patient lists | Roster | Saved cohorts, teams, queues, and worklists | Add saved patient lists and role-specific work queues |
| Ward/bed management | Display-only bed labels | Bed availability, admission, transfer, discharge, bed history | Add explicit bed state and ADT workflow |
| Encounters/visits | Simulation timeline | Encounter, visit, admission, transfer, discharge lifecycle | Add `Encounter` and `Visit` entities around the current snapshots |
| Vitals | Structured snapshot values | Time-stamped observations with units, source, quality, and provenance | Add observation metadata and source tracking |
| Labs | Selected derived fields | Test definitions, reference ranges, abnormal flags, specimen/time metadata | Add `LabResult` metadata and reference-range display |
| Medications | Display strings | Medication orders, administrations, dose, route, schedule, status, reconciliation | Split medication order from administration event |
| Allergies | Not present | Allergy, reaction, severity, verification status | Add allergies as a safety-critical patient section |
| Problems/diagnoses | Admission diagnosis string | Structured problem list, ICD/SNOMED-coded diagnoses, onset/status | Add coded diagnoses plus human-readable labels |
| Clinical notes | Not present | Progress, nursing, handoff, discharge, and patient notes | Add timestamped, author-attributed notes |
| Alerts | NEWS2-based generated alerts | Configurable rules, severity, acknowledgement, escalation, audit trail | Add alert rules, escalation policy, and immutable alert history |
| Care team | Not present | Assigned clinicians, roles, service, contact information | Add care-team assignment and responsibility display |
| Appointments/queues | Not present | Calendar, appointment status, service queues, wait states | Add later for outpatient or mixed-care workflows |
| Orders | Not present | Lab, imaging, medication, procedure, and referral orders | Add an order model with lifecycle status |
| Documentation exchange | Not present | Clinical summaries and document export | Add PDF/CSV export first, then FHIR resources |
| Interoperability | Tauri IPC only | FHIR/HL7 interfaces, terminology mapping, import/export | Add a versioned adapter boundary; do not bind UI directly to MIMIC tables |
| Reporting | Basic dashboard | Cohort reports, trends, utilization, quality metrics, export | Add report definitions and reproducible filters |
| Authentication | Not present | User accounts, roles, session management, least privilege | Required before real patient data is used |
| Auditability | Not present | Audit log for reads, writes, alert actions, and exports | Add append-only audit events |
| Privacy/security | Demo-only | Encryption, access control, retention, consent, backup, de-identification | Define a security model before using any identifiable data |
| Offline/sync | Local desktop simulation | Conflict handling, data freshness, synchronization status | Add only if the product needs multi-device operation |

## Highest-value improvements

### 1. Separate clinical data from simulation state

The current `PatientCohortRecord` mixes patient identity, clinical observations, medications, and a synthetic trajectory. Introduce separate domain concepts:

```text
Patient
Encounter
Location / Bed
Observation
LabResult
MedicationOrder
MedicationAdministration
Alert
ClinicalNote
CareTeamAssignment
```

Keep `WardSimulationState` as a view model generated from those domain objects. This makes the application compatible with MIMIC-IV, a local database, or a future live feed without rewriting the UI.

### 2. Add provenance and uncertainty to every observation

For each vital or lab value, store:

- Observation time and effective time
- Source system and source identifier
- Unit and normalized unit
- Reference range where applicable
- Measurement status and quality
- Whether the value is measured, copied, interpolated, or derived

This is especially important when converting irregular MIMIC-IV events into regular dashboard snapshots.

### 3. Add a real patient and encounter workflow

Prioritize patient search, patient summary, encounter timeline, ward/bed status, admission, transfer, and discharge. These workflows are common across OpenMRS-style patient management and are more foundational than adding more dashboard widgets.

### 4. Add safety and governance capabilities

Before real patient data is connected, add authentication, role-based permissions, audit logs, export controls, data retention rules, and a clear separation between demonstration data and clinical data.

### 5. Add standards-based integration

Use an adapter layer for MIMIC-IV first. Later, expose stable resources or endpoints that can map to FHIR concepts such as Patient, Encounter, Observation, DiagnosticReport, MedicationRequest, MedicationAdministration, AllergyIntolerance, CarePlan, and Appointment.

## Suggested implementation order

1. Define domain types and an in-memory repository.
2. Refactor `data.rs` into a demo-data adapter.
3. Add patient search, patient summary, and encounter timeline.
4. Add observation provenance, units, reference ranges, and missingness states.
5. Add structured medications, allergies, diagnoses, notes, and care-team data.
6. Add admission/transfer/discharge and bed-state workflows.
7. Build a MIMIC-IV ETL adapter that produces the repository’s domain types.
8. Add authentication, roles, audit logging, and controlled exports.
9. Add FHIR-compatible import/export and integration tests.

## What not to copy blindly

- Do not treat synthetic NEWS2/SOFA values as clinically validated decision support.
- Do not expose MIMIC-IV identifiers or derived data as identifiable patient names.
- Do not interpolate measurements without showing that they were interpolated.
- Do not add billing, scheduling, or broad EHR workflows before the ICU observation model is reliable.
- Do not use the application with real patient data until privacy, security, access control, and regulatory requirements have been addressed.

## Review questions

- Is PMS primarily an ICU monitoring dashboard, a full patient-management system, or both?
- Should the first real-data adapter target MIMIC-IV CSV files, PostgreSQL, or an API?
- Which user roles need access: bedside nurse, physician, unit coordinator, analyst, or administrator?
- Which workflows are essential for the first production-like release: observation review, handoff, alerts, or ADT?
