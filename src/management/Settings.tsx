import { useState, type CSSProperties } from 'react';
import { Bell, Building2, CalendarDays, Check, ChevronRight, Moon, Palette, RotateCcw, SlidersHorizontal, Sparkles, Sun } from 'lucide-react';
import type { Appearance } from '../services/appearance';

const palettes=[
  ['Crimson','#d00924','#33393f'],
  ['Ocean','#1564ce','#142942'],
  ['Jade','#007661','#123c39'],
  ['Iris','#7444c4','#302642'],
  ['Amber','#ffbd42','#352c27'],
];
const defaults={accent:palettes[0][1],sidebar:palettes[0][2],scheduled:'#327ede',confirmed:'#069572',
  checkedIn:'#9256d5',completed:'#738499',density:'Comfortable',corners:'Rounded',text:'Standard',motion:true,
  start:'Month',font:'Default'};
type Preferences=typeof defaults;
export function readPreferences(raw:string|null){
  const result={...defaults};
  try{
    const input=JSON.parse(raw||'{}');
    for(const key of ['accent','sidebar','scheduled','confirmed','checkedIn','completed'] as const){
      if(typeof input[key]==='string'&&/^#[a-f0-9]{6}$/i.test(input[key]))result[key]=input[key];
    }
    if(typeof input.motion==='boolean')result.motion=input.motion;
    for(const [key,options] of Object.entries(choices)){
      if(options.includes(input[key]))Object.assign(result,{[key]:input[key]});
    }
  }catch{ /* Ignore damaged local preferences. */ }
  return result;
}
const choices={density:['Comfortable','Compact'],corners:['Rounded','Soft','Square'],text:['Standard','Large'],
  font:['Default','System','Serif'],start:['Month','Week','Day','List']};
export function ink(hex:string){
  const [r,g,b]=[1,3,5].map(i=>{
    const v=parseInt(hex.slice(i,i+2),16)/255;
    return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
  });
  return .2126*r+.7152*g+.0722*b>.179?'#000000':'#ffffff';
}
export function usePreferences(id:string){
  const key='pms-management-style-v1:'+id;
  const [prefs,set]=useState(()=>{try{return readPreferences(localStorage.getItem(key));}catch{return defaults;}});
  const [failed,fail]=useState(false);
  function update(patch:Partial<Preferences>){
    const value={...prefs,...patch};
    set(value);
    try{localStorage.setItem(key,JSON.stringify(value));fail(false);}catch{fail(true);}
  }
  const style={
    '--primary':prefs.accent,'--primary-foreground':ink(prefs.accent),'--rail':prefs.sidebar,'--rail-ink':ink(prefs.sidebar),
    '--scheduled':prefs.scheduled,'--confirmed':prefs.confirmed,'--checked-in':prefs.checkedIn,'--completed':prefs.completed,
    fontFamily:prefs.font==='Serif'?'Georgia,serif':prefs.font==='System'?'system-ui,sans-serif':undefined,
  } as CSSProperties;
  return {prefs,update,style,failed};
}

export function Settings({preferences,mode,setMode,admin,reminders}:{
  preferences:ReturnType<typeof usePreferences>;mode:Appearance;setMode:(mode:Appearance)=>void;
  admin?:()=>void; reminders?:()=>void;
}){
  const {prefs:p,update,failed}=preferences;
  const [section,show]=useState('Appearance');
  function color(key:'accent'|'sidebar'|'scheduled'|'confirmed'|'checkedIn'|'completed',label:string){
    return <label className="mg-swatch"><input type="color" aria-label={label} value={p[key]}
      onChange={e=>update({[key]:e.target.value})}/><span>{label}<small>{p[key].toUpperCase()}</small></span></label>;
  }
  function choose(key:keyof typeof choices,label:string){
    return <div className="mg-list-heading"><strong>{label}</strong>
      <div className="mg-actions mg-segments" role="group" aria-label={label}>
        {choices[key].map(v=><button key={v} aria-pressed={p[key]===v} onClick={()=>update({[key]:v})}>{v}</button>)}
      </div></div>;
  }
  return <div className="mg-settings">
    <aside className="mg-card">
      <h3>Personal settings</h3>
      {([['Appearance',Palette],['Workspace',SlidersHorizontal],['Calendar',CalendarDays]] as const).map(([name,Icon])=>
        <button key={name} aria-pressed={section===name} onClick={()=>show(name)}><Icon size={17}/>{name}<ChevronRight size={15}/></button>)}
      {(admin||reminders)&&<h3>Practice settings</h3>}
      {reminders&&<button onClick={reminders}><Bell size={17}/>Reminder settings<ChevronRight size={15}/></button>}
      {admin&&<button onClick={admin}><Building2 size={17}/>Administration<ChevronRight size={15}/></button>}
      {admin&&<p>Staff access, departments, connectivity and audit history</p>}
    </aside>
    <section className="mg-card">
      <div className="mg-list-heading"><h2>{section}</h2>
        <button onClick={()=>{update(defaults);setMode('light');}}><RotateCcw size={15}/> Reset all styles</button></div>
      <p role="status">{failed?'Local storage unavailable. Changes apply for this session only.':'Changes apply immediately and are saved on this device.'}</p>
      {section==='Appearance'?<>
        <h3>Display mode</h3>
        <div className="mg-mode">
          {([['light','Light',Sun],['dark','Dark',Moon],['glass','Liquid Glass',Sparkles]] as const).map(([value,label,Icon])=>
            <button key={value} aria-pressed={mode===value} onClick={()=>setMode(value)}>
              <span className="mg-sample" data-mode={value}><i/><i/><i/></span>
              <span><Icon size={16}/>{label}{mode===value&&<Check size={16}/>}</span>
            </button>)}
        </div>
        <p>Display mode is shared with monitoring. Custom colors and layout apply only to your management workspace.</p>
        <h3>Color palettes</h3>
        <div className="mg-actions">{palettes.map(([name,accent,sidebar])=>
          <button key={name} aria-pressed={p.accent===accent&&p.sidebar===sidebar} onClick={()=>update({accent,sidebar})}>
            <i style={{background:accent,boxShadow:'6px 0 '+sidebar}}/>{name}</button>)}</div>
        <h3>Custom colors</h3>
        <div className="mg-swatches">{color('accent','Buttons and selection')}{color('sidebar','Sidebar')}</div>
      </>:section==='Workspace'?<>
        {choose('density','Spacing')}{choose('corners','Corners')}{choose('font','Typeface')}{choose('text','Text size')}
        <label className="mg-switch">Animations<small>Follows your system’s reduced motion preference.</small>
          <input type="checkbox" role="switch" checked={p.motion} onChange={e=>update({motion:e.target.checked})}/></label>
      </>:<>
        {choose('start','Default appointment view')}
        <h3>Appointment colors</h3>
        <div className="mg-swatches">{color('scheduled','Scheduled')}{color('confirmed','Confirmed')}
          {color('checkedIn','Checked in')}{color('completed','Completed')}</div>
      </>}
    </section>
  </div>;
}
