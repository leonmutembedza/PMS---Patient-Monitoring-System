import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cycleAppearance, readAppearance, shouldCycleAppearance } from './src/services/appearance';
import { getHighRiskPatients, getPatientDepartment } from './src/services/highRiskPatients';
import { buildPatientInsightInput } from './src/services/patientInsights';
import { MarkdownMessage } from './src/components/MarkdownMessage';
import { hasWorkspace, WorkspaceSelector } from './src/components/WorkspaceSelector';
import type { PatientAlert, PatientCohortRecord, PatientSummary } from './src/types';

let passed = 0;

function test(name: string, run: () => void) {
  run();
  passed++;
  console.log(`  [PASS] ${name}`);
}

function patient(id: string, score: number, active_alerts: PatientAlert[] = [], department?: string): PatientSummary {
  return {
    id,
    name: `Patient ${id}`,
    bed: `B-${id}`,
    age: 64,
    gender: 'F',
    department,
    admission_diagnosis: 'synthetic diagnosis text',
    active_alerts,
    previous_score: score - 1,
    trend_direction: 'DETERIORATING',
    current_snapshot: {
      time_offset_min: 30,
      vitals: {
        heart_rate: 82, resp_rate: 16, systolic_bp: 120, diastolic_bp: 78,
        mean_arterial_pressure: 92, spo2: 97, temp_c: 37, on_supplemental_o2: false,
        consciousness: 'ALERT',
      },
      labs: { lactate: 1.2, wbc: 7, creatinine: 0.9, platelets: 220, bilirubin: 0.8, ph: 7.4 },
      news2: {
        total: score, hr_score: 0, rr_score: 0, sbp_score: 0,
        spo2_score: 0, temp_score: 0, o2_score: 0,
        consciousness_score: 0, risk_tier: score >= 7 ? 'HIGH' : 'LOW',
      },
      sofa_est: 1,
      confidence: 'HIGH',
      staleness_minutes: 5,
      contributing_factors: [],
    },
  } as PatientSummary;
}

function alert(id: string, severity: PatientAlert['severity'], acknowledged = false): PatientAlert {
  return {
    id,
    patient_id: 'private-patient-id',
    bed_number: 'private-bed',
    patient_name: 'Private Patient Name',
    severity,
    acknowledged,
    title: `${severity} alert`,
    explanation: 'Synthetic alert explanation',
    timestamp_min: 30,
    snoozed_until_min: null,
  };
}

console.log('=== RUNNING UI LOGIC TEST SUITE ===');

test('appearance preference accepts dark and Liquid Glass and falls back to light', () => {
  assert.equal(readAppearance('dark'), 'dark');
  assert.equal(readAppearance('glass'), 'glass');
  assert.equal(readAppearance('light'), 'light');
  assert.equal(readAppearance(null), 'light');
  assert.equal(readAppearance('unknown'), 'light');
});

test('appearance control and T shortcut cycle light, dark, Liquid Glass, light', () => {
  assert.equal(cycleAppearance('light'), 'dark');
  assert.equal(cycleAppearance('dark'), 'glass');
  assert.equal(cycleAppearance('glass'), 'light');
  assert.equal(shouldCycleAppearance({ key: 't' }), true);
  assert.equal(shouldCycleAppearance({ key: 'T' }), true);
});

test('T shortcut ignores modified, repeated, composing, prevented, and editable-target events', () => {
  for (const blocked of [
    { key: 't', repeat: true },
    { key: 't', composing: true },
    { key: 't', defaultPrevented: true },
    { key: 't', altKey: true },
    { key: 't', ctrlKey: true },
    { key: 't', metaKey: true },
    { key: 't', shiftKey: true },
    { key: 't', editableTarget: true },
    { key: 'x' },
  ]) assert.equal(shouldCycleAppearance(blocked), false);
});

test('high risk list includes NEWS2 seven or above and unacknowledged critical alerts once each', () => {
  const scoreHigh = patient('score-high', 7, [alert('warning', 'WARNING')], 'WARD');
  const alertHigh = patient('alert-high', 2, [alert('critical', 'CRITICAL')], 'ED');
  const excludedWarning = patient('warning-only', 6, [alert('warning-only-alert', 'WARNING')]);
  const excludedAcknowledged = patient('acknowledged', 1, [alert('ack', 'CRITICAL', true)]);
  const results = getHighRiskPatients([scoreHigh, alertHigh, excludedWarning, excludedAcknowledged]);

  assert.deepEqual(results.map(item => item.patient.id), ['score-high', 'alert-high']);
  assert.equal(results[0].alert?.id, 'warning');
  assert.equal(results[1].alert?.id, 'critical');
});

test('acknowledged critical NEWS2 alerts leave the high risk notification list', () => {
  const acknowledgedCritical = patient('acknowledged-critical', 8, [alert('critical-ack', 'CRITICAL', true)]);
  assert.deepEqual(getHighRiskPatients([acknowledgedCritical]), []);
});

test('patient selection resolves department and defaults missing department to ICU', () => {
  assert.equal(getPatientDepartment(patient('ward', 8, [], 'WARD')), 'WARD');
  assert.equal(getPatientDepartment(patient('default', 8)), 'ICU');
});

test('AI insight payload includes clinical context but excludes patient identifiers', () => {
  const source = patient('private-id', 7, [alert('private-alert-id', 'CRITICAL')], 'ICU');
  const cohort = {
    id: source.id,
    bed: source.bed,
    name: source.name,
    age: source.age,
    gender: source.gender,
    department: source.department,
    admission_diagnosis: source.admission_diagnosis,
    baseline_trajectory: [source.current_snapshot],
    medications: [{ time_offset_min: 0, name: 'Norepinephrine', dose: '0.05 mcg/kg/min', route: 'IV', category: 'VASOPRESSOR' }],
  } satisfies PatientCohortRecord;
  const payload = buildPatientInsightInput(source, cohort, 'Summarize the patient data', []);
  const serialized = JSON.stringify(payload);

  assert.deepEqual(Object.keys(payload).sort(), ['clinicalContext', 'history', 'question']);
  assert.equal(payload.clinicalContext.currentSnapshot.vitals.heart_rate, 82);
  assert.equal(payload.clinicalContext.currentSnapshot.news2.total, 7);
  assert.equal(payload.clinicalContext.trendDirection, 'DETERIORATING');
  assert.equal(payload.clinicalContext.admissionDiagnosis, source.admission_diagnosis);
  assert.equal(payload.clinicalContext.activeAlerts[0].severity, 'CRITICAL');
  assert.equal(payload.clinicalContext.activeAlerts[0].explanation, 'Synthetic alert explanation');
  assert.equal(payload.clinicalContext.trajectory.length, 1);
  assert.equal(payload.clinicalContext.medications[0].name, 'Norepinephrine');
  assert.equal(serialized.includes(source.name), false);
  assert.equal(serialized.includes(source.id), false);
  assert.equal(serialized.includes(source.bed), false);
  assert.equal(serialized.includes(String(source.age)), false);
  assert.equal(serialized.includes(source.active_alerts[0].id), false);
  assert.equal(serialized.includes(cohort.medications[0].name), true);
  assert.equal(serialized.includes('private-patient-id'), false);
  assert.equal(serialized.includes('private-bed'), false);
  assert.equal(serialized.includes('Private Patient Name'), false);
  assert.equal(serialized.includes(String(source.age)), false);
});

test('AI chat renders Markdown headings, emphasis, lists, rules, and tables as formatted content', () => {
  const markup = renderToStaticMarkup(createElement(MarkdownMessage, { content: '## **Current data**\n\n---\n\n- Heart rate: **82**\n\n| Measure | Value |\n| --- | --- |\n| NEWS2 | 7 |' }));

  assert.match(markup, /<h4[^>]*><strong[^>]*>Current data<\/strong><\/h4>/);
  assert.match(markup, /<hr/);
  assert.match(markup, /<ul/);
  assert.match(markup, /<table/);
  assert.doesNotMatch(markup, /##|\*\*/);
});

test('workspace selection shows both tiles and restricts monitoring and staff for reception', () => {
  const session: import('./src/types').UserSession = {
    session_id: 'demo', expires_at: 1, user_id: 'user', username: 'test', display_name: 'Reception',
    roles: ['RECEPTIONIST'], departments: ['ED'], permissions: ['management:read'],
  };
  const markup = renderToStaticMarkup(createElement(WorkspaceSelector, {
    session, appearance: 'Theme', onChoose() {}, onLogout() {}, onAdmin() {},
  }));
  assert.match(markup, /Patient Monitoring System/);
  assert.match(markup, /Patient Management System/);
  assert.match(markup, /Open management/);
  assert.doesNotMatch(markup, /Open monitoring| Settings/);
  assert.match(markup, /disabled=""/);
  assert.match(markup, /Theme/);
  assert.equal(hasWorkspace(session, 'monitoring'), false);
  assert.equal(hasWorkspace({ ...session, departments: [] }, 'management'), false);
  assert.equal(hasWorkspace({ ...session, permissions: ['monitoring:read'] }, 'monitoring'), true);
});

console.log(`\n=== RESULTS: ${passed} TESTS PASSED ===\n`);
