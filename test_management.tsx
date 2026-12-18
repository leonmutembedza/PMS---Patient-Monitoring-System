import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { overview, pendingCounts } from './src/management/dashboard';
import { Form, Table } from './src/management/shared';
Object.assign(globalThis, {React});

const now = new Date('2026-01-03T11:00:00Z');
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
assert.match(form,/value="p">Demo/);
assert.match(form,/name="phone"/);
assert.equal((form.match(/required=/g)??[]).length,1);
const table=renderToStaticMarkup(<Table columns={['name','quantity']} rows={[{name:'<test>',quantity:0}]}/>);
assert.match(table,/&lt;test&gt;/);
assert.match(table,/>0</);
console.log('Management dashboard, forms and tables passed');
