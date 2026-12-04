# Clinical Safety Review

## Scope and status

This review covers `src-tauri/src/clinical.rs` and `src-tauri/src/engine.rs`, including the Graphify-identified path:

```text
SimulationManager
  -> build_ward_summary
  -> get_interpolated_snapshot
  -> calculate_news2 / evaluate_confidence / generate_explainability
```

The current implementation is a synthetic playback/demo system. It must not be used for diagnosis, triage, treatment decisions, or real-time clinical monitoring until the calculations, data semantics, alert workflow, and validation evidence have been reviewed by qualified clinical stakeholders.

## Observed calculation assumptions

### NEWS2-like calculation

`calculate_news2` implements the following point bands (clinical.rs:3-116):

- Respiratory rate: `<=8`, `9-11`, `12-20`, `21-24`, `>=25`.
- SpO2 Scale 1: `<=91`, `92-93`, `94-95`, `>=96`.
- Supplemental oxygen: fixed `+2` when enabled.
- Systolic blood pressure: `<=90`, `91-100`, `101-110`, `111-219`, `>=220`.
- Heart rate: `<=40`, `41-50`, `51-90`, `91-110`, `111-130`, `>=131`.
- Consciousness: exactly `"ALERT"` scores 0; every other string scores 3.
- Temperature: `<=35`, `<=36`, `<=38`, `<=39`, `>39`.

Important assumptions and risks:

1. The function is named and documented as NEWS2, but the code does not model NEWS2 configuration choices such as SpO2 Scale 2 or the oxygen-delivery distinction used by some clinical protocols. The supported scoring configuration must be explicitly specified and validated.
2. Missing numeric observations score zero rather than being marked unknown. A patient with missing respiratory rate, SpO2, blood pressure, heart rate, or temperature can therefore receive an artificially reassuring total.
3. Any consciousness value other than the exact uppercase string `ALERT` scores 3. Empty strings, unknown values, spelling/case differences, and unvalidated labels are treated as severely altered consciousness.
4. No range, unit, plausibility, or finite-number validation is performed. NaN, infinity, negative values, and physiologically impossible values need explicit handling before calculation.
5. The risk tier is not just a total-score mapping: any individual respiratory rate, SpO2, SBP, heart-rate, or temperature score of 3 forces `HIGH`. This is a product rule that needs clinical approval and test coverage.
6. Diastolic BP, MAP, and all laboratory values are not inputs to the NEWS2 score.

### Explainability assumptions

`generate_explainability` creates narrative factors from thresholds in clinical.rs:119-333. It assumes:

- SBP `<=90` indicates severe hypotension/circulatory failure and SBP `>=220` indicates a hypertensive crisis.
- Lactate `>=2.2` is moderate and `>=4.0` is high.
- Respiratory rate `<=8` or `>=25` is high impact.
- SpO2 thresholds are interpreted without a separately configured target range.
- Any consciousness value other than `ALERT` is an altered level of consciousness.

These are explanatory heuristics, not validated diagnoses. Some wording is stronger than the available evidence—for example, “indicative of circulatory failure,” “impending decompensation,” and “severe anaerobic tissue hypoperfusion.” Narrative text should be clinically reviewed and should distinguish observation from interpretation.

The factor list can also disagree with score provenance: lactate contributes explanatory points but does not contribute to NEWS2, while oxygen and consciousness can be scored based on coarse boolean/string fields. Tests should verify that every displayed point and statement is traceable to a defined input and does not imply that labs changed NEWS2.

### Confidence calculation

`evaluate_confidence` counts only four missing vital fields—heart rate, respiratory rate, SBP, and SpO2—and ignores temperature, consciousness, oxygen status, labs, source quality, and conflicting measurements (clinical.rs:335-350).

- `UNRELIABLE`: staleness `>180` minutes or at least two missing counted vitals.
- `MODERATE`: staleness `>60` minutes or exactly one missing counted vital.
- `HIGH`: otherwise.

Boundary behavior is strict: 60 minutes is still `HIGH` when all counted inputs exist; 180 minutes is not `UNRELIABLE` unless it exceeds 180. Negative staleness is accepted and can produce `HIGH`. The confidence label does not suppress NEWS2 scoring or alerts.

## Alert and trend assumptions

`build_ward_summary` uses the current score and the score 30 simulation minutes earlier (engine.rs:83-184):

- `RAPID_DETERIORATING` at score delta `>=3`.
- `DETERIORATING` at positive delta below 3.
- `IMPROVING` for negative delta.
- `STABLE` for zero delta.
- `CRITICAL` when NEWS2 total `>=7` or the 30-minute delta is `>=4`.
- `WARNING` when NEWS2 total `>=5` or the delta is `>=2`, unless already critical.

The comments call this “hysteresis,” but the implementation is thresholding plus snooze suppression; it does not implement clear/recovery thresholds or alert state transitions. The following risks need explicit product decisions:

1. A score jump can create a critical alert even when the absolute score remains below 7.
2. A score of exactly 5 or 7 is included; deltas of exactly 2 or 4 are included.
3. The first 30 minutes compare against time zero, not a prior observed measurement.
4. Alerts are recalculated on every ward summary and use the same patient-level key (`<patient.id>-news2`). There is no event identity, deduplication history, escalation history, or resolution state.
5. Acknowledgement is a boolean map entry and is not reset when a new episode occurs, when the score changes, or when the alert clears.
6. Snooze accepts any integer duration, including zero and negative values. There is no maximum duration, reason, user identity, audit event, or protection against suppressing a high-risk alert.
7. Snooze and acknowledgement are not included in the alert payload as separate state transitions. The `snoozed_until_min` field is always `None` for generated alerts even when an alert is suppressed.
8. Critical and warning totals count currently generated alerts, not unique alert episodes or unresolved alerts.
9. Sorting uses NEWS2 and then `sofa_est`; the comment mentions missing/staleness priority, but the comparator does not use confidence, staleness, or missingness.

## Missing, stale, and invalid data behavior

### Interpolation

`get_interpolated_snapshot` clamps outside the trajectory and linearly interpolates numeric fields between neighboring snapshots (engine.rs:186-259). Missing values use a midpoint rule in `interp_opt` (engine.rs:261-267):

- both present: linear interpolation;
- one present: present value until the ratio reaches 0.5, then missing (or vice versa);
- both missing: missing.

This is a simulation convenience, not a clinically safe imputation policy. It can fabricate intermediate physiologic values and can cause a value to disappear abruptly at the midpoint. Boolean oxygen status and consciousness switch at `ratio > 0.5`, while numeric values are continuously interpolated. Staleness is also linearly interpolated and truncated toward zero.

### Boundaries and failure modes

- An empty trajectory panics (`panic!("Empty patient trajectory")`, engine.rs:188-190), which is an availability failure rather than a safe patient-level error.
- Duplicate or non-increasing timestamps are not rejected. A zero-length interval is silently assigned ratio 0; non-monotonic trajectories may select unexpected intervals.
- A missing input can lower data confidence but still score as normal and participate in alert suppression/clearance.
- Out-of-order or stale source data is not detected in these functions.
- The simulation loops from values beyond 1,440 back to zero (engine.rs:69-77), which is appropriate for a demo but would be unsafe if interpreted as continuous clinical time.
- Negative tick deltas are accepted and can move time backward; overflow in `delta * speed_multiplier` is not guarded.

## Recommended validation tests

### Calculation tests

1. Table-test every NEWS2 boundary on both sides: 8/9/11/12/20/21/24/25; 91/92/93/94/95/96; 90/91/100/101/110/111/219/220; 40/41/50/51/90/91/110/111/130/131; 35/35.1/36/36.1/38/38.1/39/39.1.
2. Verify exact total-score and component-score mappings against the approved NEWS2 reference and configuration.
3. Test missing values individually and in combinations; decide whether missing should be unknown, excluded, or scored according to an approved policy.
4. Test lowercase, whitespace, empty, unknown, and invalid consciousness values. Prefer a typed enum contract test.
5. Test NaN, infinity, negative, zero, and implausible values for every numeric field.
6. Verify risk-tier behavior for total scores 0, 1, 4, 5, 6, 7 and for an isolated component score of 3.
7. Verify explainability factors, wording, ordering, and point attribution for every threshold and for combinations of abnormalities.

### Confidence and data-quality tests

1. Test missing-count boundaries at 0, 1, and 2 missing counted vitals.
2. Test staleness at -1, 0, 60, 61, 180, and 181 minutes.
3. Test missing temperature, consciousness, oxygen status, and labs to confirm the intended confidence policy.
4. Test conflicting measurements, invalid units, duplicate observations, and source timestamps older than the current simulation time.
5. Test that low confidence is visibly surfaced and cannot be mistaken for a normal score.

### Interpolation and trajectory tests

1. Test empty, one-point, two-point, duplicate-time, decreasing-time, and irregular trajectories.
2. Test before-first, exact-first, midpoint, exact-second, and after-last timestamps.
3. Test all four `interp_opt` combinations and verify no clinically unsafe fabricated value is presented as observed.
4. Verify the transition behavior for oxygen status and consciousness at ratios just below, equal to, and just above 0.5.
5. Verify staleness interpolation and rounding policy.
6. Test negative and very large playback deltas, multiplication overflow, and loop behavior at exactly 1,440 and above it.

### Alert lifecycle tests

1. Table-test absolute score and delta thresholds at one point below, exactly at, and one point above each threshold.
2. Test critical precedence when both warning and critical predicates are true.
3. Test initial-time trend behavior and whether a 30-minute baseline is clinically meaningful.
4. Test alert creation, repeat summaries, score changes, recovery, acknowledgement, re-alerting, and episode reset.
5. Test snooze durations of negative, zero, one, maximum allowed, and beyond-window values; define validation and audit expectations.
6. Test that snoozed alerts expose their state and that suppression does not hide a required critical escalation.
7. Test multiple patients with similar IDs and ensure alert keys cannot collide.
8. Test sorting when NEWS2 ties but confidence, staleness, and SOFA differ.

### Safety and release gates

- Obtain clinical sign-off on the exact NEWS2 configuration, thresholds, terminology, and alert policy.
- Add golden fixtures with expected component scores, confidence, factors, and alert states.
- Require a visible demonstration/non-diagnostic status in the UI for the current synthetic playback mode.
- Do not connect real MIMIC or clinical feeds until provenance, unit validation, missingness, stale-data policy, and audit requirements are implemented.
- Treat failures in calculation, input validation, trajectory integrity, or alert lifecycle tests as release blockers.

## Overall assessment

The code is suitable for a deterministic educational/demo dashboard and has useful explainability and boundary-clamping foundations. It is not yet safe to treat as a clinical decision-support or monitoring component. The highest-priority risks are missing values scoring as normal, unvalidated categorical/numeric inputs, interpolation of clinical observations, incomplete alert lifecycle semantics, unrestricted snooze behavior, and the absence of trajectory/data-integrity validation.
