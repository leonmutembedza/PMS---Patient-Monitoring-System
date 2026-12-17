import {type PageProps, type Row, Form, Table} from './shared';

function options(rows:Row[], label:(r:Row)=>string) {
  return Object.fromEntries(rows.map(r => [r.id, label(r)]));
}

export function Operations(props:PageProps) {
  const {page, rows, run} = props;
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
