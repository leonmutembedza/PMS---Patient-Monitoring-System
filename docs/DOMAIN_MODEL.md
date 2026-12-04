# PMS Domain Model

Status: reviewable design proposal  
Scope: first production-like ICU/patient-management boundary  
Source context: `AGENTS.md`, `PMS_SYSTEM_COMPARISON.md`, and `src-tauri/src/models.rs`

## 1. Design goals

The domain model must:

- Keep patient identity and clinical records separate from playback and UI state.
- Support demo fixtures, MIMIC-IV-derived data, and a future repository/API without changing React workflows.
- Preserve source provenance, measurement quality, missingness, and derivation status.
- Represent lifecycle events explicitly: admission, transfer, discharge, medication ordering/administration, and alert actions.
- Use stable identifiers and UTC timestamps at the domain boundary.
- Avoid implying that synthetic NEWS2/SOFA values are clinically validated decisions.

This document defines the first concrete contract. It does not choose persistence technology or implement the types.

## 2. Shared value objects and conventions

The Rust and TypeScript representations should use equivalent names and JSON shapes.

| Concept | Proposed shape | Rules |
| --- | --- | --- |
| `Id` | opaque string | UUID/ULID for PMS-created records; source IDs remain in provenance, not as display names |
| `Timestamp` | RFC 3339 UTC string | Required for clinical events; never use a local-time-only string |
| `Code` | `{ system, code, display? }` | `system` identifies ICD, SNOMED, LOINC, RxNorm, local, or MIMIC mapping |
| `Status` | closed enum string | Unknown values must deserialize as an explicit `UNKNOWN`/`OTHER` state, not silently disappear |
| `Quantity` | `{ value, unit, normalized_value?, normalized_unit? }` | Preserve original unit and normalized value when conversion occurs |
| `Provenance` | source, source_id, observed_at, received_at, method, derivation | Required on observations, labs, medication events, alerts, and imported notes |
| `DataQuality` | `MEASURED`, `DERIVED`, `INTERPOLATED`, `COPIED`, `ESTIMATED`, `MISSING`, `CONFLICTING`, `INVALID` | UI must expose non-measured states |
| `RecordMeta` | created/updated timestamps and actor/source | System-generated records use an explicit system actor |

IDs are immutable. Display labels such as patient names, bed labels, and department names are mutable presentation fields.

## 3. Core entities

### 3.1 Patient

Represents the person, independent of any admission or ICU stay.

```text
Patient {
  id: Id
  display_name: String              // demo/deidentified label; never raw MIMIC identity
  identifiers: [Identifier]
  birth_date: Option<Date>          // omit when unavailable; do not infer from age
  administrative_sex: Option<Code>
  demographics: Demographics
  allergies: [AllergySummary]       // detailed Allergy entity may follow in a later slice
  active: bool
  meta: RecordMeta
}
```

`Patient` must not contain bed, department, current vitals, active alerts, or playback fields. A patient may have many encounters and may have no current location.

### 3.2 Encounter

Represents a bounded episode of care, including an ICU stay or ward visit.

```text
Encounter {
  id: Id
  patient_id: Id
  encounter_type: `ED` | `INPATIENT` | `ICU` | `OUTPATIENT` | `OTHER`
  status: `PLANNED` | `ACTIVE` | `ON_HOLD` | `COMPLETED` | `CANCELLED`
  class_code: Option<Code>
  admission_time: Timestamp
  discharge_time: Option<Timestamp>
  admission_source: Option<String>
  discharge_disposition: Option<String>
  reason: Option<Code>
  current_location_id: Option<Id>
  parent_encounter_id: Option<Id>
  provenance: Provenance
  meta: RecordMeta
}
```

Transfers are represented by location history/events, not by mutating the encounter's original admission. `parent_encounter_id` supports an ICU encounter nested in a hospital admission.

### 3.3 Location and Bed

`Location` models a physical or logical care area. `Bed` is an assignable position within a location.

```text
Location {
  id: Id
  name: String
  location_type: `HOSPITAL` | `UNIT` | `ROOM` | `OTHER`
  parent_location_id: Option<Id>
  department_code: Option<Code>
  active: bool
}

Bed {
  id: Id
  location_id: Id
  label: String
  status: `AVAILABLE` | `OCCUPIED` | `CLEANING` | `BLOCKED` | `OUT_OF_SERVICE`
  current_encounter_id: Option<Id>
  effective_from: Timestamp
  effective_to: Option<Timestamp>
  meta: RecordMeta
}
```

Assignment history is append-only. A bed cannot have two overlapping active assignments. UI labels such as `ICU-01` are not patient identifiers.

### 3.4 Observation

Represents a time-stamped measurement or derived clinical value. Vitals and non-laboratory signals use this entity.

```text
Observation {
  id: Id
  patient_id: Id
  encounter_id: Id
  category: `VITAL_SIGN` | `RESPIRATORY` | `NEUROLOGIC` | `SCORE_INPUT` | `OTHER`
  concept: Code
  value: Option<Quantity | Code | Boolean | String>
  effective_time: Timestamp
  received_time: Option<Timestamp>
  status: `FINAL` | `PRELIMINARY` | `CORRECTED` | `CANCELLED`
  reference_range: Option<ReferenceRange>
  quality: DataQuality
  provenance: Provenance
  note: Option<String>
}
```

Examples include heart rate, respiratory rate, blood pressure, SpO2, temperature, oxygen support, and consciousness. Blood pressure may be one observation with components or separate systolic/diastolic/MAP observations; the chosen representation must be consistent across adapters.

### 3.5 LabResult

Represents a laboratory result with specimen and result metadata. It is separate from `Observation` because specimen timing, reference ranges, and abnormal flags are first-class requirements.

```text
LabResult {
  id: Id
  patient_id: Id
  encounter_id: Id
  test: Code
  value: Option<Quantity | Code | String>
  specimen_type: Option<Code>
  collected_at: Option<Timestamp>
  resulted_at: Timestamp
  status: `PRELIMINARY` | `FINAL` | `CORRECTED` | `CANCELLED`
  reference_range: Option<ReferenceRange>
  abnormal_flag: `NORMAL` | `LOW` | `HIGH` | `CRITICAL` | `UNKNOWN`
  quality: DataQuality
  provenance: Provenance
  note: Option<String>
}
```

The current `LabResults` struct becomes a projection over the latest relevant `LabResult` records, not the storage model.

### 3.6 MedicationOrder

Represents an instruction/request to administer medication; it is not proof that medication was given.

```text
MedicationOrder {
  id: Id
  patient_id: Id
  encounter_id: Id
  medication: Code
  dose: Option<Quantity>
  route: Option<Code>
  frequency: Option<String>
  indication: Option<Code>
  status: `DRAFT` | `ACTIVE` | `ON_HOLD` | `DISCONTINUED` | `COMPLETED` | `CANCELLED`
  ordered_at: Timestamp
  start_at: Option<Timestamp>
  end_at: Option<Timestamp>
  ordering_actor_id: Option<Id>
  provenance: Provenance
}
```

Free-text `dose`, `route`, and `category` may remain in an adapter only. The domain should retain coded medication and structured dose where available.

### 3.7 MedicationAdministration

Represents an administration attempt or recorded administration event linked to an order when known.

```text
MedicationAdministration {
  id: Id
  patient_id: Id
  encounter_id: Id
  medication_order_id: Option<Id>
  medication: Code
  dose: Option<Quantity>
  route: Option<Code>
  status: `SCHEDULED` | `IN_PROGRESS` | `COMPLETED` | `NOT_GIVEN` | `CANCELLED`
  administered_at: Timestamp
  performer_id: Option<Id>
  reason_not_given: Option<String>
  provenance: Provenance
}
```

An order may have zero, one, or many administrations. `NOT_GIVEN` must not be rendered as an administered dose.

### 3.8 Alert

Represents a rule evaluation or clinically relevant notification with immutable history and separate user actions.

```text
Alert {
  id: Id
  patient_id: Id
  encounter_id: Id
  rule_code: Code
  severity: `ADVISORY` | `WARNING` | `CRITICAL`
  status: `OPEN` | `ACKNOWLEDGED` | `SNOOZED` | `ESCALATED` | `RESOLVED` | `DISMISSED`
  title: String
  explanation: String
  triggering_record_ids: [Id]
  raised_at: Timestamp
  acknowledged_at: Option<Timestamp>
  acknowledged_by: Option<Id>
  snoozed_until: Option<Timestamp>
  resolved_at: Option<Timestamp>
  resolved_by: Option<Id>
  provenance: Provenance
}
```

Alert actions should be separate append-only events if auditability is required. Acknowledgement, snooze, escalation, and resolution must never erase the original trigger or explanation.

### 3.9 ClinicalNote

Represents authored clinical or operational documentation.

```text
ClinicalNote {
  id: Id
  patient_id: Id
  encounter_id: Id
  note_type: `PROGRESS` | `NURSING` | `HANDOFF` | `DISCHARGE` | `OTHER`
  status: `DRAFT` | `SIGNED` | `AMENDED` | `CANCELLED`
  author_id: Id
  authored_at: Timestamp
  signed_at: Option<Timestamp>
  text: String
  amended_note_id: Option<Id>
  provenance: Provenance
  meta: RecordMeta
}
```

Signed notes are immutable; amendments create a new note linked to the prior note.

### 3.10 CareTeamAssignment

Represents responsibility for an encounter or patient during a time interval.

```text
CareTeamAssignment {
  id: Id
  patient_id: Id
  encounter_id: Option<Id>
  practitioner_id: Id
  role: `ATTENDING` | `PHYSICIAN` | `NURSE` | `RESPIRATORY_THERAPIST` | `PHARMACIST` | `COORDINATOR` | `OTHER`
  status: `PROPOSED` | `ACTIVE` | `ENDED` | `CANCELLED`
  assigned_at: Timestamp
  ended_at: Option<Timestamp>
  service: Option<Code>
  provenance: Provenance
}
```

Assignments are time-bounded so historical alerts and notes can identify the responsible team at that time.

## 4. Derived application models

The current `WardSimulationState` remains a UI/view model, not a persisted clinical entity:

```text
WardSimulationState {
  playback: PlaybackState
  patients: [PatientSummaryView]
  alert_counts: AlertCounts
}
```

`PatientSummaryView` is assembled from `Patient`, the active `Encounter`, current `Bed` assignment, latest `Observation`/`LabResult`, active `Alert`, and current medication projections. `News2Score`, estimated SOFA, trend direction, confidence, staleness, and contributing factors are derived projections with explicit `DERIVED` provenance.

Playback state (`current_time`, `is_playing`, `speed_multiplier`) must never change clinical timestamps. Demo playback selects records from a fixture timeline; it does not mutate the domain repository.

## 5. Repository and adapter boundary

The application layer should depend on interfaces equivalent to:

```text
PatientRepository
EncounterRepository
LocationRepository
ObservationRepository
LabResultRepository
MedicationRepository
AlertRepository
ClinicalNoteRepository
CareTeamRepository
```

Adapters implement those interfaces for:

1. `DemoDataAdapter` — converts current `data.rs` fixtures into domain records and a deterministic simulation timeline.
2. `MimicAdapter` — imports filtered, deidentified MIMIC-IV data while retaining source identifiers and derivation metadata.
3. Future API/database adapters — provide the same domain contract without leaking storage schemas into React.

Tauri commands should return domain DTOs or view DTOs, not raw database rows. React should not know MIMIC item IDs, table names, or Rust storage details.

## 6. Migration from `src-tauri/src/models.rs`

| Current type/field | Target | Migration note |
| --- | --- | --- |
| `PatientCohortRecord.id` | `Patient.id` plus `Encounter.id` | Keep current ID as a stable demo patient ID; generate an encounter ID per cohort episode |
| `bed`, `department` | `Location` + `Bed` + encounter assignment | Create a location tree and a time-bounded bed assignment |
| `name`, `age`, `gender` | `Patient` demographics | Preserve demo labels; represent unavailable birth date/sex as missing rather than inferred |
| `admission_diagnosis` | `Encounter.reason` plus coded problem projection | Keep text during migration; add `Code` when mapping exists |
| `baseline_trajectory` | `Observation[]` + `LabResult[]` + derived scores | Convert each snapshot into timestamped records; retain offset in demo provenance only |
| `VitalSigns` | multiple `Observation` records | Map each field to a concept code, quantity/unit, timestamp, quality, and provenance |
| `on_supplemental_o2` | `Observation` | Store oxygen support as coded/boolean observation; do not hide it in score logic |
| `consciousness: String` | `Observation` with coded value | Replace free text with an enum/code mapping and retain unknown state |
| `LabResults` | `LabResult[]` | Create one result per analyte; preserve result time, units, range, and abnormal flag |
| `MedicationEvent` | `MedicationOrder` and/or `MedicationAdministration` | A demo event with no order/admin distinction should be marked as `DERIVED` and mapped conservatively |
| `News2Score` | derived `ScoreProjection` | Store component inputs and rule/version metadata; do not treat as a measured result |
| `sofa_est` | derived score projection | Rename to make estimated/unsupported assumptions visible; include missing-input explanation |
| `confidence`, `staleness_minutes` | derived view fields from provenance | Compute from timestamps and quality; do not persist as authoritative clinical facts |
| `ContributingFactor` | alert/score explanation projection | Link each factor to triggering record IDs where possible |
| `PatientAlert` | `Alert` + action history | Remove duplicated patient/bed/name fields; resolve them through relationships |
| `PatientSummary` | `PatientSummaryView` | Build from repositories; retain `previous_score` and trend as derived view data |
| `WardSimulationState` | `WardSimulationState` view model | Keep playback fields, but populate patients from the domain projection |

Migration should be staged:

1. Add domain DTOs and conversion functions without changing UI commands.
2. Implement `DemoDataAdapter` from current fixtures.
3. Make existing Tauri commands produce the same view JSON from the adapter.
4. Move scoring and alert derivation to operate on observations/labs.
5. Add repository-backed MIMIC fixtures and replace direct `data.rs` access.
6. Remove legacy structs only after the frontend and tests consume the new DTOs.

## 7. Testable acceptance criteria

### Identity and encounter

- A patient can have two encounters without duplicating the patient record.
- An encounter references exactly one patient and has `admission_time <= discharge_time` when discharged.
- A patient with no active encounter has no current bed assignment.
- Raw MIMIC identifiers never appear in `display_name`.

### Location and bed

- A bed cannot be assigned to two active encounters at the same time.
- Admission, transfer, and discharge produce an inspectable assignment history.
- A transfer changes the active bed/location without changing the encounter ID.
- Bed status is derived consistently from assignments and explicit operational blocks.

### Observations and labs

- Every observation has an effective timestamp, concept, quality, and provenance.
- Every numeric result exposes its unit; converted values preserve the original unit.
- Missing, stale, interpolated, conflicting, and invalid values are distinguishable in serialized output.
- A `LabResult` preserves specimen/result timing and reference range when supplied.
- Derived NEWS2/SOFA projections identify their rule version and input record IDs.

### Medications

- An order with no administration cannot appear as administered.
- A `NOT_GIVEN` administration requires a reason or an explicit unknown reason state.
- Medication events with an unknown route or dose remain visible as incomplete, not silently dropped.

### Alerts and notes

- An alert retains its original rule, severity, explanation, trigger IDs, and raised time after acknowledgement or snooze.
- Alert actions are attributable to an actor and timestamped.
- A signed note cannot be edited in place; an amendment links to the original.
- Alert and note queries are scoped to patient and encounter, preventing cross-patient leakage.

### Adapters and UI boundary

- Demo and MIMIC adapters can populate the same repository/view interfaces.
- React receives stable DTOs without MIMIC table names or item IDs.
- Playback changes selected demo time only and does not rewrite clinical timestamps.
- Existing patient roster, detail, playback, acknowledgement, and snooze workflows remain behaviorally compatible during migration.

### Safety and privacy

- Synthetic score and alert outputs are labeled derived/demo-only until validated.
- Exported fixtures contain no direct identifiers or downloaded MIMIC source data.
- Serialization tests reject missing patient/encounter ownership for clinical records.
- Cross-platform CI runs domain and adapter tests on Linux and Windows.

## 8. Open decisions for review

1. Should the first persistence layer be SQLite, an in-memory repository, or both behind the same interface?
2. Should blood pressure be represented as one component observation or three linked observations?
3. Which terminology systems are required in the first release: local codes only, LOINC/SNOMED, or MIMIC mappings plus local codes?
4. Should allergies and diagnoses be included in this model revision or added as the next bounded context?
5. Which user/actor identity model is needed before acknowledgement, notes, exports, and audit events are enabled?

