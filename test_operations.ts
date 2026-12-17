import assert from 'node:assert/strict';
import { financialReport } from './src/management/Operations';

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
