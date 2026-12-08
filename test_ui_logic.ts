import assert from 'node:assert/strict';
import { cycleAppearance, readAppearance, shouldCycleAppearance } from './src/services/appearance';
import { getHighRiskPatients, getPatientDepartment } from './src/services/highRiskPatients';
import type { PatientAlert, PatientSummary } from './src/types';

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
    department,
    active_alerts,
    current_snapshot: { news2: { total: score } },
  } as PatientSummary;
}

function alert(id: string, severity: PatientAlert['severity'], acknowledged = false): PatientAlert {
  return { id, severity, acknowledged, title: `Alert ${id}` } as PatientAlert;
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

test('patient selection resolves department and defaults missing department to ICU', () => {
  assert.equal(getPatientDepartment(patient('ward', 8, [], 'WARD')), 'WARD');
  assert.equal(getPatientDepartment(patient('default', 8)), 'ICU');
});

console.log(`\n=== RESULTS: ${passed} / 5 TESTS PASSED ===\n`);
