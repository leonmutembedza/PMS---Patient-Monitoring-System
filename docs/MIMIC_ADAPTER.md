# MIMIC-IV-to-PMS Adapter Plan

## Purpose and scope

This document defines a concrete, read-only ingestion plan for converting MIMIC-IV data into the PMS domain boundary. It follows the project direction in `AGENTS.md` and `PMS_SYSTEM_COMPARISON.md`: MIMIC-IV is an adapter input, not a database contract exposed to React or Tauri commands.

The first release should support a reproducible ICU cohort and observation review. It should not claim to be a production EHR, validated clinical decision-support system, or replacement for bedside documentation.

## Target PMS concepts

The adapter should emit these concepts rather than the current synthetic `PatientCohortRecord` shape:

| PMS concept | MIMIC-IV source | Notes |
| --- | --- | --- |
| `Patient` | `hosp.patients` | Use a stable internal PMS ID; retain `subject_id` only as protected provenance. |
| `Encounter` | `hosp.admissions`, `icu.icustays` | One hospital admission may contain multiple ICU stays. |
| `Location` / `Bed` | `icu.icustays` (`first_careunit`, `last_careunit`) | MIMIC does not provide a live bed-management feed; represent unit history, not bed availability. |
| `Observation` | `icu.chartevents`, selected `hosp.labevents` | Preserve event time, chart time, item, unit, value, source, and quality. |
| `LabResult` | `hosp.labevents`, `hosp.d_labitems` | Attach specimen time, result status, reference range when available, and abnormal flag. |
| `MedicationOrder` | `hosp.prescriptions` | An order is not proof that a medication was administered. |
| `MedicationAdministration` | `icu.inputevents`, selected `hosp.emar` / `emar_detail` when available | Preserve administration/start/end times and rate or dose separately. |
| `Diagnosis` / problem | `hosp.diagnoses_icd`, `hosp.d_icd_diagnoses` | Keep ICD code and label; do not imply an active problem without a defined status rule. |
| `Procedure` | `hosp.procedures_icd`, `icu.procedureevents` | Keep performed time and source table. |
| `ClinicalNote` | `hosp` note tables only if licensed/available to the deployment | Keep out of the first adapter unless note governance is approved. |
| Derived score input | normalized observations and labs | Store derivation inputs and version; do not treat a score as measured data. |

The adapter output should be versioned, for example `pms-mimic/v1`, and should be consumable by an in-memory repository or fixture loader without importing MIMIC table names into the UI.

## Source tables and extraction scope

### Required identity and encounter tables

- `hosp.patients`: `subject_id`, `gender`, `anchor_age`, `anchor_year`, `anchor_year_group`.
- `hosp.admissions`: `subject_id`, `hadm_id`, admission/discharge timestamps, admission/discharge location, admission type, insurance, and admission diagnosis where present.
- `icu.icustays`: `subject_id`, `hadm_id`, `stay_id`, ICU in/out timestamps, `first_careunit`, and `last_careunit`.

The initial cohort should select adult ICU stays with a valid `stay_id`, valid ICU interval, and a documented first-stay policy. A safe default is one first ICU stay per `subject_id`, with an option to include all stays for longitudinal analyses.

### Observations and labs

- `icu.chartevents`: bedside charted observations, including vital signs, oxygen-related observations, neurological observations, and device settings where the selected item IDs support them.
- `hosp.labevents`: laboratory results, joined to `hosp.d_labitems` for labels and specimen context.
- `hosp.d_labitems`: lab item dictionary and category metadata.
- `icu.datetimeevents`: time-based ICU events when needed for the selected clinical concepts.

Do not ingest all item IDs by default. Maintain an explicit item catalog containing MIMIC `itemid`, concept key, expected unit, allowed source tables, conversion rule, and clinical review status.

### Medications, inputs, and procedures

- `hosp.prescriptions`: medication orders and intended schedule.
- `icu.inputevents`: ICU-administered fluids, medications, rates, amounts, and start/end times where available.
- `hosp.emar` and `hosp.emar_detail`: administration evidence if included in the licensed deployment and release version.
- `icu.procedureevents`: ICU procedures and device-related events.
- `hosp.procedures_icd`: coded hospital procedures.

Medication order and administration records must remain separate. A prescription can be displayed as an order, but it must not be converted into an administration event merely because the order exists.

## Key joins and cardinality

Use the following join keys and validate cardinality at every stage:

```text
patients.subject_id
  └── admissions.subject_id
        └── icustays.hadm_id + subject_id
              ├── chartevents.stay_id
              ├── inputevents.stay_id
              ├── procedureevents.stay_id
              └── labevents.subject_id + hadm_id
```

Rules:

1. Treat `(subject_id, hadm_id)` as the hospital-encounter key.
2. Treat `stay_id` as the ICU-encounter key.
3. Join `labevents` through `(subject_id, hadm_id)` and then restrict by the ICU interval; do not join labs to an ICU stay by `subject_id` alone.
4. For events with a `stay_id`, require matching `(subject_id, hadm_id, stay_id)` before emission.
5. Keep events outside the selected ICU window in a rejected-record report rather than silently attaching them.
6. Never explode a patient or encounter because of a many-to-many join; each output row must have a declared grain.

Recommended grains:

- Patient: one row per `subject_id`.
- Encounter: one row per `stay_id`.
- Raw observation: one row per source event key, such as `(stay_id, charttime, itemid, source row identifier)`.
- Normalized observation: one row per source event after unit conversion; preserve a link to the raw event.
- Snapshot: one row per encounter and resampling bucket.

## Cohort and time-window policy

The adapter should use an explicit configuration rather than hidden defaults:

```yaml
cohort:
  adults_only: true
  first_icu_stay_only: true
  careunits: []
window:
  start: icu_intime
  duration_hours: 24
  bucket_minutes: 60
```

The first PMS fixture should use a 24-hour window from `intime`, with optional pre-ICU context disabled by default. A later analysis mode may use hospital admission time or a clinically reviewed baseline window, but the selected anchor must be recorded in metadata.

## Item and unit normalization

Maintain a versioned mapping file with at least:

```text
itemid
concept_key
source_table
source_label
source_unit
canonical_unit
conversion
value_type
valid_range
mapping_status
```

Normalization rules:

- Map by `itemid`, not by free-text label alone.
- Preserve the original label, value, unit, and item ID.
- Convert only units with an approved deterministic rule.
- Reject or quarantine unsupported units; do not guess.
- Normalize numeric values to a canonical unit used by PMS, such as `mmHg`, `bpm`, `C`, `percent`, `mmol/L`, or `g/dL`.
- Store categorical values using a controlled concept key while retaining the original text.
- Distinguish numeric values from `valuenum` and display values from `value`.
- Treat impossible values as data-quality findings unless the source definition explicitly permits them.
- Handle Fahrenheit/Celsius, kPa/mmHg, pounds/kilograms, and percent/fraction conversions only through tested mappings.
- Do not merge arterial and non-arterial measurements into one concept without retaining measurement site/type.

For conflicting values in the same bucket, retain all raw observations and choose a display value using a documented policy: latest valid observation, highest-quality source, or no aggregate when conflict cannot be resolved. The policy must be recorded in the snapshot metadata.

## Resampling and derived snapshots

MIMIC events are irregular. PMS may display regular dashboard windows, but resampling must be a view transformation, not destruction of the source timeline.

For each encounter and bucket:

1. Select source events whose effective time falls inside the bucket.
2. Keep the raw event list and source timestamps.
3. Calculate a display value only when the concept's aggregation rule allows it.
4. Mark the result as `measured`, `aggregated`, `carried_forward`, `interpolated`, or `derived`.
5. Store the source event IDs used to produce the result.

Recommended aggregation defaults:

| Concept type | Default bucket rule |
| --- | --- |
| Vitals | Latest valid measurement in bucket; optionally show min/max separately. |
| Continuous device settings | Latest valid setting plus source timestamp. |
| Labs | Latest result in bucket; never interpolate laboratory results. |
| Medication rates | Time-weighted or latest active rate, only if duration semantics are valid. |
| Binary events | Any-event flag plus count and source timestamps. |
| Neurological assessments | Latest assessment; preserve the component observations. |

Carry-forward and interpolation should be disabled for safety-sensitive calculations unless a clinical review explicitly approves the rule. If enabled for visualization, the PMS observation must show the age of the source value and the derivation status.

## NEWS2 and SOFA handling

Scores must be derived after normalization and must be versioned. Each score record should include:

- score name and algorithm version;
- score timestamp and bucket;
- component values used;
- component source observation IDs;
- missing-component list;
- imputation or carry-forward policy, if any;
- `derived` provenance status;
- a demonstration/non-diagnostic disclaimer in the UI until validated.

If required NEWS2 or SOFA components are missing, the adapter should emit an incomplete score state rather than silently assigning a normal value. Unsupported assumptions—such as replacing an unavailable neurological assessment with a default—must be prohibited by default.

## Provenance model

Every emitted entity should carry an ingestion envelope containing:

```json
{
  "adapter": "mimic-iv",
  "adapter_version": "1.0.0",
  "dataset_release": "MIMIC-IV release used for the run",
  "source_table": "icu.chartevents",
  "source_key": "stable source-row reference",
  "source_subject_id": "protected internal value",
  "source_hadm_id": "protected internal value",
  "source_stay_id": "protected internal value",
  "source_time": "source timestamp",
  "transformation": "unit conversion or aggregation description",
  "derivation_status": "measured|aggregated|carried_forward|interpolated|derived",
  "mapping_version": "item mapping version"
}
```

The UI should receive a safe provenance summary, not unrestricted raw identifiers. The repository may retain protected source references for audit and reproducibility, subject to the deployment's access controls.

## Missingness and data quality

Missingness is a first-class state, not zero and not normal. Use explicit states such as:

- `not_observed`: no source event in the requested interval;
- `not_applicable`: concept does not apply or was not available for the encounter;
- `invalid`: source value failed validation;
- `conflicting`: multiple incompatible values require review;
- `stale`: last value exceeds the configured freshness threshold;
- `withheld`: deliberately excluded by privacy or release policy.

For each extraction run, produce counts for:

- source rows read and rejected;
- encounters selected and excluded;
- observations mapped, unmapped, invalid, duplicated, and conflicting;
- units converted and unsupported;
- snapshots with complete, partial, and missing score inputs;
- medications separated into orders and administrations.

Fail the run on schema/key corruption. Do not fail the whole run because individual clinical values are missing; quarantine them and report the reason.

## Fixtures and CI strategy

Fixtures must be small, synthetic or legally distributable extracts derived under the MIMIC data-use terms. Never commit downloaded MIMIC files, raw identifiers, credentials, or full tables.

Create a fixture set covering:

1. One adult ICU stay with regular vitals and labs.
2. Irregular observations requiring bucket selection.
3. Multiple units requiring conversion.
4. Duplicate and conflicting observations.
5. Missing NEWS2/SOFA components.
6. A hospital admission with two ICU stays.
7. A medication order without administration.
8. An administration with a rate and start/end time.
9. Events outside the selected ICU window.
10. Invalid numeric and unsupported-unit records.

CI should test deterministic transformation from fixture input to a versioned expected PMS JSON output. Tests should assert identifiers, timestamps, units, derivation status, source links, missingness, and rejection counts—not only displayed values.

## Privacy, licensing, and operational constraints

- MIMIC-IV access requires the applicable PhysioNet credentialing, training, and data-use agreement. The adapter must not bypass those requirements.
- Keep raw MIMIC data outside the repository and outside packaged desktop artifacts.
- Do not convert deidentified MIMIC identifiers into names, realistic addresses, or other identifying fields.
- Use a generated display label such as `MIMIC subject 000123` only in controlled research/demo views, and prefer an internal PMS identifier in general UI code.
- Separate raw, normalized, derived, and fixture storage locations with access controls.
- Do not upload MIMIC data or derived row-level data to third-party services, telemetry, issue trackers, or CI logs.
- Redact source identifiers and timestamps from error logs unless the deployment explicitly authorizes protected audit logging.
- Treat derived row-level datasets as governed data; verify redistribution restrictions before sharing fixtures or releases.
- Keep authentication, authorization, audit logging, retention, encryption, and export controls as prerequisites for any identifiable clinical source.

## Delivery phases

### Phase 1: contract and fixtures

Define the versioned PMS adapter schema, item catalog format, provenance envelope, missingness vocabulary, and fixture cases. No UI or source-code changes are required to approve this phase.

### Phase 2: identity and ICU encounters

Implement selection and validation of `patients`, `admissions`, and `icustays`. Emit patients, encounters, unit history, and extraction diagnostics.

### Phase 3: observations and labs

Add the reviewed item catalog, unit conversions, raw-to-normalized provenance, bucketed snapshots, and missingness states.

### Phase 4: medications and procedures

Add order/administration separation, procedure events, and explicit source-table provenance.

### Phase 5: derived scores and repository integration

Add versioned NEWS2/SOFA derivation with incomplete-score behavior, then load the adapter output through the repository boundary used by demo data.

### Phase 6: validation and governance

Run fixture tests, data-quality checks, privacy review, and clinical safety review. Only then consider broader cohorts, FHIR export, or use beyond demonstration/research.

## Acceptance criteria

The adapter plan is ready for implementation when:

- every emitted record has a declared grain and stable internal ID;
- every observation and lab has source time, unit, provenance, and missingness status;
- joins are validated for duplicate and orphan records;
- raw observations remain recoverable from each derived snapshot;
- orders cannot be mistaken for administrations;
- incomplete clinical scores remain visibly incomplete;
- fixture tests cover conversion, resampling, conflicts, and privacy redaction;
- no raw MIMIC data or credentials enter Git, CI artifacts, logs, or desktop bundles;
- the repository boundary can accept demo, MIMIC, and future API adapters without UI changes.

## References

- [MIMIC-IV documentation](https://mimic.mit.edu/docs/iv/)
- [MIMIC-IV database structure](https://mimic.mit.edu/docs/iv/modules/)
- [PhysioNet MIMIC-IV access and usage](https://physionet.org/content/mimiciv/)
- [PMS agent roles and task plan](../AGENTS.md)
- [PMS system comparison and improvement roadmap](../PMS_SYSTEM_COMPARISON.md)
