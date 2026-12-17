import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Care } from './src/management/Care';
Object.assign(globalThis, {React});

const now = new Date().toISOString();
const rows = [
  {kind:'patient', id:'p', name:'Demo <A>', mrn:'DEMO-1', status:'Active', monitorId:'m'},
  {kind:'appointment', id:'a', patientId:'p', start:now, provider:'Demo', status:'Scheduled'},
  {kind:'queue', id:'q', patientId:'p', arrived:now, number:10, status:'Waiting'},
  {kind:'bed', id:'b', name:'Bed 1', ward:'Demo', status:'Occupied', patientId:'p'},
  {kind:'encounter', id:'e', patientId:'p', created:now, status:'Admitted', bedId:'b'},
];
function screen(page:string, role='DOCTOR', linked=true) {
  return renderToStaticMarkup(<Care page={page} role={role} rows={rows} patientId="p"
    department="demo" run={async()=>true} monitorPatients={linked ? {m:'Synthetic'} : {}} openMonitor={()=>{}} />);
}
assert.match(screen('patients'),/Demo &lt;A&gt;/);
assert.match(screen('patients'),/Open monitoring/);
assert.match(screen('patients','DOCTOR',false),/No monitoring data available/);
assert.doesNotMatch(screen('patients','RECEPTIONIST'),/Medications|Open monitoring|Archive patient|Billing/);
assert.match(screen('patients','ADMIN'),/Billing/);
assert.match(screen('appointments'),/Check in/);
assert.match(screen('queue'),/Call next/);
assert.doesNotMatch(screen('queue','RECEPTIONIST'),/Prioritize/);
assert.match(screen('encounters'),/Review visit/);
assert.match(screen('beds'),/Discharge summary/);
assert.doesNotMatch(screen('beds','COORDINATOR'),/Discharge|Open monitoring/);
console.log('Care screen rendering and role controls passed');
