import { Reminders } from './Reminders';
import {type PageProps, type Row, Form, Table} from './shared';

function options(rows:Row[], label:(r:Row)=>string) {
  return Object.fromEntries(rows.map(r => [r.id, label(r)]));
}

export function Operations(props:PageProps) {
  const {page, rows, run} = props;
  if (page==='reminders') return <Reminders {...props}/>;
  const people=Object.fromEntries((props.staff??[]).filter(s=>s.status==='ACTIVE')
    .map(s=>[s.user_id,s.display_name+' · '+s.username]));
  if (page==='tasks') {
    const tasks=rows.filter(r=>r.kind==='task').sort((a,b)=>Number(a.status==='Completed')-Number(b.status==='Completed')||a.due.localeCompare(b.due));
    return <>
      <Form title="Assign a task" fields={{name:'text',staffId:people,due:'date'}} submit="Create task" onSave={d=>run('tasks.create',d)}/>
      <h2>Department tasks</h2>
      <Table rows={tasks} columns={['name','assignee','due','status']} actions={r=>r.status==='Open'?
        <button onClick={()=>run('tasks.complete',{id:r.id})}>Complete</button>:
        <button onClick={()=>run('tasks.reopen',{id:r.id})}>Reopen</button>}/>
    </>;
  }
  if (page === 'courses') {
    const courses=rows.filter(r=>r.kind==='course');
    const enrollments=rows.filter(r=>r.kind==='enrollment');
    return <>
      <p>Department training register · Local demo only. No external enrollment or CPD credits.</p>
      <div className="mg-grid">
        <Form title="Create course" fields={{name:'text',format:['Masterclass','Research review','Case study','Practical']}}
          onSave={data=>run('courses.create',data)}/>
        {courses.length>0 && <Form title="Enroll staff" fields={{courseId:options(courses,r=>r.name),staffId:people}}
          submit="Enroll" onSave={data=>run('courses.enroll',data)}/>}
      </div>
      <h2>Course catalog</h2>
      <Table rows={courses.map(c=>({...c,enrolled:enrollments.filter(e=>e.courseId===c.id).length}))}
        columns={['name','format','enrolled']}/>
      <h2>Course enrollment</h2>
      <Table rows={enrollments} columns={['learner','name','created','status','completed']}
        actions={r=>r.status==='Enrolled' && <button onClick={()=>run('courses.complete',{id:r.id})}>Mark complete</button>}/>
    </>;
  }
  if (page === 'inventory') {
    const batches = rows.filter(r=>r.kind==='batch');
    return <>
      <div className="mg-grid">
        <Form title="Receive a new batch" fields={{name:'text',brand:'text',form:'text',strength:'text',supplier:'text',batch:'text',expiry:'date',quantity:'number',reorderAt:'number'}} onSave={d=>run('inventory.receive',d)} />
        {batches.length > 0 && <Form title="Record stock movement" fields={{batchId:options(batches,b=>b.name+' · '+b.batch),movement:['Receipt','Issue','Return','Damage','Expiry','Increase','Decrease'],quantity:'number',reason:'text'}} onSave={d=>run('inventory.move',d)} />}
      </div>
      <h3>Batch register</h3>
      <Table rows={batches.map(b=>({...b,alerts:stockAlerts(b)}))} columns={['name','brand','form','strength','batch','expiry','quantity','reorderAt','alerts','supplier','received','at','actor']}/>
      <h3>Stock movements</h3>
      <Table rows={rows.filter(r=>r.kind==='movement'||r.kind==='dispense')} columns={['at','batch','movement','change','balance','reason','actor']}/>
    </>;
  }
  const {role}=props;
  const can=(...roles:string[])=>role==='ADMIN'||roles.includes(role);
  const patients=options(rows.filter(r=>r.kind==='patient'),p=>p.name+' · '+p.mrn);
  const visits=options(rows.filter(r=>r.kind==='encounter'&&['Open','Admitted'].includes(r.status)),
    e=>patients[e.patientId]+' · '+e.id.slice(0,8));
  const records=(kind:string)=>rows.filter(r=>r.kind===kind).map((r):Row=>({...r,patient:patients[r.patientId]}));
  if (page==='prescriptions') {
    const batches=options(records('batch').filter(b=>b.quantity>0 && !stockAlerts(b).includes('Expired')),
      b=>[b.name,b.strength,b.form,b.batch].join(' · '));
    return <>
      {can('DOCTOR','CLINICIAN') && (Object.keys(visits).length && Object.keys(batches).length
        ? <Form title="Order medication" fields={{encounterId:visits,batchId:batches,dose:'text',quantity:'number'}} onSave={d=>run('prescriptions.order',d)}/>
        : <p>Orders require an open encounter and unexpired stock.</p>)}
      <h3>Prescriptions</h3>
      <Table rows={records('prescription')} columns={['patient','name','strength','batch','dose','quantity','status','actor','at']} actions={r=>
        r.status==='Ordered'&&can('PHARMACIST') ? action(props,r,'dispense') :
        r.status==='Dispensed'&&can('NURSE','DOCTOR','CLINICIAN') ? action(props,r,'administer') : null}/>
      <h3>Dispensing and administration history</h3>
      <Table rows={[...records('dispense'),...records('administration')]} columns={['patient','kind','name','dose','batch','at','actor']}/>
    </>;
  }
  if (page==='laboratory') {
    const labs=records('lab');
    const editable=labs.filter(l=>['Collected','Verified'].includes(l.status));
    return <>
      {can('DOCTOR','CLINICIAN') && (Object.keys(visits).length
        ? <Form title="Request a laboratory test" fields={{encounterId:visits,name:'text'}} onSave={d=>run('laboratory.request',d)}/>
        : <p>Start an encounter before requesting a test.</p>)}
      <h3>Investigations</h3>
      <Table rows={labs.map(l=>({...l,test:l.id.slice(0,8)}))} columns={['test','name','patient','status','at','collectedAt','actor']}
        actions={r=>can('LAB_TECH')&&(r.status==='Requested'?action(props,r,'collect'):r.status==='Reported'?verifyResult(props,r):null)}/>
      {can('LAB_TECH') && editable.length>0 && <Form title="Report result or amend a verified result"
        fields={{id:options(editable,l=>[l.id.slice(0,8),l.name,l.patient,l.status].join(' · ')),value:'text',units:'text',reference:'text',source:'text','?amendment':'text'}}
        onSave={d=>run('laboratory.result',d)}/>}
      <h3>Collection, results and verification history</h3>
      <Table rows={records('result').map(l=>({...l,test:l.labId.slice(0,8)}))} columns={['test','patient','name','stage','value','units','reference','source','amendment','at','actor']}/>
    </>;
  }
  if (page==='equipment') {
    const assets=records('asset');
    const loans=records('loan');
    const available=assets.filter(r=>r.status==='Available');
    const borrowed=loans.filter(r=>!r.returned);
    const onsite=assets.filter(r=>r.status!=='On loan');
    return <>
      <div className="mg-grid">
        <Form title="Register equipment" fields={{name:'text',serial:'text',condition:'text',maintenance:'date'}} onSave={d=>run('equipment.register',d)}/>
        {available.length>0 && <Form title="Lend device" fields={{assetId:options(available,device),patientId:patients,due:'date'}} onSave={d=>run('equipment.lend',d)}/>}
        {borrowed.length>0 && <Form title="Return device" fields={{id:options(borrowed,l=>l.serial+' · '+l.patient),condition:'text',status:['Available','Maintenance']}} onSave={d=>run('equipment.return',d)}/>}
        {onsite.length>0 && <Form title="Record service and next maintenance" fields={{assetId:options(onsite,device),condition:'text',maintenance:'date'}} onSave={d=>run('equipment.service',d)}/>}
      </div>
      <h3>Asset register</h3>
      <Table rows={assets} columns={['name','serial','condition','maintenance','status']}/>
      <h3>Loan history</h3>
      <Table rows={loans.map(l=>({...l,status:l.returned?'Returned':l.due<new Date().toISOString().slice(0,10)?'Overdue':'On loan'}))}
        columns={['serial','patient','at','due','returned','status','actor']}/>
      <h3>Condition on return and service history</h3>
      <Table rows={records('assetreturn')} columns={['serial','condition','status','at','actor']}/>
    </>;
  }
  if (page==='billing') {
    const services=records('service');
    const invoices=records('invoice');
    const invoiceId=options(invoices,i=>[i.id.slice(0,8),i.patient,i.service,usd(i.total-i.paid)+' due'].join(' · '));
    return <>
      <div className="mg-grid">
        <Form title="Add service" fields={{name:'text',priceUsd:'text'}} onSave={d=>run('billing.service',d)}/>
        {services.length>0 && <Form title="Issue invoice" fields={{patientId:patients,serviceId:options(services,s=>s.name+' · '+usd(s.price)),quantity:'number'}} onSave={d=>run('billing.invoice',d)}/>}
        {invoices.length>0 && <>
          <Form title="Record transaction" fields={{invoiceId,event:['Payment','Refund','Credit','Charge'],amountUsd:'text',reference:'text',reason:'text'}} onSave={d=>run('billing.payment',d)}/>
          <Form title="Track insurance claim" fields={{invoiceId,policy:'text',status:['Submitted','Approved','Denied']}} onSave={d=>run('billing.claim',d)}/>
        </>}
      </div>
      <h3>Service catalogue</h3>
      <Table rows={services.map(s=>({...s,price:usd(s.price)}))} columns={['name','price']}/>
      <h3>Invoices</h3>
      <Table rows={invoices.map(i=>({...i,invoice:i.id.slice(0,8),price:usd(i.price),total:usd(i.total),paid:usd(i.paid),due:usd(i.total-i.paid)}))}
        columns={['invoice','at','patient','service','method','price','quantity','total','paid','due','claim']}/>
      <h3>Ledger and receipts</h3>
      <Table rows={records('payment').map(p=>({...p,invoice:p.invoiceId.slice(0,8),amount:usd(p.amount),adjustment:usd(p.adjustment),balance:usd(p.balance)}))}
        columns={['at','invoice','patient','event','method','amount','adjustment','balance','reference','reason','actor']}
        actions={p=><button type="button" onClick={async()=>{if(await run('billing.receipt',{id:p.id}))download('receipt', {department:props.department,invoice:p.invoiceId,reference:p.reference,method:p.method,event:p.event,amount:p.amount,adjustment:p.adjustment,balance:p.balance,at:p.at});}}>Receipt</button>}/>
      <h3>Claim history</h3>
      <Table rows={records('claim').map(c=>({...c,invoice:c.invoiceId.slice(0,8)}))} columns={['at','invoice','patient','insurer','policy','status','actor']}/>
    </>;
  }
  if (page==='expenses') return <>
    <Form title="Record an expense" fields={{category:['Inventory','Staff','Equipment','Facilities','Other'],description:'text',reference:'text',amountUsd:'text'}} onSave={d=>run('expenses.record',d)}/>
    <Table rows={records('expense').map(expenseRow)} columns={['at','category','description','amount','reference','actor']}/>
  </>;
  if (page==='reports') {
    const report=financialReport(rows);
    return <>
      <h3>{props.department} · all time · USD</h3>
      <Table rows={[report.totals]} columns={Object.keys(report.totals)}/>
      <p>Refunds reduce receipts on the refund date. Charges and credits change invoice balances only. Dates use UTC.</p>
      <button type="button" onClick={async()=>{if(await run('reports.export',{})) download('finance',{department:props.department,...report});}}>Export summary (JSON)</button>
      {Object.entries(report.breakdown).map(([label,entries])=><section key={label}>
        <h3>{label}</h3>
        <Table rows={entries} columns={['group','receipts','expenses','net']}/>
      </section>)}
    </>;
  }
  return null;
}

function stockAlerts(b:Row) {
  const days = Math.ceil((Date.parse(b.expiry)-Date.now())/86400000);
  return [b.quantity===0?'Out of stock':b.quantity<=b.reorderAt?'Low stock':'',
    days<0?'Expired':days<=30?'Expires soon':''].filter(Boolean).join(' · ') || 'In stock';
}

function action({run,page}:PageProps,r:Row,name:string) {
  return <button type="button" onClick={()=>void run(page+'.'+name,{id:r.id})}>{name[0].toUpperCase()+name.slice(1)}</button>;
}

function verifyResult({rows,run}:PageProps,lab:Row) {
  const result=rows.find(r=>r.id===lab.resultId);
  if (!result) return null;
  return <button type="button" onClick={()=>void run('laboratory.verify',{id:lab.id})}>
    Verify {result.value} {result.units}
  </button>;
}

function device(asset:Row) {
  return asset.name+' · '+asset.serial;
}

function usd(cents:number) {
  return (cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
}

function download(name:string,data:Row) {
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify({demo:true,...data},null,2)],{type:'application/json'}));
  link.download='pms-'+name+'.json';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

function expenseRow(expense:Row) {
  return {...expense,amount:usd(expense.amount)};
}

export function financialReport(rows:Row[]) {
  const events=rows.filter(r=>r.kind==='payment'||r.kind==='expense');
  const balance=rows.filter(r=>r.kind==='invoice').reduce((n,i)=>n+i.total-i.paid,0);
  function groupBy(key:(r:Row)=>string) {
    const buckets=new Map<string,{receipts:number;expenses:number}>();
    for(const row of events) {
      const group=key(row);
      const bucket=buckets.get(group)??{receipts:0,expenses:0};
      if(row.kind==='payment') bucket.receipts+=row.amount;
      else bucket.expenses+=row.amount;
      buckets.set(group,bucket);
    }
    return [...buckets.entries()].sort(([a],[b])=>b.localeCompare(a)).map(([group,v])=>({
      group,receipts:usd(v.receipts),expenses:usd(v.expenses),net:usd(v.receipts-v.expenses)
    }));
  }
  return {
    totals:{...(groupBy(()=>'All activity')[0] ?? {group:'All activity',receipts:usd(0),expenses:usd(0),net:usd(0)}),outstanding:usd(balance)},
    breakdown:{
      'Daily activity':groupBy(r=>r.at.slice(0,10)),
      'Monthly activity':groupBy(r=>r.at.slice(0,7)),
      'Services and expense categories':groupBy(r=>r.kind==='expense'?'Expense · '+r.category:'Service · '+r.service)
    }
  };
}
