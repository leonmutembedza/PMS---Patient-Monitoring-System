import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { reminderDefaults, reminderTimes, reminderPreview } from './src/management/Reminders';
import { financialReport, Operations } from './src/management/Operations';

Object.assign(globalThis, {React});
function screen(page: string, role = 'ADMIN') {
  return renderToStaticMarkup(React.createElement(Operations, {
    page, role, department: 'Demo', monitorPatients: {}, run: async () => false,
    rows: [
      { kind:'task', id:'t', name:'Demo task', status:'Open', due:'2026-01-03' },
      { kind:'task', id:'done', name:'Demo done', status:'Completed', due:'2026-01-01' },
      { kind: 'course', id:'c1',name:'Synthetic training',format:'Practical' },
      { kind: 'enrollment', id:'e1',courseId:'c1',learner:'Demo',status:'Enrolled' },
      { kind: 'patient', id: 'p', name: 'Demo', mrn: 'A01' },
      { kind: 'encounter', id: 'e', patientId: 'p', status: 'Open' },
      { kind: 'prescription', id: 'rx', patientId: 'p', status: 'Ordered' },
      { kind: 'batch', id: 'b', quantity: 1, expiry: '2000-01-01' },
      { kind: 'batch', id: 'c', quantity: 2, expiry: '9999-12-31' },
      { kind: 'lab', id: 'lab', patientId: 'p', status: 'Requested' },
      { kind: 'loan', id: 'loan', due: '2000-01-01', patientId: 'p' },
      { kind: 'invoice', id: 'inv', patientId: 'p', total: 1020, paid: 500, price: 1020 },
    ],
  }));
}
assert.deepEqual(reminderTimes(reminderDefaults),[1440,120]);
assert.deepEqual(reminderTimes({...reminderDefaults,custom:true,minutes:120,week:true}),[10080,1440,120]);
assert.deepEqual(reminderTimes({...reminderDefaults,cutoff:'24 hours'}),[1440]);
assert.deepEqual(reminderTimes({...reminderDefaults,hours:false,day:false}),[]);
assert.equal(reminderPreview('Visit {patient_name} {other} {time}'), 'Visit Demo patient {other} 10:00');
for(const title of ['Reminder Schedule','SMS template','Email template','Save Settings','Communication Channels','Reminder Preferences'])
  assert.ok(screen('reminders').includes(title),title);
for(const title of ['Assign a task','Create task','Complete','Reopen'])
  assert.ok(screen('tasks').includes(title),title);
for(const title of ['Create course','Enroll staff','Synthetic training','Mark complete'])
  assert.ok(screen('courses').includes(title),title);
assert.match(screen('inventory'), /Expired/);
assert.match(screen('prescriptions', 'DOCTOR'), /Order medication/);
assert.doesNotMatch(screen('prescriptions', 'DOCTOR'), /value="b"|>Dispense</);
assert.match(screen('prescriptions', 'PHARMACIST'), />Dispense</);
assert.match(screen('laboratory', 'LAB_TECH'), />Collect</);
assert.doesNotMatch(screen('laboratory', 'DOCTOR'), />Collect</);
assert.match(screen('equipment'), /Overdue/);
assert.match(screen('billing'), /\$5\.20/);
assert.match(screen('expenses'), /Record an expense/);
assert.match(screen('reports'), /Export summary/);

const report = financialReport([
  { kind: 'invoice', total: 1020, paid: 500 },
  { kind: 'payment', service: 'Visit', at: '2026-01-31T23:59:00Z', amount: 510 },
  { kind: 'payment', service: 'Visit', at: '2026-02-01T00:00:00Z', amount: -10 },
  { kind: 'payment', service: 'Visit', at: '2026-02-01T00:00:00Z', amount: 0, adjustment: -100 },
  { kind: 'expense', category: 'Inventory', at: '2026-01-31T21:00:00Z', amount: 104 },
  { kind: 'batch', name: 'Excluded data' },
]);

assert.deepEqual(report.totals, {
  group: 'All activity', receipts: '$5.00', expenses: '$1.04', net: '$3.96', outstanding: '$5.20',
});
assert.equal(report.breakdown['Monthly activity'][0].receipts, '-$0.10');
assert.equal(report.breakdown['Daily activity'][1].net, '$4.06');
assert.equal(report.breakdown['Services and expense categories'].length, 2);
assert(!JSON.stringify(report).includes('Excluded data'));
assert.equal(financialReport([]).totals.receipts, '$0.00');
console.log('Financial summary and refund tests passed.');
