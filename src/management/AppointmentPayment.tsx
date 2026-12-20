import { useState } from 'react';
import { Banknote, CreditCard, ExternalLink, ShieldCheck, X, Clock } from 'lucide-react';
import type { Row, PageProps } from './shared';

export const canCollect=(role:string)=>role==='ADMIN'||role==='RECEPTIONIST';
const money=(cents:number)=>'USD '+(cents/100).toFixed(2);
const methods=[
  ['PesePay','Hosted checkout',CreditCard],
  ['Cash','Payment received',Banknote],
  ['Medical insurance','Record a claim',ShieldCheck],
  ['Later','Pay after booking',Clock],
] as const;

export function paymentLabel(invoice?:Row) {
  if(!invoice)return 'Unbilled';
  if(invoice.total===invoice.paid)return invoice.total? 'Paid · '+(invoice.method||'Manual'):'Credited';
  const due=money(invoice.total-invoice.paid);
  if(['Approved','Submitted'].includes(invoice.claim))return 'Claim '+invoice.claim.toLowerCase()+' · '+due;
  if(invoice.method==='PesePay')return 'PesePay · '+invoice.checkoutStatus+' · '+due;
  return (invoice.claim==='Denied'?'Claim denied · ':'Due · ')+due;
}

export function paymentData(form:HTMLFormElement,invoice?:Row) {
  const values=new FormData(form);
  const method=values.get('method');
  if(!method||method==='Later')return undefined;
  return {method,...(invoice?{invoiceId:invoice.id,due:invoice.total-invoice.paid}:{amountUsd:values.get('fee')}),
    ...(method==='Cash'?{received:values.has('received')}:{}),
    ...(method==='Medical insurance'?{insurer:values.get('insurer'),policy:values.get('policy')}:{})};
}

export function PaymentFields({patient,invoice,booking=false,configured}:{
  patient?:Row;invoice?:Row;booking?:boolean;configured?:boolean;
}){
  const [selected,select]=useState(booking?'Later':'');
  const [amount,setAmount]=useState('');
  return <fieldset className="mg-payment">
    <legend>Appointment payment</legend>
    <div className="mg-methods">
      {methods.map(([name,detail,Icon])=>!booking&&name==='Later'?null:
        <label key={name}>
          <input type="radio" name="method" value={name} checked={selected===name} required
            onChange={()=>select(name)}/>
          <Icon size={20}/><span>{name}<small>{detail}</small></span>
        </label>)}
    </div>
    {selected&&selected!=='Later'&&<>
      {!invoice&&<label className="mg-fee">Appointment fee (USD)
        <input name="fee" inputMode="decimal" required placeholder="0.00" pattern="[0-9]+([.][0-9]{1,2})?"
          value={amount} onChange={e=>setAmount(e.target.value)}/>
      </label>}
      {selected==='Cash'&&<label className="mg-received" key={amount}>
        <input type="checkbox" name="received" required/> I received the full amount in cash
      </label>}
      {selected==='Medical insurance'&&<>
        <div className="mg-fields">
          <label>Insurance provider<input name="insurer" defaultValue={patient?.insurance??''} required maxLength={120}/></label>
          <label>Policy or membership number<input name="policy" defaultValue={patient?.policy??''} required maxLength={120}/></label>
        </div>
        <p>Records a submitted claim locally. Billing tracks the decision and reimbursement separately.</p>
      </>}
      {selected==='PesePay'&&<p>{configured?'Save first, then open PesePay sandbox checkout from the agenda.':
        'Sandbox gateway not configured. You can save the payment request now and open checkout after setup.'} No funds are collected here.</p>}
    </>}
  </fieldset>;
}

export function AppointmentPayment({visit,invoice,patient,run,gatewayConfigured,close}:{
  visit:Row;invoice?:Row;patient?:Row;close:()=>void;
}&Pick<PageProps,'run'|'gatewayConfigured'>){
  const [busy,setBusy]=useState(false);
  const [dirty,setDirty]=useState(false);
  const ready=invoice?.method==='PesePay'&&(invoice.checkoutStatus==='Ready'||invoice.checkoutLocked);
  async function checkout(checkOnly:boolean) {
    if(!invoice||busy)return;
    setBusy(true);
    try {await run('appointments.checkout',{invoiceId:invoice.id,checkOnly});}
    finally {setBusy(false);}
  }
  return <section className="mg-card mg-panel">
    <div className="mg-list-heading"><h2>Appointment payment</h2>
      <button disabled={busy} onClick={()=>{if(!dirty||window.confirm("Discard unsaved payment details?"))close();}}><X size={15}/> Close</button></div>
    <strong>{visit.patient}</strong>
    <p>{visit.localTime} · {visit.provider}</p>
    {invoice&&<h3>{paymentLabel(invoice)}</h3>}
    {ready&&invoice.total>invoice.paid&&<>
      <p>{gatewayConfigured?'Use only sandbox test details. Check status after returning from checkout.':
        'PesePay sandbox setup required. The invoice remains unpaid.'}</p>
      <div className="mg-actions">
        <button className="mg-primary" disabled={dirty||busy||!gatewayConfigured} onClick={()=>checkout(false)}>
          <ExternalLink size={16}/> {invoice.checkoutLocked?'Resume checkout':'Open PesePay checkout'}</button>
        {invoice.checkoutLocked&&<button disabled={busy||!gatewayConfigured} onClick={()=>checkout(true)}>Check status</button>}
      </div>
    </>}
    {(!invoice||invoice.total>invoice.paid&&!invoice.checkoutLocked&&!['Approved','Submitted'].includes(invoice.claim))&&
      <form data-dirty={dirty?'yes':undefined} onChange={()=>setDirty(true)} onSubmit={async e=>{
        e.preventDefault();
        const payment=paymentData(e.currentTarget,invoice);
        if(!payment||busy)return;
        setBusy(true);
        try{
          if(await run('appointments.payment',{appointmentId:visit.id,...payment})) {
            setDirty(false);
            if(payment.method!=='PesePay')close();
          }
        }finally{setBusy(false);}
      }}>
        <fieldset disabled={busy}>
          <PaymentFields key={invoice?.attemptId??visit.id} invoice={invoice} patient={patient} configured={gatewayConfigured}/>
          <button className="mg-primary" type="submit">Save payment details</button>
        </fieldset>
      </form>}
  </section>;
}
