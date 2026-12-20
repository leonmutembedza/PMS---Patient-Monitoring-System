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

export const searchTypes = {
  patients: 'Patients', encounters: 'Medical records', appointments: 'Appointments',
  prescriptions: 'Prescriptions', courses: 'Courses',
};

export function searchRecords(rows:Row[], pages:string[], query:string, scope='') {
  const term=query.trim().toLowerCase();
  const matches:{page:string;id:string;title:string;detail:string}[]=[];
  if(!term) return matches;
  const patients=new Map(rows.filter(r=>r.kind==='patient').map(r=>[r.id,r]));
  const visits=new Set(rows.filter(r=>r.kind==='encounter').map(r=>r.id));
  for(const r of rows){
    const patient=patients.get(r.patientId);
    const add=(page:keyof typeof searchTypes,title:string,detail:string,id=r.id)=>{
      if(!id || !pages.includes(page) || (scope && scope!==page)) return;
      if([title,detail,id,patient?.mrn].join(' ').toLowerCase().includes(term))
        matches.push({page,id,title,detail:searchTypes[page]+' · '+detail});
    };
    switch(r.kind){
      case 'patient':
        add('patients',r.name,[r.mrn,r.status,r.phone,r.email].filter(Boolean).join(' · '));
        break;
      case 'appointment':
        add('appointments',patient?.name??r.provider,r.provider+' · '+new Date(r.start).toLocaleString());
        break;
      case 'encounter': add('encounters',patient?.name??r.id,r.reason+' · '+r.status); break;
      case 'document':
      case 'note':
        if(visits.has(r.encounterId)) add('encounters',patient?.name??r.encounterId,
          [r.category,r.name,r.status].filter(Boolean).join(' · '),r.encounterId);
        break;
      case 'prescription': add('prescriptions',r.name,[patient?.name,r.status].join(' · ')); break;
      case 'course': add('courses',r.name,r.format); break;
    }
  }
  return matches;
}
