import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Care, soapNote, calendarDays } from './src/management/Care';
import { PaymentFields, paymentLabel } from './src/management/AppointmentPayment';
import { availableSlots } from './src/management/Schedule';
Object.assign(globalThis, {React});

const methods=renderToStaticMarkup(<PaymentFields booking/>);
for(const value of ['PesePay','Cash','Medical insurance','Later']) assert.ok(methods.includes('value="'+value+'"'));
assert.match(methods,/checked="" value="Later"|value="Later"[^>]*checked/);
assert.equal(paymentLabel({total:1200,paid:0,claim:'Approved'}),'Claim approved · USD 12.00');
assert.equal(paymentLabel({method:'Cash',total:1200,paid:1200}),'Paid · Cash');
assert.equal(paymentLabel({method:'PesePay',total:1200,paid:0,checkoutStatus:'Pending'}),'PesePay · Pending · USD 12.00');
const now = new Date().toISOString();
const rows = [
  {kind:'patient', id:'p', name:'Demo <A>', mrn:'DEMO-1', status:'Active', monitorId:'m'},
  {kind:'appointment', id:'a', patientId:'p', start:now, provider:'Demo', status:'Scheduled'},
  {kind:'queue', id:'q', patientId:'p', arrived:now, number:10, status:'Waiting'},
  {kind:'bed', id:'b', name:'Bed 1', ward:'Demo', status:'Occupied', patientId:'p'},
  {kind:'encounter', id:'e', patientId:'p', created:now, status:'Admitted', bedId:'b'},
];
function screen(page:string, role='DOCTOR', linked=true,focus='') {
  return renderToStaticMarkup(<Care focus={focus} page={page} role={role} rows={rows} recordId="e" patientId="p"
    department="demo" run={async()=>true} monitorPatients={linked ? {m:'Synthetic'} : {}} openMonitor={()=>{}} />);
}
assert.match(screen('patients'),/Demo &lt;A&gt;/);
assert.match(screen('patients'),/Open monitoring/);
assert.match(screen('patients','DOCTOR',false),/No monitoring data available/);
assert.doesNotMatch(screen('patients','RECEPTIONIST'),/Medications|Open monitoring|Archive patient|Billing/);
assert.match(screen('patients','ADMIN'),/Billing/);
assert.match(screen('patients','DOCTOR',true,'Admitted'),/Active admissions[\s\S]*Demo &lt;A&gt;/);
assert.doesNotMatch(screen('patients','DOCTOR',true,'Open'),/Demo &lt;A&gt;/);
assert.doesNotMatch(screen('patients','RECEPTIONIST',true,'Admitted'),/Active admissions/);
assert.match(screen('appointments'),/Check in/);
assert.doesNotMatch(screen('appointments','DOCTOR'),/>Payment</);
assert.match(screen('appointments','RECEPTIONIST'),/>Payment</);
assert.match(screen('appointments'),/class="mg-visit"[^>]*Demo &lt;A&gt;/);
assert.doesNotMatch(screen('appointments'),/<select/);
const week=calendarDays('2025-08-31',[],true);
assert.equal(week.length,7);
assert.equal(week[6].key,'2025-09-06');
const day='2026-02-02';
const slot=(time:string)=>new Date(day+'T'+time).toISOString();
const shifts=[
  {kind:'availability',provider:'Demo',start:slot('09:00'),end:slot('11:00')},
  {kind:'appointment',id:'a',patientId:'other',provider:'DEMO',start:slot('09:00'),status:'Confirmed'},
  {kind:'appointment',id:'b',patientId:'p',provider:'Second',start:slot('09:30'),status:'Scheduled'},
  {kind:'appointment',id:'c',patientId:'p',provider:'Demo',start:slot('10:00'),status:'Cancelled'},
  {kind:'appointment',id:'d',patientId:'p',provider:'Demo',start:slot('10:30'),status:'No show'},
];
assert.deepEqual(availableSlots(shifts,day,'Demo','p'),[slot('10:00'),slot('10:30')]);
assert.deepEqual(availableSlots(shifts,day,'Demo','p','b'),[slot('09:30'),slot('10:00'),slot('10:30')]);
assert.deepEqual(availableSlots(shifts,day,'Unknown','p'),[]);
assert.deepEqual(availableSlots(shifts,'2026-02-01','Demo','p'),[]);
const overnight=[{...shifts[0],start:new Date('2026-02-01T22:00').toISOString(),end:slot('01:00')}];
assert.deepEqual(availableSlots(overnight,day,'Demo','p'),[slot('00:00'),slot('00:30')]);
assert.match(screen('appointments'),/Awaiting confirmation/);
assert.match(screen('appointments','DOCTOR',true,'Book a visit'),/Add provider hours/);
const busy=renderToStaticMarkup(<Care page="appointments" role="DOCTOR"
  rows={[rows[0],...Array.from({length:5},(_,i)=>({...rows[1],id:'v'+i,provider:'Demo '+i}))]}
  department="demo" run={async()=>true} monitorPatients={{}}/>);
assert.match(busy,/\+2 more/);
assert.equal((busy.match(/class="mg-visit"/g)??[]).length,3);
const calendar=calendarDays('2024-02-29',['Scheduled','Completed','Cancelled','No show'].map(status=>({status,start:'2024-02-29T23:30'})));
assert.equal(calendar.length,42);
assert.equal(calendar[0].key,'2024-01-29');
assert.equal(calendar.filter(d=>d.current).length,29);
assert.equal(calendar.find(d=>d.key==='2024-02-29')?.count,2);
assert.equal(calendarDays('2027-01-01',[])[0].key,'2026-12-28');
assert.match(screen('queue'),/Call next/);
assert.doesNotMatch(screen('queue','RECEPTIONIST'),/Prioritize/);
assert.match(screen('encounters'),/Review visit/);
assert.match(screen('encounters'),/SOAP note template/);
assert.deepEqual(soapNote({subjective:' a ',objective:'b',assessment:'c',plan:'d'}),
  {category:'SOAP',text:'Subjective: a\nObjective: b\nAssessment: c\nPlan: d'});
assert.match(screen('beds'),/Discharge summary/);
assert.doesNotMatch(screen('beds','COORDINATOR'),/Discharge|Open monitoring/);
console.log('Care screen rendering and role controls passed');
