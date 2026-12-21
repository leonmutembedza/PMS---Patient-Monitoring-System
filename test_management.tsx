import { ink, readPreferences } from './src/management/Settings';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { overview, pendingCounts, searchRecords } from './src/management/dashboard';
import { roleOverview } from './src/management/roleOverview';
import { Dashboard } from './src/management/RoleDashboard';
import { Form, Table } from './src/management/shared';
Object.assign(globalThis, {React});

const now = new Date('2026-01-03T11:00:00Z');
const roles:Record<string,string[]> = {
  ADMIN:['courses','staff','patients','appointments','beds','billing','inventory','history','reports'],
  DOCTOR:['patients','appointments','encounters','laboratory'],
  CLINICIAN:['patients','appointments','encounters','laboratory'],
  NURSE:['patients','prescriptions','beds','encounters'],
  RECEPTIONIST:['patients','appointments','queue'],
  COORDINATOR:['beds','queue'],
  ACCOUNTANT:['billing','expenses','reports'],
  LAB_TECH:['laboratory'],
  PHARMACIST:['prescriptions','inventory'],
};
const fixtures=[
  {kind:'patient',id:'p',assignedStaff:['me']},{kind:'patient',id:'other',assignedStaff:['another']},
  {kind:'lab',patientId:'other',status:'Requested'},
  {kind:'prescription',patientId:'p',status:'Dispensed'},
  {kind:'prescription',patientId:'other',status:'Dispensed'},
  {kind:'bed',status:'Occupied'},{kind:'bed',status:'Cleaning'},
  {kind:'payment',at:'2026-01-03T00:00:00Z',amount:2500},
  {kind:'payment',at:'2026-01-03T00:05:00Z',amount:-500},
  {kind:'payment',at:'2025-12-31T23:59:59Z',amount:100},
  {kind:'expense',at:'2026-01-01T10:00:00Z',amount:300},
  {kind:'batch',expiry:'2026-02-02'},{kind:'batch',expiry:'2026-02-03'},
];
const summary=(role:string)=>roleOverview(fixtures,role,'me',roles[role],now);
for(const role of Object.keys(roles)){
  const {cards,panels,actions}=summary(role);
  assert.equal(cards.length,4,role);
  assert.equal(panels.length,2,role);
  assert.ok(actions.length>=2);
  for(const entry of [...cards,...panels,...actions]) assert.ok(roles[role].includes(entry.page));
  assert.equal(roleOverview([],role,'me',[],now).cards.length,0);
  const html=renderToStaticMarkup(<Dashboard rows={[...fixtures,{kind:'payment',at:new Date().toISOString(),amount:200}]} role={role} userId="me" displayName="Taylor"
    department="Emergency" pages={roles[role]} navigate={()=>{}}/>);
  assert.equal((html.match(/class="mg-stat"/g)??[]).length,4);
  assert.equal((html.match(/mg-worklist/g)??[]).length,2);
  assert.match(html,/Taylor/);
  assert.match(html,/Emergency/);
  if(['ADMIN','COORDINATOR'].includes(role)) assert.match(html,/occupied beds/);
  if(role==='ACCOUNTANT') assert.match(html,/absolute receipts/);
  if(!['ADMIN','ACCOUNTANT'].includes(role)) assert.doesNotMatch(html,/Revenue|invoice|cash flow|\$/);
}
assert.equal(summary('DOCTOR').cards[0].value,'1');
assert.equal(summary('DOCTOR').cards[2].value,'0');
assert.equal(summary('NURSE').cards[1].value,'1');
assert.equal(summary('COORDINATOR').cards[0].value,'50%');
assert.equal(summary('ACCOUNTANT').cards[0].value,'$20.00');
assert.equal(summary('ACCOUNTANT').cards[3].value,'$17.00');
assert.equal(summary('PHARMACIST').cards[2].value,'1');
const admin=summary('ADMIN');
assert.equal(admin.cards[0].value,'2');
assert.equal(admin.cards[3].value,'$20.00');
assert.equal(admin.cards[3].trend?.[6],2000);
assert.equal(admin.cards[3].trend?.[3],100);
const records=[
  {kind:'patient',id:'p',name:'Demo',mrn:'P-01',created:now.toISOString()},
  {kind:'course',id:'c',name:'Demo course',format:'Practical'},
  {kind:'enrollment',id:'e',name:'Demo course',learner:'Demo',status:'Completed',created:now.toISOString()},
  {kind:'appointment',id:'a',patientId:'p',provider:'Demo',status:'Completed',start:now.toISOString()},
  {kind:'encounter',id:'v',patientId:'p',reason:'Visit',status:'Open'},
  {kind:'note',patientId:'p',encounterId:'v',category:'SOAP',text:'Sensitive'},
  {kind:'prescription',id:'rx',patientId:'p',name:'Sample',status:'Ordered'},
];
const all=[...roles.ADMIN,'encounters','prescriptions'];
const find=(query:string,scope='')=>searchRecords(records,all,query,scope).map(m=>m.id);
assert.deepEqual(find(' SOAP '),['v']);
assert.deepEqual(find('sensitive'),[]);
assert.deepEqual(find('p-01','appointments'),['a']);
assert.deepEqual(find('sample'),['rx']);
assert.deepEqual(find('demo','courses'),['c']);
assert.deepEqual(searchRecords(records,roles.RECEPTIONIST,'SOAP'),[]);
assert.deepEqual(searchRecords(records,roles.DOCTOR,'course'),[]);
const metrics=roleOverview(records,'ADMIN','me',all,now).cards;
assert.equal(metrics[1].caption,'1 completed, 0 remaining');
assert.equal(metrics[2].caption,'1 completed');
assert.deepEqual(metrics.map(c=>c.trend?.[6]),[1,1,1,0]);
const dashboard=renderToStaticMarkup(<Dashboard rows={records} pages={all} role="ADMIN" userId="me"
  displayName="Demo" department="Test" navigate={()=>{}} canManage activity={[
    {actor:'me',action:'load',version:1},{actor:'me',action:'courses.enroll',time:now.toISOString(),version:1}
  ]}/>);
for(const text of ['Recent Activity','Quick Actions','View Users','courses · enroll','Manage accounts','Course Enrollment'])
  assert.ok(dashboard.includes(text),text);
assert.equal((dashboard.match(/mg-trend/g)??[]).length,4);
const rows = [
  {kind:'patient',status:'Archived'}, {kind:'patient',status:'Active'},
  {kind:'appointment',start:now.toISOString(),status:'Confirmed'},
  {kind:'appointment',start:now.toISOString(),status:'Cancelled'},
  {kind:'appointment',start:'2025-01-01',status:'Confirmed'},
  {kind:'queue',status:'Completed'}, {kind:'queue',status:'Called'},
  {kind:'bed',status:'Cleaning'}, {kind:'bed',status:'Available'},
  {kind:'batch',quantity:1,reorderAt:1,expiry:'2030-01-01'},
  {kind:'batch',quantity:5,reorderAt:1,expiry:'2025-01-01'},
  {kind:'invoice',total:999,paid:500}, {kind:'invoice',total:300,paid:300},
];
const stats=overview(rows,now);
for (const list of [stats.patients,stats.appointments,stats.queue,stats.beds,stats.billing]) assert.equal(list.length,1);
assert.equal(stats.balance,499);
assert.equal(stats.inventory.length,2);
const counts=pendingCounts(overview([...rows,
  {kind:'loan',due:'2026-01-01'}, {kind:'loan',due:'2026-01-04'}, {kind:'loan',due:'2026-01-01',returned:'done'},
  {kind:'lab',status:'Verified'}, {kind:'lab',status:'Requested'},
  {kind:'prescription',status:'Ordered'}, {kind:'prescription',status:'Administered'}
],now),now);
assert.deepEqual(counts,{queue:1,inventory:2,billing:1,equipment:1,laboratory:1,prescriptions:1});
assert.equal(overview([]).balance,0);

const form=renderToStaticMarkup(<Form title="Visit" fields={{patientId:{p:'Demo'},'?phone':'tel'}} onSave={async()=>true}/>);
assert.match(form,/value="p"[^>]*>Demo/);
assert.match(form,/aria-label="Search Patient"/);
assert.doesNotMatch(form,/<select/);
assert.match(form,/name="phone"/);
assert.match(form,/type="submit"[^>]*disabled|disabled="" type="submit"/);
assert.doesNotMatch(form,/name="phone"[^>]*required/);
const choices=renderToStaticMarkup(<Form title="Status" fields={{status:['Open','Closed']}} onSave={async()=>true}/>);
assert.equal((choices.match(/type="radio"/g)??[]).length,2);
assert.match(choices,/required/);
const table=renderToStaticMarkup(<Table columns={['name','quantity']} rows={[{name:'<test>',quantity:0}]}/>);
assert.match(table,/&lt;test&gt;/);
assert.match(table,/>0</);
console.log('Management dashboard, forms and tables passed');
assert.equal(ink('#ffffff'),'#000000');
assert.equal(ink('#000000'),'#ffffff');
assert.deepEqual(readPreferences('{'),readPreferences(null));
const custom=readPreferences(JSON.stringify({sidebar:'#eeeeee',accent:'url(example)',start:'Week',motion:false}));
assert.equal(custom.sidebar,'#eeeeee');
assert.equal(custom.accent,readPreferences(null).accent);
assert.equal(custom.start,'Week');
assert.equal(custom.motion,false);
