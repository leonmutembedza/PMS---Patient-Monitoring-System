# PMS Agent Roles and Task Plan

This document defines the agent roles required to evolve PMS from a synthetic ICU dashboard into a structured, extensible patient-management system.

## 1. Product and Clinical Workflow Agent

### Mission

Translate the product goal into clear ICU and patient-management workflows.

### Tasks

- Define the primary users: bedside nurse, physician, unit coordinator, analyst, and administrator.
- Document the main workflows:
  - Patient search and selection
  - Patient summary review
  - Vital and laboratory review
  - Alert acknowledgement and escalation
  - Handoff and clinical notes
  - Admission, transfer, discharge, and bed assignment
- Prioritize features for the first production-like release.
- Define terminology and acceptance criteria with clinical stakeholders.
- Identify workflows that must remain demonstration-only until safety validation is complete.

### Deliverables

- Product requirements document
- Workflow diagrams or acceptance scenarios
- Prioritized backlog
- Clinical terminology glossary

## 2. Domain Model and Architecture Agent

### Mission

Create a stable domain model that separates clinical data from simulation and UI state.

### Tasks

- Replace the overloaded `PatientCohortRecord` boundary with explicit concepts:
  - `Patient`
  - `Encounter`
  - `Location` and `Bed`
  - `Observation`
  - `LabResult`
  - `MedicationOrder`
  - `MedicationAdministration`
  - `Alert`
  - `ClinicalNote`
  - `CareTeamAssignment`
- Define identifiers, timestamps, units, statuses, and relationships.
- Preserve a view-model layer for `WardSimulationState`.
- Define repository and adapter interfaces so demo data, MIMIC-IV, and future APIs can share the same application layer.
- Document data ownership and module boundaries between Rust and React.

### Deliverables

- Rust and TypeScript domain types
- Repository interfaces
- Architecture decision records
- Migration plan from current placeholder models

## 3. MIMIC-IV Data Engineering Agent

### Mission

Convert MIMIC-IV event tables into the PMS domain model without losing provenance or uncertainty.

### Tasks

- Select ICU stays and define cohort filters.
- Join `patients`, `admissions`, `icustays`, `chartevents`, `labevents`, and medication tables.
- Map MIMIC item IDs to clinical concepts.
- Normalize units and handle invalid, missing, duplicated, and conflicting observations.
- Resample irregular observations into dashboard windows only when required.
- Preserve source identifiers, source timestamps, units, and derivation status.
- Derive or calculate NEWS2/SOFA inputs with explicit missingness rules.
- Create a deidentified display mapping; never expose raw identifiers as patient names.
- Produce small fixtures for local development and CI.

### Deliverables

- ETL or preprocessing pipeline
- Item-ID and unit mapping files
- MIMIC-to-PMS transformation documentation
- Representative test fixtures
- Data-quality report

## 4. Rust Backend Agent

### Mission

Implement the application services, persistence boundary, simulation behavior, and Tauri commands.

### Tasks

- Implement repositories for patients, encounters, observations, medications, alerts, and notes.
- Refactor `data.rs` into a demo-data adapter.
- Keep simulation playback separate from clinical records.
- Implement admission, transfer, discharge, and bed-state transitions.
- Implement alert rules, acknowledgement, snoozing, escalation, and history.
- Add provenance and confidence handling to observations.
- Expose stable, typed Tauri IPC commands.
- Add validation for command inputs and state transitions.
- Add persistence only after the domain model and storage choice are approved.

### Deliverables

- Tested Rust services and commands
- Migration-safe domain implementation
- Backend error model
- Unit and integration tests

## 5. Frontend and UX Agent

### Mission

Turn the clinical domain model into safe, understandable, cross-platform workflows.

### Tasks

- Build global patient search and filtered patient lists.
- Improve patient summary and encounter timeline views.
- Add observation tables with units, timestamps, provenance, and missingness indicators.
- Add structured medication, allergy, diagnosis, note, and care-team sections.
- Add ward, bed, admission, transfer, and discharge workspaces.
- Improve alert presentation, acknowledgement state, escalation state, and explanations.
- Handle loading, empty, stale, unavailable, and error states consistently.
- Maintain Windows and Linux-compatible UI behavior.
- Add accessible keyboard navigation, focus states, contrast, and responsive layouts.

### Deliverables

- Updated React screens and components
- UX states and interaction specifications
- Accessibility checks
- Frontend tests and fixtures

## 6. Clinical Safety and Validation Agent

### Mission

Ensure that clinical calculations and alerts are transparent, bounded, and not misleading.

### Tasks

- Verify NEWS2 scoring against the intended scoring standard.
- Verify the estimated SOFA implementation and identify unsupported assumptions.
- Review alert thresholds, hysteresis, escalation, and snooze behavior.
- Define behavior for missing, stale, interpolated, and conflicting measurements.
- Ensure explanations show which measurements caused an alert.
- Create edge-case and boundary-value tests.
- Add clear demonstration-only and non-diagnostic notices where appropriate.
- Review any future clinical use against applicable validation and regulatory requirements.

### Deliverables

- Clinical calculation validation report
- Alert-rule specification
- Boundary and failure-mode test suite
- Safety review checklist

## 7. Interoperability Agent

### Mission

Make PMS integrable without coupling the UI to one source database.

### Tasks

- Define mappings to FHIR concepts such as Patient, Encounter, Observation, DiagnosticReport, MedicationRequest, MedicationAdministration, AllergyIntolerance, CarePlan, and Appointment.
- Design import/export boundaries and versioning.
- Add terminology mapping for diagnoses, labs, medications, units, and departments.
- Implement controlled CSV/JSON export first.
- Add FHIR import/export only after domain types stabilize.
- Test round trips and preserve provenance across conversions.

### Deliverables

- Interoperability mapping specification
- Versioned import/export schemas
- FHIR examples and conformance tests

## 8. Security and Privacy Agent

### Mission

Prevent unauthorized access, unsafe export, and accidental exposure of patient data.

### Tasks

- Define authentication and session requirements.
- Implement role-based access control and least privilege.
- Add append-only audit events for reads, writes, alert actions, and exports.
- Define encryption, key handling, backups, retention, and deletion policies.
- Separate demo fixtures from real clinical data.
- Add secrets and credential scanning to CI.
- Review MIMIC-IV credentialing, data-use, and derived-data restrictions.
- Threat-model Tauri IPC, local storage, file exports, and future network endpoints.

### Deliverables

- Security architecture
- Threat model
- Access-control matrix
- Audit and retention specification
- Security test plan

## 9. QA and Test Engineering Agent

### Mission

Prove that features work across data, UI, backend, and supported operating systems.

### Tasks

- Maintain Rust unit and integration tests.
- Maintain DSP and frontend tests.
- Add repository, adapter, IPC, and serialization tests.
- Add fixture-based MIMIC transformation tests.
- Add regression tests for alerts, playback, interpolation, and boundary values.
- Add Windows and Linux CI validation.
- Test clean installs with `npm ci`.
- Test release bundle generation for `.deb`, `.rpm`, AppImage, MSI, and NSIS where supported.
- Track flaky tests and coverage gaps.

### Deliverables

- Automated test suite
- CI test matrix
- Release smoke tests
- Test coverage and risk report

## 10. DevOps and Release Agent

### Mission

Make builds reproducible and releases safe to publish.

### Tasks

- Maintain GitHub Actions for Ubuntu and Windows.
- Cache Node, Rust, and Tauri dependencies safely.
- Validate lockfiles and clean installation behavior.
- Build platform-specific release artifacts.
- Publish draft releases from version tags.
- Add artifact checksums and release metadata.
- Manage signing configuration when credentials are available.
- Keep generated files, build output, and local Graphify artifacts out of Git.
- Document rollback and release recovery procedures.

### Deliverables

- CI workflow
- Release workflow
- Artifact and checksum policy
- Versioning and release checklist

## Recommended execution sequence

1. Product and Clinical Workflow Agent defines scope and acceptance criteria.
2. Domain Model and Architecture Agent defines the stable data boundary.
3. Clinical Safety Agent reviews calculations and alert semantics in parallel.
4. MIMIC-IV Data Engineering Agent builds fixtures and the first adapter.
5. Rust Backend Agent implements repositories and services.
6. Frontend and UX Agent implements the workflows against the domain boundary.
7. Interoperability and Security Agents harden the external interfaces.
8. QA Agent adds end-to-end coverage.
9. DevOps Agent validates cross-platform builds and release artifacts.

## Shared rules for every agent

- Use Graphify to navigate the project. Start with `graphify-out/GRAPH_REPORT.md` and follow relationships in `graphify-out/graph.json`. Check the current source for changes since the graph was built.
- Do not use real patient-identifiable data in development fixtures.
- Do not present synthetic calculations as clinically validated decisions.
- Preserve source provenance and uncertainty.
- Add tests for every new domain rule.
- Keep platform-specific code isolated behind adapters or configuration.
- Update documentation when setup, data contracts, or release behavior changes.
- Do not commit generated build output, `graphify-out/`, credentials, or downloaded datasets.

## Context handoff

- Before a long task approaches a context boundary, create or update the root `HANDOFF.md` with the goal, verified facts, decisions, changed files, test/build results, uncommitted work, blockers, and exact next steps. Never put secrets or patient data in the handoff.
- Treat automatic context compaction as platform-controlled. Preserve task continuity in `HANDOFF.md` instead of relying on compressed conversation memory; on continuation, read the handoff and verify its claims against the current workspace and Git state.
- When the user requests a new chat, prepare the handoff first. If conversation creation is unavailable, state that plainly and leave `HANDOFF.md` ready for the user to open or paste into the new chat; never claim a chat was created.
