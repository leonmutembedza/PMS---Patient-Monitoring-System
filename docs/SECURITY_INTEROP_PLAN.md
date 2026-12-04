# PMS Security and Interoperability Implementation Plan

## Purpose and scope

This plan defines the implementation sequence for authentication, role-based access control (RBAC), audit events, export controls, and FHIR-oriented interoperability in PMS.

It follows the boundaries in `AGENTS.md` and `PMS_SYSTEM_COMPARISON.md`:

- Keep demo/simulation data separate from real clinical data.
- Preserve source identifiers, timestamps, units, provenance, and uncertainty.
- Keep the React UI independent of MIMIC-IV tables or any one storage system.
- Treat current NEWS2/SOFA behavior as demonstration logic until clinically validated.
- Do not connect identifiable patient data until security and governance controls are implemented and tested.

This is an implementation plan, not a regulatory assessment or a claim that PMS is ready for clinical use.

## Target architecture

```text
React UI
  -> typed Tauri commands
  -> application services
     -> authorization policy + audit event writer
     -> repositories / adapters
        -> demo data adapter
        -> MIMIC-IV adapter
        -> future FHIR/API adapter
```

Security decisions belong in backend services, not only in React. The UI may hide unavailable actions for usability, but every read, write, acknowledgement, note, and export must be authorized again at the Tauri/application-service boundary.

FHIR conversion belongs at an adapter boundary. Internal domain objects remain the source of truth for application behavior; FHIR resources are versioned interchange representations.

## Implementation phases

### Phase 0: establish constraints and threat model

Before adding authentication or interoperability code:

1. Decide whether PMS is offline single-user desktop software, a multi-user clinical application, or both.
2. Define the deployment trust boundary: local workstation, shared workstation, or service-backed deployment.
3. Inventory protected objects: patients, encounters, observations, medications, alerts, notes, care-team assignments, exports, and configuration.
4. Document the distinction between demo mode, deidentified MIMIC-IV mode, and identifiable clinical mode.
5. Record threats involving Tauri IPC, local files, export folders, logs, backups, update packages, and future network endpoints.
6. Define data retention, deletion, backup, and incident-response ownership before production-like data is loaded.

Deliverables:

- Threat model and trust-boundary diagram
- Data classification table
- Security decision record for offline versus service-backed authentication
- List of security assumptions and unresolved clinical/governance decisions

### Phase 1: authentication and session management

#### Recommended direction

Use an external identity provider or service-backed identity system for multi-user deployments. Do not invent password storage or cryptography in the Tauri client. For a strictly offline demonstration mode, use an explicit local-demo profile that cannot be mistaken for production authentication and cannot access real patient data.

#### Implementation tasks

- Define a stable `User` identity with immutable subject ID, display name, status, organization, and authentication-provider reference.
- Define a `Session` containing subject ID, issued time, expiry, authentication strength, device/session ID, and revocation state.
- Enforce short-lived access tokens and refresh/revocation behavior in the service boundary; do not persist long-lived secrets in ordinary application state.
- Store only the minimum session material needed by the desktop client, using the platform credential store where available.
- Clear session state on logout, expiry, lock, and account disablement.
- Require reauthentication or step-up authentication for high-risk actions such as bulk export, permission changes, or administrative configuration.
- Make authentication state visible: signed out, authenticating, authenticated, expired, locked, offline-demo, or unavailable.
- Ensure authentication failures do not reveal whether a patient or account exists.

#### Acceptance criteria

- A signed-out user cannot query patient data through direct Tauri invocation.
- Expired or revoked sessions fail closed.
- Logout removes usable credentials from the client session.
- Demo mode is clearly labeled and cannot silently switch to identifiable-data mode.
- Authentication events are recorded without storing passwords, tokens, or sensitive payloads in the audit log.

### Phase 2: RBAC and authorization policy

Start with role-based permissions, then add care-team or department scope only where required. Authorization should be deny-by-default and evaluated on the server/application-service side.

#### Initial roles

| Role | Intended access |
| --- | --- |
| Bedside nurse | Assigned-unit patients, observations, alerts, handoff notes, medication administration visibility, acknowledgement actions |
| Physician | Assigned patients, diagnoses, notes, orders/medication review, alert actions, approved exports |
| Unit coordinator | Registration, patient lists, bed state, admission/transfer/discharge workflows |
| Analyst | Approved deidentified cohorts, reports, and explicitly permitted exports; no unrestricted clinical notes |
| Administrator | User/role configuration, policy configuration, audit review, system health; patient access only when explicitly granted |
| Demo user | Synthetic fixtures only; no real or imported patient data |

#### Permission model

Represent permissions as stable capabilities rather than hard-coding role checks throughout the UI:

```text
patient.read
patient.search
encounter.read
adt.manage
observation.read
medication.read
medication.administer
alert.read
alert.acknowledge
alert.escalate
note.read
note.write
export.deidentified
export.identifiable
audit.read
access.manage
configuration.manage
```

Add scope to each authorization decision where applicable:

- Unit, ward, department, or facility
- Assigned care team
- Patient or encounter relationship
- Data sensitivity, especially notes and identifiers
- Export purpose and requested fields

#### Tasks

- Create a centralized policy evaluator with explicit subject, action, resource, and scope inputs.
- Define authorization failure codes that do not leak resource existence.
- Enforce row/resource filtering in repositories, not after data reaches React.
- Add a permission matrix test for every role and sensitive action.
- Separate read access from export access; export is never implied by read permission.
- Require a reason or purpose code for identifiable exports and administrative access.

#### Acceptance criteria

- Every Tauri command has an authorization decision before repository access.
- A user cannot access an unassigned patient by changing an ID in the UI or IPC request.
- Analysts can receive approved deidentified data without receiving unrestricted notes or identifiers.
- Permission changes take effect after session refresh or explicit policy reload and are audited.

### Phase 3: append-only audit events

Audit events must explain who did what, to which resource, when, under which session, and with what result. Do not place clinical payloads, access tokens, passwords, or full note text in the audit stream.

#### Event shape

```text
AuditEvent {
  event_id
  occurred_at
  actor_user_id
  actor_role_snapshot
  session_id
  action
  outcome                 // success, denied, failed
  resource_type
  resource_id_hash        // or scoped reference, according to deployment policy
  encounter_id_hash
  purpose_of_use
  source                   // UI, Tauri IPC, import, export, background job
  reason_code
  changed_fields          // names only, never sensitive values
  correlation_id
  schema_version
}
```

#### Events to record

- Login, logout, session expiry, lock, and authentication failure
- Patient/encounter search and record view, subject to the selected privacy policy
- Note creation, update, and access
- Alert acknowledgement, snooze, escalation, and resolution
- Admission, transfer, discharge, and bed assignment
- Medication order or administration changes
- Import, transformation, validation failure, and source-mapping changes
- Export request, approval, generation, download, and failure
- Role, permission, policy, and configuration changes
- Backup, restore, retention, and deletion operations

#### Integrity and retention

- Use append-only storage with restricted deletion and separate administrative controls.
- Add event sequence numbers or tamper-evident chaining where the deployment requires stronger integrity evidence.
- Make audit timestamps unambiguous and store them in UTC with the originating timezone metadata only when useful.
- Define retention by deployment policy; do not silently delete audit events with ordinary clinical records.
- Provide filtered audit review for authorized administrators without exposing unrelated patient content.
- Test that denied operations are logged and that logging failure fails safely for high-risk writes/exports.

### Phase 4: export controls

Exports are a separate security boundary. A user who can view data must not automatically be able to export it.

#### Export classes

1. **Demo export** — synthetic data only; may be enabled for all demo users.
2. **Deidentified export** — approved fields with identifiers removed or transformed; intended for analysts and development.
3. **Limited clinical export** — selected patient/encounter data for an approved workflow.
4. **Identifiable/bulk export** — restricted to explicitly authorized roles, with purpose, approval, and stronger audit requirements.

#### Controls

- Use allowlisted export profiles instead of arbitrary field selection by default.
- Require the caller to provide purpose, destination type, requested format, and scope.
- Re-check authorization immediately before generation and again before download where practical.
- Apply field-level redaction for names, dates, identifiers, notes, free text, and source IDs.
- Prevent exports to unsafe locations or warn when the destination is outside managed storage.
- Do not include raw MIMIC identifiers or derived data outside the approved data-use boundary.
- Add size and row limits, with an explicit approval path for larger exports.
- Include a manifest with schema version, export profile, generation time, source mode, and redaction status.
- Include checksums for generated artifacts when integrity verification matters.
- Audit export request, approval, generated file, download, and failure separately.
- Avoid putting patient data in filenames, application logs, crash reports, or telemetry.

#### Acceptance criteria

- Export permissions are tested independently from view permissions.
- A deidentified export can be verified not to contain configured identifier fields.
- Failed, denied, canceled, and partial exports leave an audit event and no misleading success state.
- Export behavior is consistent on Windows and Linux paths and does not rely on shell-specific commands.

## FHIR-oriented interoperability plan

### Boundary and versioning

Use a versioned adapter package between the internal PMS domain and FHIR. Begin with controlled JSON/CSV exports for domain stabilization, then add FHIR R4-compatible import/export. Keep mapping logic out of React and avoid making FHIR JSON the internal persistence model by default.

Every conversion should preserve:

- Source system and source identifier
- Effective and recorded timestamps
- Original and normalized units
- Data status and quality
- Derivation/interpolation status
- Mapping version and terminology version
- Conversion warnings and unmapped fields

### Initial resource mappings

| PMS concept | FHIR-oriented resource | Mapping notes |
| --- | --- | --- |
| Patient | `Patient` | Stable PMS patient ID maps to an internal identifier; names and identifiers require explicit privacy policy. MIMIC subjects remain deidentified. |
| Encounter | `Encounter` | Admission, ICU stay, transfer, and discharge become encounter status/class/location periods. Preserve source stay IDs in controlled provenance extensions rather than display names. |
| Location / Bed | `Location` | Unit and bed hierarchy; availability and operational state are PMS concerns, while FHIR location periods represent occupancy context. |
| Observation | `Observation` | Vitals and point measurements use coded concepts, value, unit, effective time, status, interpretation, method, and provenance. Missing/interpolated values must not appear as ordinary measured values. |
| LabResult | `Observation` and optionally `DiagnosticReport` | Individual results map to `Observation`; grouped panels/reports map to `DiagnosticReport` with references. Include reference ranges and abnormal flags. |
| MedicationOrder | `MedicationRequest` | Preserve medication, dose, route, timing, intent, status, requester, and encounter. Normalize terminology before export. |
| MedicationAdministration | `MedicationAdministration` | Represent actual administration status/time/dose separately from the order. Do not infer administration from an order alone. |
| Allergy | `AllergyIntolerance` | Include verification, clinical status, reaction, severity, and onset where available. |
| Diagnosis / Problem | `Condition` | Keep coded concept, display text, clinical status, verification status, onset, and encounter linkage. |
| ClinicalNote | `DocumentReference` or `Composition` | Choose based on whether PMS needs a document artifact or structured clinical composition; control free-text export carefully. |
| CareTeamAssignment | `CareTeam` | Map team members, roles, periods, and encounter/patient scope. |
| Alert | `DetectedIssue` or PMS extension | A generated alert may require a profile/extension because alert lifecycle, acknowledgement, and escalation are application-specific. Preserve rule version and triggering observations. |
| Care plan / workflow | `CarePlan` | Use for explicit plans, goals, activities, and responsible teams; do not map every UI task automatically. |
| Appointment / queue | `Appointment` and service-specific workflow resources | Defer until scheduling/queue workflows are in scope. |

### Provenance and terminology

- Add `Provenance` resources or equivalent conversion metadata for imported/generated resources where the deployment needs traceability.
- Maintain mapping tables for MIMIC item IDs, LOINC-like lab concepts, UCUM units, medication terminology, and diagnosis terminology.
- Store unmapped concepts as explicit warnings; never silently discard them.
- Preserve original source values alongside normalized values when safe and permitted.
- Record whether a value was observed, copied, interpolated, imputed, or derived.
- Version every mapping table and include its version in export metadata.

### Interoperability sequence

1. Stabilize PMS domain types and repository interfaces.
2. Define versioned JSON schemas for Patient, Encounter, Observation, medications, alerts, notes, and care teams.
3. Implement round-trip tests for controlled JSON/CSV import and export.
4. Implement read-only FHIR export for a small resource set: Patient, Encounter, Observation, DiagnosticReport, and MedicationRequest.
5. Add MedicationAdministration, AllergyIntolerance, Condition, CareTeam, and notes after their internal models stabilize.
6. Add FHIR import with validation, quarantine of invalid records, and explicit conflict handling.
7. Add profile/conformance tests and version negotiation before external integration.
8. Add scoped network endpoints only after authentication, RBAC, audit, and export controls are operational.

## Cross-cutting test plan

### Authentication and RBAC

- Expired, revoked, malformed, and missing sessions
- Deny-by-default behavior for every Tauri command
- Role/permission matrix and unit/department scope
- Direct IPC attempts that bypass UI controls
- Step-up authentication for identifiable/bulk export

### Audit

- Successful and denied reads/writes
- Alert, ADT, medication, note, import, and export events
- Append-only behavior and tamper/error handling
- No secrets or clinical payloads in events or logs
- Correlation of one user action across IPC, service, repository, and export events

### Export

- Deidentification and field allowlists
- Destination validation on Windows and Linux
- Size limits, cancellation, partial failure, and retry behavior
- Export manifest and checksum validation
- MIMIC data-use restrictions and raw identifier suppression

### FHIR/interoperability

- Required-field and terminology validation
- Unit normalization and reference-range preservation
- Missing, stale, conflicting, interpolated, and derived observations
- Medication order versus administration distinction
- Round-trip conversion without loss of provenance
- Unknown/unmapped concepts reported rather than silently dropped

## Delivery order and ownership

1. Security/Privacy Agent: threat model, data classification, authentication decision, and access-control matrix.
2. Domain Model and Architecture Agent: security-aware domain identifiers, provenance, scope, and adapter interfaces.
3. Rust Backend Agent: authorization middleware, repositories, audit writer, and typed commands.
4. Interoperability Agent: versioned schemas, mapping tables, and initial FHIR export.
5. Frontend/UX Agent: session states, permission-aware actions, export review, and audit/admin views.
6. QA Agent: cross-platform security, export, conversion, and regression tests.
7. DevOps/Release Agent: secret scanning, artifact controls, signing configuration, and secure release checklist.
8. Clinical Safety Agent: review of alert provenance, derived values, missingness, and any clinical content exposed through exports.

## Release gates

Do not enable identifiable clinical mode or external FHIR endpoints until all of the following are true:

- Authentication and session expiry are implemented and tested.
- RBAC is enforced at backend/application-service boundaries.
- Sensitive reads, writes, alert actions, and exports produce audit events.
- Export profiles, redaction, approval, and destination controls are tested.
- Demo, MIMIC-IV, and identifiable modes are clearly separated.
- FHIR mappings preserve provenance and report unmapped data.
- Windows and Linux CI covers clean installation, tests, and relevant packaging paths.
- Security, privacy, and clinical-safety reviews have signed off on the intended deployment scope.

