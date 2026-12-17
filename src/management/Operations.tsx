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
  return null;
}

function stockAlerts(b:Row) {
  const days = Math.ceil((Date.parse(b.expiry)-Date.now())/86400000);
  return [b.quantity===0?'Out of stock':b.quantity<=b.reorderAt?'Low stock':'',
    days<0?'Expired':days<=30?'Expires soon':''].filter(Boolean).join(' · ') || 'In stock';
}
