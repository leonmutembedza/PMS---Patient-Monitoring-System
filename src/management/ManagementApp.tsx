import { Settings, usePreferences } from './Settings';
import type { Appearance } from '../services/appearance';
import { Dashboard } from './RoleDashboard';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { invoke } from '@tauri-apps/api/core';
import { Clock, X, LayoutGrid, Menu, LogOut, RefreshCw, Search } from 'lucide-react';
import type { UserSession } from '../types';
import { menu, Navigation } from './Navigation';
import { useDirectory } from '../components/DepartmentDirectory';
import { Care } from './Care';
import { Operations } from './Operations';
import { Form, Picker, Table, type PageProps, type Row } from './shared';
import { overview, pendingCounts, searchRecords, searchTypes } from './dashboard';
import './management.css';

interface Props {
  session: UserSession;
  onSwitch: () => void;
  onLogout: () => void;
  onAdmin: () => void;
  appearance?: ReactNode;
  mode:Appearance;
  setMode:(mode:Appearance)=>void;
  openMonitor?: (id: string) => void;
}

interface Snapshot {
  activity: Row[];
  myShifts?:Row[];
  gatewayConfigured?:boolean;
  checkoutUrl?:string;
  checkpoints: Row[];
  staff: Row[];
  rows: Row[];
  version: number;
  role: string;
  pages: string[];
  monitorPatients: Record<string,string>;
}


function attendance(rows:Row[]):Row[]{
  const local=(value:string)=>value && new Date(value).toLocaleString();
  return rows.filter(r=>r.kind==='shift').sort((a,b)=>
    Number(b.status==='Present')-Number(a.status==='Present')||(b.arrival||b.start).localeCompare(a.arrival||a.start)
  ).map(r=>{
    const minutes=Math.floor((Date.parse(r.departure)-Date.parse(r.arrival))/60000);
    return {...r,start:local(r.start),end:local(r.end),clockIn:local(r.arrival),clockOut:local(r.departure),
      duration:Number.isFinite(minutes)?Math.floor(minutes/60)+'h '+minutes%60+'m':undefined};
  });
}

function TimeClock({rows,department,run,busy,error}:{rows:Row[];department:string;run:PageProps['run'];busy:boolean;error:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const history=attendance(rows);
  const active=history.find(r=>r.status==='Present');
  const label=active?'Clock out':'Clock in';
  return <>
    <button aria-label="My time clock" title="My time clock" onClick={()=>dialog.current?.showModal()}>
      <Clock size={17}/>{active?'On duty':'Time clock'}
    </button>
    <dialog ref={dialog} className="mg-clock" aria-label="My attendance">
      <div className="mg-list-heading"><h2>My attendance</h2>
        <button aria-label="Close time clock" onClick={()=>dialog.current?.close()}><X size={16}/></button></div>
      <section className="mg-card mg-list-heading">
        <div><strong>{department} · {active?'On duty':'Off duty'}</strong>
          <p aria-live="polite">{active?'Clocked in '+active.clockIn:'Clock in when you start work.'}</p></div>
        <button className="mg-primary" disabled={busy} onClick={()=>run(active?'clock.out':'clock.in',{})}>
          <Clock size={16}/>{label}</button>
      </section>
      {error&&<p role="alert">{error}</p>}
      <h3>Shift history</h3>
      <p>Times are local. Signing out of PMS leaves your shift open.</p>
      <Table rows={history} columns={['status','start','end','clockIn','clockOut','duration']}/>
    </dialog>
  </>;
}

function Staff({staff,rows,run}:PageProps & {staff:Row[]}) {
  const people=Object.fromEntries(staff.filter(u=>u.status==='ACTIVE').map(u=>[u.user_id,u.display_name+' · '+u.username]));
  return <>
    <Table rows={staff.map(u=>({...u, name:u.display_name,role:u.roles.join(', ')}))} columns={['name','username','role','status']}/>
    <Form title="Schedule shift · local time" fields={{staffId:people,start:'datetime-local',end:'datetime-local'}}
      onSave={d=>run('staff.schedule',{...d,start:new Date(d.start).toISOString(),end:new Date(d.end).toISOString()})}/>
    <h3>Attendance</h3>
    <Table rows={attendance(rows)}
      columns={['name','start','end','status','clockIn','clockOut','duration']} actions={r=>r.status==='Complete'?null:
        <button onClick={()=>run(r.status==='Scheduled'?'staff.arrive':'staff.leave',{id:r.id})}>{r.status==='Scheduled'?'Clock in':'Clock out'}</button>}/>
  </>;
}

function canLeave() {
  return !document.querySelector('.management form[data-dirty=yes]') || window.confirm('Discard unsaved form changes?');
}

export function ManagementApp({mode,setMode,session,onSwitch,onLogout,onAdmin,appearance,openMonitor}:Props) {
  const preferences=usePreferences(session.user_id);
  const {prefs}=preferences;
  const {departments}=useDirectory();
  const [selection,setDept]=useState(departments[0]?.id ?? '');
  const dept=departments.find(d=>d.id===selection)?.id ?? departments[0]?.id ?? '';
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [page,setPage]=useState('dashboard');
  const [scope,setScope]=useState('');
  const [compact,setCompact]=useState(false);
  const [drawer,showDrawer]=useState(false);
  const [route,setRoute]=useState(0);
  const [view,setView]=useState('');
  useEffect(()=>{
    const wide=window.matchMedia('(min-width: 901px)');
    const reset=()=>{showDrawer(false);setCompact(false);};
    wide.addEventListener('change',reset);
    return ()=>wide.removeEventListener('change',reset);
  },[]);
  const [query,setQuery]=useState('');
  const [target,setTarget]=useState<Row>();
  const [patientId,setPatientId]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const sequence=useRef(0);
  const main=useRef<HTMLElement>(null);

  async function run(action:string,data:Row) {
    const current=++sequence.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result=await invoke<Snapshot>('management_command',{department:dept,action,data,version:snapshot?.version ?? 0});
      if (current!==sequence.current) return false;
      setSnapshot(result);
      if(result.checkoutUrl){
        try {await openUrl(result.checkoutUrl);}
        catch {setError('Could not open the browser. Resume checkout to retry.');}
      }
      if (action!=='load') setNotice('Saved');
      return true;
    } catch (e) {
      if (current===sequence.current) {
        if(action==='appointments.checkout') {
          try {
            const updated=await invoke<Snapshot>('management_command',{department:dept,action:'load',data:{},version:0});
            if(current===sequence.current)setSnapshot(updated);
          } catch {setSnapshot(undefined);}
        }
        setError(String(e));
        if (action==='load'||/denied|sign in/i.test(String(e))) setSnapshot(undefined);
      }
      return false;
    } finally { if(current===sequence.current) setBusy(false); }
  }
  useEffect(()=>{
    setSnapshot(undefined);
    setDept(dept);
    setTarget(undefined);
    setQuery('');setScope('');
    setPatientId('');
    if(dept) void run('load',{});
    return ()=>{ sequence.current++; };
  },[dept]);
  const go=(next:string,id='',focus='')=>{
    if(busy||!canLeave()) return;
    showDrawer(false);

    setRoute(n=>n+1);
    setView(focus);
    setTarget(id||focus?{id,focus}:undefined);
    setPage(next);setPatientId(next==='patients'?id:'');setQuery('');setError('');setNotice('');
    main.current?.scrollTo(0,0);
    if(!drawer) main.current?.focus();
  };
  useEffect(()=>{
    if(!target) {main.current?.focus();return;}
    const root=main.current;
    const form=root?.querySelector<HTMLFormElement>(`[data-form="${target.focus}"]`);
    const details=form?.closest("details");
    if(details) details.open=true;
    const element=target.focus==="search"?root?.querySelector<HTMLInputElement>("input[type=search]"):
      form?.querySelector<HTMLElement>("input:not([type=hidden]),button,textarea")??
      (target.id?root?.querySelector<HTMLElement>(`[data-record="${CSS.escape(target.id)}"]`):null);
    element?.scrollIntoView({block:"center"});
    (element??root)?.focus({preventScroll:true});
  },[target,route]);
  const links=Object.keys(menu).filter(k=>k==='dashboard'||k==='settings'||snapshot?.pages.includes(k));
  const stats=overview(snapshot?.rows ?? []);
  const pending=pendingCounts(stats);
  pending.tasks=snapshot?.rows.filter(r=>r.kind==='task'&&r.status==='Open').length??0;
  const props:PageProps|undefined=snapshot && {...snapshot,page,run,calendarStart:prefs.start,department:dept,patientId,recordId:target?.id,focus:target?.focus,onView:next=>{setView(next);main.current?.scrollTo(0,0);},
    openMonitor:openMonitor ? id=>{if(canLeave()) openMonitor(id);} : undefined};
  const types=Object.entries(searchTypes).filter(([key])=>links.includes(key));
  const results=query.trim() && snapshot ? searchRecords(snapshot.rows,snapshot.pages,query,scope).slice(0,10) : undefined;
  return <div className="management" style={preferences.style} data-motion={prefs.motion} data-size={prefs.text} data-density={prefs.density} data-corners={prefs.corners} data-compact={compact} data-drawer={drawer}
    onKeyDown={e=>{if(e.key==='Escape')showDrawer(false);}}>
    <header inert={drawer}>
      <button className="mg-toggle" aria-label={compact?'Expand navigation':'Collapse navigation'} onClick={()=>setCompact(!compact)}><Menu size={18}/></button>
      <button className="mg-mobile" aria-label="Open navigation" onClick={()=>{
        showDrawer(true);
        requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.mg-profile button')?.focus());
      }}><Menu size={18}/></button>
      {types.length>0 && <div className="mg-search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setQuery('');}}
        onKeyDown={e=>{if(e.key==='Escape')setQuery('');}}>
        <Search size={17}/>
        <input aria-label="Search management" type="search" placeholder={links.includes('courses')?'Search patients, records, courses':'Search management'} value={query}
          onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{
            if(e.key==='Enter'&&results?.length) go(results[0].page,results[0].id);
          }}/>
        <Picker title="Filter search" value={scope} options={{'':'All',...Object.fromEntries(types)}} onPick={setScope}/>
        {results && <div>{!results.length && <p>No matches</p>}{results.map((r,i)=>
          <button key={i} onClick={()=>go(r.page,r.id)}>{r.title}<small>{r.detail}</small></button>)}</div>}
      </div>}
      <Picker title="Department" value={dept} disabled={busy} options={Object.fromEntries(departments.map(d=>[d.id,d.name]))} onPick={id=>{
        if(id===dept||!canLeave())return;
        setSnapshot(undefined);setDept(id);setPage('dashboard');setError('');setNotice('');
      }}/>
      <span className="mg-user">{session.display_name}</span>
      {snapshot&&<TimeClock rows={snapshot.myShifts??[]} department={departments.find(d=>d.id===dept)?.name??dept} run={run} busy={busy} error={error}/>}
      {appearance}
      <button title="Switch workspace" aria-label="Switch workspace" onClick={()=>canLeave() && onSwitch()}><LayoutGrid size={18}/></button>
      <button aria-label="Sign out" title="Sign out" onClick={()=>canLeave() && onLogout()}><LogOut size={17}/></button>
    </header>
    {drawer&&<button className="mg-scrim" aria-label="Dismiss navigation" onClick={()=>showDrawer(false)}/>}
    <Navigation links={links} page={page} focus={view} pending={pending} name={session.display_name}
      role={snapshot?.role??session.roles[0]??''} compact={compact} expand={()=>setCompact(false)}
      close={()=>showDrawer(false)} go={go}/>
    <main inert={drawer} ref={main} tabIndex={-1}>
      <div className="mg-heading">
        <h1>{page==='dashboard'?'Dashboard Overview':menu[page][0]}</h1>
        {page==='dashboard' && links.includes('patients') && <button className="mg-primary" onClick={()=>go('patients','','Registration')}>+ Add Patient</button>}
        <span role="status">{busy?'Updating…':notice}</span>
        <button aria-label="Refresh records" title="Refresh records" disabled={busy||!dept} onClick={()=>{if(canLeave()){setSnapshot(undefined);void run('load',{});}}}><RefreshCw size={15}/></button>
      </div>
      <p className="mg-disclaimer">Synthetic demo only · Use fictional data. Monitoring alerts are not displayed here.</p>
      {(error || !dept) && <div role="alert">{error || 'No department assigned. Contact your administrator.'}</div>}
      {page==='settings' && <Settings preferences={preferences} mode={mode} setMode={setMode}
        admin={session.permissions.includes('administration:manage')?onAdmin:undefined}
        reminders={links.includes('reminders')?()=>go('reminders'):undefined}/>}
      {page!=='settings' && snapshot && props && links.includes(page) && <div key={route} className="mg-page">
        {page==='dashboard' ? <Dashboard {...snapshot} userId={session.user_id} displayName={session.display_name}
          department={departments.find(d=>d.id===dept)?.name??dept}
          canManage={session.permissions.includes('administration:manage')}
          navigate={(action,record)=>action.page==='settings'&&session.permissions.includes('administration:manage')?onAdmin():go(action.page,action.page==='encounters' && record?.encounterId ? record.encounterId : record?.id,action.focus)}/> :
          page==='history' ? <>
            <h2>Department recovery</h2>
            <p>The last five checkpoints are stored on this device. Restoring also saves the current version. Activity history stays intact.</p>
            <button disabled={busy} onClick={()=>run('history.checkpoint',{})}>Save checkpoint</button>
            <Table rows={snapshot.checkpoints} columns={['version','time']} actions={r=>
              <button disabled={busy} onClick={()=>{
                if(window.confirm('Replace all '+dept+' demo records with version '+r.version+'?')) void run('history.restore',{version:r.version});
              }}>Restore</button>}/>
            <h2>Recent activity</h2>
            <Table rows={snapshot.activity.map(a=>({...a,actor:snapshot.staff.find(u=>u.user_id===a.actor)?.username??a.actor}))}
              columns={['time','actor','action','version']}/>
          </> : page==='staff' ? <Staff {...props} staff={snapshot.staff}/> :
          ['patients','appointments','queue','encounters','beds'].includes(page) ? <Care {...props}/> :
          <Operations {...props}/>}
      </div>}
    </main>
  </div>;
}
