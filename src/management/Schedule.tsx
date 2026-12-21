import { useState } from 'react';
import { CalendarClock, CalendarPlus, ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { AppointmentPayment, canCollect, paymentData, paymentLabel, PaymentFields } from './AppointmentPayment';
import { Form, Picker, Table, type PageProps, type Row } from './shared';

function localDay(d:Date) {
  return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
function shift(day:string, by:number, month=false) {
  const d=new Date(day+'T12:00');
  if(month) d.setMonth(d.getMonth()+by,1);
  else d.setDate(d.getDate()+by);
  return localDay(d);
}
const active=(r:Row)=>!['Cancelled','No show'].includes(r.status);
const clock=(start:string)=>new Date(start).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const local=(start:string)=>new Date(start).toLocaleString();
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const utc=(v:string)=>new Date(v).toISOString();

export function calendarDays(day:string, appointments:Row[], week=false) {
  const first=day.slice(0,7)+'-01';
  const start=week?day:shift(first,-((new Date(first+'T12:00').getDay()+6)%7));
  const groups=new Map<string,Row[]>();
  for (const visit of appointments.filter(active)) {
    const key=localDay(new Date(visit.start));
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key)!.push(visit);
  }
  return Array.from({length:week?7:42},(_,i)=>{
    const key=shift(start,i);
    const visits=(groups.get(key)??[]).sort((a,b)=>a.start.localeCompare(b.start));
    return {key,number:Number(key.slice(-2)),current:key.slice(0,7)===day.slice(0,7),count:visits.length,visits};
  });
}

export function availableSlots(rows:Row[], day:string, provider:string, patientId:string, ignoreId?:string) {
  if(!day||!provider) return [];
  const same=(r:Row)=>r.provider.toLowerCase()===provider.toLowerCase();
  const taken=new Set(rows.filter(r=>r.kind==='appointment'&&active(r)&&(!ignoreId||r.id!==ignoreId)&&
    (same(r)||r.patientId===patientId)).map(r=>Date.parse(r.start)));
  const start=Date.parse(day+'T00:00');
  const end=Date.parse(shift(day,1)+'T00:00');
  const times=new Set<number>();
  for(const block of rows.filter(r=>r.kind==='availability'&&same(r))) {
    const last=Math.min(end,Date.parse(block.end));
    const step=30*60000;
    for(let t=Math.ceil(Math.max(start,Date.parse(block.start))/step)*step;t<last;t+=step)
      if(!taken.has(t)) times.add(t);
  }
  return [...times].sort((a,b)=>a-b).map(t=>new Date(t).toISOString());
}

function Booking({pilot,rows,run,day,providers,initialProvider,visit,saved,role,gatewayConfigured}:Pick<PageProps,'pilot'|'rows'|'run'|'role'|'gatewayConfigured'>&{
  day:string;providers:string[];initialProvider:string;visit?:Row;saved:(date:string)=>void;
}) {
  const patients=Object.fromEntries(rows.filter(r=>r.kind==='patient'&&r.status!=='Archived').map(r=>[r.id,r.name+' · '+r.mrn]));
  const [patient,setPatient]=useState<string>(visit?.patientId??'');
  const [date,setDate]=useState(day);
  const [provider,setProvider]=useState<string>(visit?.provider||initialProvider||(providers.length===1?providers[0]:''));
  const [start,setStart]=useState('');
  const [busy,setBusy]=useState(false);
  const [dirty,setDirty]=useState(false);
  function change() {setStart('');setDirty(true);}
  const slots=availableSlots(rows,date,provider,patient,visit?.id);
  const labels=slots.map(clock);
  const valid=patients[patient]&&slots.includes(start);
  return <form data-form="Book a visit" onChange={()=>setDirty(true)} data-dirty={dirty?'yes':undefined} onSubmit={async e=>{
    e.preventDefault();
    if(!valid||busy)return;
    const payment=visit?undefined:paymentData(e.currentTarget);
    setBusy(true);
    try {
      if(await run(visit?'appointments.reschedule':'appointments.book',{id:visit?.id,patientId:patient,provider,start,payment})) saved(date);
    } finally {setBusy(false);}
  }}>
    <fieldset disabled={busy} className="mg-fields">
      <div className="mg-field">Patient
        {visit?<strong>{visit.patient}</strong>:<Picker title="Patient" value={patient} options={patients}
          placeholder="Search name or MRN" onPick={id=>{setPatient(id);change();}}/>}
      </div>
      <label>Visit date<input type="date" required value={date} onChange={e=>{setDate(e.target.value);change();}}/></label>
      <div className="mg-field">Provider
        <Picker title="Provider" value={provider} options={Object.fromEntries(providers.map(p=>[p,p]))}
          onPick={p=>{setProvider(p);change();}}/>
      </div>
    </fieldset>
    <h3>Available times · {zone}</h3>
    {!Object.keys(patients).length?<p>Register a patient before booking.</p>:
      !patient||!provider||!date?<p>Choose a patient, date and provider to see available times.</p>:
      !slots.length?<p>No available times. Try another date or provider.</p>:
      <div className="mg-actions mg-slots">{slots.map((time,i)=>
        <button type="button" disabled={busy} key={time} aria-pressed={time===start} onClick={()=>{setStart(time);setDirty(true);}}>
          {labels.indexOf(labels[i])===labels.lastIndexOf(labels[i])?labels[i]:
            new Date(time).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'})}
        </button>)}</div>}
    {!pilot&&!visit&&canCollect(role)&&<PaymentFields key={patient} booking configured={gatewayConfigured}
      patient={rows.find(r=>r.kind==='patient'&&r.id===patient)}/>}
    <button className="mg-primary" disabled={busy||!valid}>{visit?'Save new time':'Book visit'}</button>
  </form>;
}

export function Schedule({pilot,calendarStart,rows,run,recordId,focus,onView,role,gatewayConfigured}:PageProps) {
  const readOnly=pilot&&role!=='RECEPTIONIST';
  const payments=!pilot&&canCollect(role);
  const linked=rows.find(r=>r.kind==='appointment'&&r.id===recordId);
  const today=localDay(new Date());
  const [day,setDay]=useState(()=>linked?localDay(new Date(linked.start)):today);
  const [view,setView]=useState(focus||(linked?'Day':calendarStart||'Month'));
  const [editing,edit]=useState<Row>();
  const [provider,filter]=useState('');
  const hours=rows.filter(r=>r.kind==='availability');
  const patients=new Map(rows.filter(r=>r.kind==='patient').map(r=>[r.id,r]));
  const invoices=new Map(rows.filter(r=>r.kind==='invoice'&&r.appointmentId).map(r=>[r.appointmentId,r]));
  const visits=rows.filter(r=>r.kind==='appointment');
  const providers=[...new Set<string>(hours.map(r=>r.provider))].sort();
  const names=[...new Set<string>([...providers,...visits.map(r=>r.provider)])].sort();
  const filtered=visits.filter(r=>!provider||r.provider.toLowerCase()===provider.toLowerCase())
    .sort((a,b)=>a.start.localeCompare(b.start))
    .map(r=>{
      const patient=patients.get(r.patientId);
      return {...r,payment:paymentLabel(invoices.get(r.id)),patient:patient?patient.name+' · '+patient.mrn:'Unavailable',localTime:local(r.start),date:localDay(new Date(r.start))} as Row;
    });
  const month=view==='Month', all=view==='Pending'||view==='List';
  const booking=view==='Book a visit', setup=view==='Provider availability';
  const last=shift(day,view==='Week'?6:0);
  const agenda=filtered.filter(r=>view==='Pending'?r.status==='Scheduled':view==='List'||
    (month?r.date.slice(0,7)===day.slice(0,7):r.date>=day&&r.date<=last));
  const visible=calendarDays(day,filtered,view==='Week');
  function open(next:string,date=day,visit?:Row) {
    setDay(date);setView(next);edit(visit);onView?.(next);
  }
  function leavePanel(next:string) {
    if(!document.querySelector('.mg-panel [data-dirty=yes]')||window.confirm('Discard unsaved form changes?')) open(next);
  }
  function move(delta:number) {
    setDay(shift(day,delta*(view==='Week'?7:1),month));
  }
  const format=(key:string)=>new Date(key+'T12:00').toLocaleDateString(undefined,
    month?{month:'long',year:'numeric'}:{day:'numeric',month:'short',year:'numeric'});
  if(view==='Payment'&&editing&&payments)return <AppointmentPayment visit={editing}
    patient={patients.get(editing.patientId)} invoice={invoices.get(editing.id)} run={run}
    gatewayConfigured={gatewayConfigured} close={()=>open('Day',editing.date)}/>;
  if(booking||setup) return <section className="mg-card mg-panel">
    <div className="mg-list-heading">
      <h2>{setup?'Set schedule':editing?'Reschedule appointment':'Book appointment'}</h2>
      <button onClick={()=>leavePanel('Month')}><X size={15}/> Close</button>
    </div>
    <p>30-minute visits · {zone}</p>
    {booking&&!providers.length?<div className="mg-empty">
      <p>Add provider hours before booking your first visit.</p>
      <button className="mg-primary" onClick={()=>open('Provider availability')}>Set schedule</button>
    </div>:booking?<Booking pilot={pilot} role={role} gatewayConfigured={gatewayConfigured} rows={rows} run={run} providers={providers} day={day} initialProvider={provider}
      visit={editing} saved={date=>{filter('');open('Day',date);}}/>:<>
      <p>Start and end on the hour or half-hour.</p>
      <Form title="Provider availability" fields={{provider:'text',start:'datetime-local',end:'datetime-local'}}
        onSave={d=>run('appointments.hours',{...d,start:utc(d.start),end:utc(d.end)})}/>
      {providers.length>0&&<button className="mg-primary" onClick={()=>leavePanel('Book a visit')}><CalendarPlus size={16}/> Book appointment</button>}
      <Table rows={hours.map(r=>({...r,start:local(r.start),end:local(r.end)}))} columns={['provider','start','end']}/>
    </>}
  </section>;
  return <section className="mg-card mg-schedule">
    <div className="mg-list-heading">
      <div className="mg-actions mg-segments">
        {['Month','Week','Day','List','Pending'].map(mode=><button key={mode} aria-pressed={view===mode}
          onClick={()=>open(mode)}>{mode==='Pending'?<><span className="mg-full">Awaiting confirmation</span><span className="mg-short">Pending</span></>:mode}</button>)}
      </div>
      {!readOnly&&<div className="mg-actions">
        <button onClick={()=>open('Provider availability')}><CalendarClock size={16}/> Set schedule</button>
        <button className="mg-primary" onClick={()=>open('Book a visit')}><CalendarPlus size={16}/> Book appointment</button>
      </div>}
    </div>
    <div className="mg-list-heading mg-datebar">
      {all?<h2>{view==='Pending'?'Awaiting confirmation':'All appointments'} ({agenda.length})</h2>:
        <div className="mg-actions mg-dates">
          <button aria-label={'Previous '+view.toLowerCase()} onClick={()=>move(-1)}><ChevronLeft size={16}/></button>
          <h2 aria-live="polite">{format(day)}{view==='Week'?' – '+format(last):''}</h2>
          <button aria-label={'Next '+view.toLowerCase()} onClick={()=>move(1)}><ChevronRight size={16}/></button>
          <button onClick={()=>setDay(today)}>Today</button>
          <input type="date" aria-label="Agenda start" value={day} onChange={e=>{if(e.target.value)setDay(e.target.value);}}/>
        </div>}
      <Picker title="Filter by provider" value={provider} onPick={filter}
        options={{'':'All providers',...Object.fromEntries(names.map(p=>[p,p]))}}/>
    </div>
    {view==='Pending'&&<p>Locally scheduled visits across all dates.</p>}
    {(month||view==='Week')&&<>
      <div className="mg-actions mg-legend">
        {['Scheduled','Confirmed','Checked in','Completed'].map(status=><span key={status} data-status={status}>{status}</span>)}
        <small><Clock size={13}/> {zone}</small>
      </div>
      <div className="mg-calendar-wrap"><div className="mg-calendar" data-week={!month}>
        {visible.slice(0,7).map(d=><strong key={'label'+d.key}>
          {new Date(d.key+'T12:00').toLocaleDateString(undefined,{weekday:'short'})}</strong>)}
        {visible.map(d=><button key={d.key} data-current={d.current||!month} aria-current={d.key===today?'date':undefined}
          aria-label={[d.key,d.count+' visits',...d.visits.map(v=>clock(v.start)+' '+v.patient+' '+v.status)].join(', ')}
          onClick={()=>open('Day',d.key)}>
          <span className="mg-day"><time dateTime={d.key}>{d.number}</time>{d.count>0&&<b>{d.count}</b>}</span>
          {d.visits.slice(0,month?3:undefined).map(v=>{
            const text=[clock(v.start),v.patient,v.provider,v.status].join(' · ');
            return <span className="mg-visit" data-status={v.status} key={v.id} title={text} aria-label={text}>
              <b>{clock(v.start)}</b> <span className="mg-full">{patients.get(v.patientId)?.name??'Unavailable'}</span>
              {!month&&<small>{v.provider} · {v.status}</small>}
            </span>;
          })}
          {month&&d.count>3&&<small>+{d.count-3} more</small>}
        </button>)}
      </div></div>
      <h3>Appointment agenda · {agenda.length} total</h3>
      <p>The agenda includes cancellations and no-shows. Select a calendar date to see its visits.</p>
    </>}
    <Table rows={agenda} columns={['localTime','patient','provider','status',...(payments?['payment']:[])]} actions={readOnly?undefined:r=><>
      {payments&&active(r)&&<button onClick={()=>open('Payment',r.date,r)}>Payment</button>}
      {['Scheduled','Confirmed'].includes(r.status)&&<>
        {!pilot&&<><button className="mg-primary" onClick={()=>run('appointments.checkin',r)}>Check in</button>
        {r.status==='Scheduled'?<button onClick={()=>run('appointments.confirm',r)}>Confirm</button>:
          <button onClick={()=>run('appointments.noShow',r)}>No show</button>}</>}
        <button onClick={()=>open('Book a visit',r.date,r)}>Reschedule</button>
        {!pilot&&<button onClick={()=>{if(window.confirm('Cancel the appointment for '+r.patient+' at '+r.localTime+'?'))void run('appointments.cancel',r);}}>Cancel</button>}
      </>}</>}/>
  </section>;
}
