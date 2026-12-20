import { useState } from 'react';
import { Clock, Bell, FileText } from 'lucide-react';
import type { PageProps } from './shared';

export const reminderDefaults = {
  day:true,hours:true,week:false,custom:false,minutes:30,email:true,sms:false,
  emailText:'Hello {patient_name}, your visit with {doctor_name} at {clinic_name} is scheduled for {date} at {time}.',
  smsText:'Reminder from {clinic_name}: appointment on {date} at {time}.',
  scope:'All appointments',stop:'Confirms',cutoff:'Never',
};
const sample:Record<string,string> = {
  patient_name:'Demo patient',date:'15 January',time:'10:00',doctor_name:'Demo provider',
  clinic_name:'Example clinic',clinic_address:'Demo address',action_link:'[demo link]',
};
export function reminderPreview(text:string) {
  return text.replace(/\{(\w+)\}/g,(token,key)=>Object.prototype.hasOwnProperty.call(sample,key)?sample[key]:token);
}
export function reminderTimes(data:typeof reminderDefaults) {
  const cutoff=Number.parseInt(data.cutoff)||0;
  const times=[data.day?1440:0,data.hours?120:0,data.week?10080:0,data.custom?data.minutes:0];
  return [...new Set(times.filter(n=>n>0 && n>=cutoff*60))].sort((a,b)=>b-a);
}

export function Reminders({rows,run}:PageProps){
  const saved={...reminderDefaults,...rows.find(r=>r.kind==='reminders')};
  const [values,set]=useState<typeof reminderDefaults>(saved);
  const [channel,select]=useState<'emailText'|'smsText'>('emailText');
  const [saving,setSaving]=useState(false);
  const update=(patch:Partial<typeof reminderDefaults>)=>set(v=>({...v,...patch}));
  const times=reminderTimes(values);
  function toggle(field:'day'|'hours'|'week'|'custom'|'email'|'sms',label:string,hint:string){
    return <label className="mg-switch">{label}<small>{hint}</small>
      <input type="checkbox" role="switch" aria-label={label} checked={values[field]} onChange={e=>update({[field]:e.target.checked})}/>
    </label>;
  }
  function preference(key:'scope'|'stop'|'cutoff',label:string,options:string[]){
    return <fieldset className="mg-choices"><legend>{label}</legend>
      {options.map(option=><label key={option}><input type="radio" name={key} value={option}
        checked={values[key]===option} onChange={()=>update({[key]:option})}/><span>{option}</span></label>)}
    </fieldset>;
  }
  return <form className="mg-reminders" data-dirty={Object.entries(values).some(([key,value])=>value!==saved[key as keyof typeof saved])?'yes':undefined}
    onSubmit={async e=>{
      e.preventDefault();
      setSaving(true);
      try { await run('reminders.save',values); } finally {setSaving(false);}
    }}>
    <p>Department settings · Local preview only. No emails or text messages are sent.</p>
    <fieldset disabled={saving}>
      <div className="mg-grid">
        <section className="mg-card">
          <h3><Clock size={18}/> Reminder Schedule</h3>
          {toggle('day','24 hours before appointment','Day before the visit')}
          {toggle('hours','2 hours before appointment','Same-day reminder')}
          {toggle('week','1 week before appointment','Early notice')}
          {toggle('custom','Custom interval','Set the lead time in minutes')}
          {values.custom && <label>Minutes before visit <input type="number" min="1" max="43200" required
            value={values.minutes||''} onChange={e=>update({minutes:Number(e.target.value)})}/></label>}
        </section>
        <section className="mg-card">
          <h3><Bell size={18}/> Communication Channels</h3>
          {toggle('email','Email','Registered email address')}
          {toggle('sms','SMS','Mobile number')}
          {['WhatsApp','Push Notification'].map(label=><label key={label} className="mg-switch">{label}
            <small>Unavailable</small><input type="checkbox" role="switch" disabled/></label>)}
        </section>
      </div>
      <section className="mg-card">
        <h3><FileText size={18}/> Message Templates</h3>
        <div className="mg-actions">{(['emailText','smsText'] as const).map(key=>
          <button key={key} type="button" aria-pressed={key===channel} onClick={()=>select(key)}>
            {key==='emailText'?'Email':'SMS'} template</button>)}</div>
        <div className="mg-actions">Insert variable {Object.keys(sample).map(key=>
          <button key={key} type="button" onClick={()=>update({[channel]:values[channel]+'{'+key+'}'})}>{key}</button>)}</div>
        <textarea required maxLength={2000} aria-label="Message template" value={values[channel]} onChange={e=>update({[channel]:e.target.value})}/>
        <h3>Example message</h3><p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{reminderPreview(values[channel])}</p>
      </section>
      <section className="mg-card">
        <h3>Reminder Preferences</h3>
        <div className="mg-fields">
          {preference('scope','Send reminders for',['All appointments','Specific services only','Specific providers only','Manually selected only'])}
          {preference('stop','Stop when patient',['Confirms','Cancels','Reschedules','Takes any action'])}
          {preference('cutoff','Stop before appointment',['24 hours','2 hours','1 hour','Never'])}
        </div>
        <p role="status">{(values.email||values.sms)&&times.length?'Preview · '+times.join(', ')+' minutes before the visit':'No active reminders'}</p>
        <button className="mg-primary" type="submit">{saving?'Saving…':'Save Settings'}</button>
      </section>
    </fieldset>
  </form>;
}
