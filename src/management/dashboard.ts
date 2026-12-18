import type { Row } from './shared';

export function pendingCounts(stats:ReturnType<typeof overview>, now = new Date()):Record<string,number> {
  const today=now.toISOString().slice(0,10);
  return {
    queue:stats.queue.length,
    laboratory:stats.laboratory.length,
    prescriptions:stats.prescriptions.length,
    inventory:stats.inventory.length,
    equipment:stats.equipment.filter(loan=>loan.due<today).length,
    billing:stats.billing.length,
  };
}

export function overview(rows:Row[], now = new Date()) {
  const today = now.toDateString();
  const of = (kind:string) => rows.filter(r => r.kind === kind);
  const patients = of('patient').filter(r => r.status !== 'Archived');
  const appointments = of('appointment').filter(r => new Date(r.start).toDateString() === today && r.status !== 'Cancelled')
    .sort((a,b) => a.start.localeCompare(b.start));
  const queue = of('queue').filter(r => ['Waiting','Called'].includes(r.status));
  const invoices = of('invoice').filter(r => r.total > r.paid);
  return {
    patients, appointments, queue,
    beds: of('bed').filter(r => r.status === 'Available'),
    encounters: of('encounter').filter(r => ['Open','Admitted'].includes(r.status)),
    inventory: of('batch').filter(r => r.quantity <= r.reorderAt || r.expiry <= now.toISOString().slice(0,10)),
    laboratory: of('lab').filter(r => r.status !== 'Verified'),
    prescriptions: of('prescription').filter(r => r.status === 'Ordered'),
    equipment: of('loan').filter(r => !r.returned),
    billing: invoices,
    balance: invoices.reduce((sum,r) => sum + r.total - r.paid,0),
  };
}
