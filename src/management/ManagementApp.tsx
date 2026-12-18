import { useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeftRight, Bed, CalendarDays, ChevronDown, ClipboardList, Clock, FileText, FlaskConical, HeartPulse, History, Hospital, LayoutDashboard, LogOut, Package, Pill, Receipt, RefreshCw, Search, Settings, Users, Wallet, type LucideIcon } from 'lucide-react';
import type { UserSession } from '../types';
import { Blocks, ContactRound, Stethoscope, Wrench, Landmark, ShieldCheck, ChevronLeft, ChevronRight } from 'lucide-react';
import { useDirectory } from '../components/DepartmentDirectory';
import { Care } from './Care';
import { Operations } from './Operations';
import { Form, Table, type PageProps, type Row } from './shared';
import { overview, pendingCounts } from './dashboard';
import './management.css';

interface Props {
  session: UserSession;
  onSwitch: () => void;
  onLogout: () => void;
  onAdmin: () => void;
  appearance?: ReactNode;
  openMonitor?: (id: string) => void;
}

const sections: Record<string,LucideIcon> = {
  Workspace:Blocks, 'Patient care':ContactRound, Clinical:Stethoscope,
  Operations:Wrench, Finance:Landmark, Administration:ShieldCheck,
};
const menu: Record<string,[string,LucideIcon,string]> = {
  dashboard: ['Overview',LayoutDashboard,'Workspace'],
  patients: ['Patients',Users,'Patient care'],
  appointments: ['Appointments',CalendarDays,'Patient care'],
  queue: ['Waiting room',Clock,'Patient care'],
  encounters: ['Encounters',ClipboardList,'Patient care'],
  beds: ['Beds & wards',Bed,'Patient care'],
  prescriptions: ['Prescriptions',Pill,'Clinical'],
  laboratory: ['Laboratory',FlaskConical,'Clinical'],
  inventory: ['Inventory',Package,'Operations'],
  equipment: ['Equipment',HeartPulse,'Operations'],
  staff: ['Shifts & attendance',Hospital,'Operations'],
  billing: ['Billing',Receipt,'Finance'],
  expenses: ['Expenses',Wallet,'Finance'],
  reports: ['Reports',FileText,'Finance'],
  history: ['Activity',History,'Administration'],
};
interface Snapshot {
  activity: Row[];
  checkpoints: Row[];
  staff: Row[];
  rows: Row[];
  version: number;
  role: string;
  pages: string[];
  monitorPatients: Record<string,string>;
}
type Navigate = (page:string, patientId?:string) => void;

function Dashboard({rows,pages,go,stats}:{rows:Row[];pages:string[];go:Navigate;stats:ReturnType<typeof overview>}) {
  const metrics = {
    patients:'Active patients', appointments:'Visits today', queue:'Waiting or called',
    encounters:'Active encounters', beds:'Available beds', laboratory:'Pending tests',
    prescriptions:'Open orders', inventory:'Stock alerts', equipment:'Equipment on loan', billing:'Unpaid invoices',
  };
  const names = new Map(rows.filter(r=>r.kind==='patient').map(r=>[r.id,r.name]));
  const lists: Record<string,Row[]> = {
    appointments:stats.appointments, queue:stats.queue, laboratory:stats.laboratory,
    inventory:stats.inventory, prescriptions:stats.prescriptions, billing:stats.billing,
  };
  const columns: Record<string,string[]> = {
    appointments:['time','patient','provider','status'], queue:['number','patient','status'],
    laboratory:['patient','name','status'], inventory:['name','quantity','expiry'],
    prescriptions:['patient','name','status'], billing:['patient','outstanding'],
  };
  return <>
    <div className="mg-metrics">
      {Object.entries(metrics).map(([key,title])=>{
        if (!pages.includes(key)) return null;
        const Icon=menu[key][1];
        return <button key={key} onClick={()=>go(key)}>
          <Icon size={18}/><span>{title}</span><strong>{stats[key as keyof typeof metrics].length}</strong>
        </button>;
      })}
    </div>
    {pages.includes('billing') && <h3>Outstanding balance · USD {(stats.balance / 100).toFixed(2)}</h3>}
    <div className="mg-grid">
      {Object.entries(lists).filter(([key])=>pages.includes(key)).map(([key,list])=>
        <section key={key} className="mg-card">
          <h3><button onClick={()=>go(key)}>{metrics[key as keyof typeof metrics]} →</button></h3>
          <Table columns={columns[key]} rows={list.slice(0,6).map(r=>({...r,patient:names.get(r.patientId),
            time:r.start && new Date(r.start).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}),
            outstanding:key==='billing' ? ((r.total-r.paid)/100).toFixed(2):''}))}/>
        </section>)}
    </div>
  </>;
}

function Staff({staff,rows,run}:PageProps & {staff:Row[]}) {
  const people=Object.fromEntries(staff.filter(u=>u.status==='ACTIVE').map(u=>[u.user_id,u.display_name+' · '+u.username]));
  const local=(value:string)=>value && new Date(value).toLocaleString();
  return <>
    <Table rows={staff.map(u=>({...u, name:u.display_name,role:u.roles.join(', ')}))} columns={['name','username','role','status']}/>
    <Form title="Schedule shift · local time" fields={{staffId:people,start:'datetime-local',end:'datetime-local'}}
      onSave={d=>run('staff.schedule',{...d,start:new Date(d.start).toISOString(),end:new Date(d.end).toISOString()})}/>
    <h3>Attendance</h3>
    <Table rows={rows.filter(r=>r.kind==='shift').map(r=>({...r,start:local(r.start),end:local(r.end),arrival:local(r.arrival),departure:local(r.departure)}))}
      columns={['name','start','end','status','arrival','departure']} actions={r=>r.status==='Complete'?null:
        <button onClick={()=>run(r.status==='Scheduled'?'staff.arrive':'staff.leave',{id:r.id})}>{r.status==='Scheduled'?'Clock in':'Clock out'}</button>}/>
  </>;
}

function canLeave() {
  return !document.querySelector('.management form[data-dirty=yes]') || window.confirm('Discard unsaved form changes?');
}

export function ManagementApp({session,onSwitch,onLogout,onAdmin,appearance,openMonitor}:Props) {
  const {departments}=useDirectory();
  const [selection,setDept]=useState(departments[0]?.id ?? '');
  const dept=departments.find(d=>d.id===selection)?.id ?? departments[0]?.id ?? '';
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [page,setPage]=useState('dashboard');
  const [openGroup,setOpenGroup]=useState<string | null>(null);
  const [compact,setCompact]=useState(false);
  const [query,setQuery]=useState('');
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
      if (action!=='load') setNotice('Saved');
      return true;
    } catch (e) {
      if (current===sequence.current) {
        setError(String(e));
        if (action==='load'||/denied|sign in/i.test(String(e))) setSnapshot(undefined);
      }
      return false;
    } finally { if(current===sequence.current) setBusy(false); }
  }
  useEffect(()=>{
    setSnapshot(undefined);
    setDept(dept);
    setQuery('');
    setPatientId('');
    if(dept) void run('load',{});
    return ()=>{ sequence.current++; };
  },[dept]);
  const go:Navigate=(next,id='')=>{
    if(busy||!canLeave()) return;
    setPage(next);setPatientId(id);setQuery('');setError('');setNotice('');
    main.current?.scrollTo(0,0);
    main.current?.focus();
  };
  const links=Object.keys(menu).filter(k=>k==='dashboard'||snapshot?.pages.includes(k));
  const stats=overview(snapshot?.rows ?? []);
  const pending=pendingCounts(stats);
  const props:PageProps|undefined=snapshot && {...snapshot,page,run,department:dept,patientId,
    openMonitor:openMonitor ? id=>{if(canLeave()) openMonitor(id);} : undefined};
  const results=query.trim() ? snapshot?.rows.filter(r=>r.kind==='patient' &&
    [r.name,r.mrn,r.phone].join(' ').toLowerCase().includes(query.trim().toLowerCase())).slice(0,8) : undefined;
  return <div className="management" data-compact={compact}>
    <header>
      <strong><Hospital size={21}/> Patient Management</strong>
      <select aria-label="Department" value={dept} disabled={busy} onChange={e=>{
        if(!canLeave())return;
        setSnapshot(undefined);setDept(e.target.value);go('dashboard');
      }}>{departments.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select>
      {snapshot?.pages.includes('patients') && <div className="mg-search"><Search size={16}/>
        <input aria-label="Find a patient" type="search" placeholder="Find a patient…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setQuery('');}}/>
        {results && <div>{!results.length && <p>No matches</p>}{results.map(p=>
          <button key={p.id} onClick={()=>go('patients',p.id)}>{p.name} · {p.mrn}</button>)}</div>}
      </div>}
      <span className="mg-user">{session.display_name}</span>
      {appearance}
      {session.permissions.includes('administration:manage') && <button onClick={onAdmin}><Settings size={17}/>Settings</button>}
      <button onClick={()=>canLeave() && onSwitch()}><ArrowLeftRight size={16}/> Switch workspace</button>
      <button aria-label="Sign out" title="Sign out" onClick={()=>canLeave() && onLogout()}><LogOut size={17}/></button>
    </header>
    <nav aria-label="Management">
      <button className="mg-toggle" aria-label={compact?'Expand navigation':'Collapse navigation'}
        title={compact?'Expand navigation':'Collapse navigation'} onClick={()=>setCompact(!compact)}>
        {!compact && <span>Navigation</span>}
        {compact ? <ChevronRight size={17}/> : <ChevronLeft size={17}/>}
      </button>
      {[...new Set(links.map(key=>menu[key][2]))].map(group=>{
        const SectionIcon=sections[group];
        const children=links.filter(key=>menu[key][2]===group);
        const count=children.reduce((sum,key)=>sum+(pending[key]??0),0);
        const label=count ? group+' · '+count+' pending' : group;
        const expanded=!compact && openGroup===group;
        const id='mg-group-'+group.replace(/ /g,'-');
        return <div key={group}>
          <button className="mg-group" aria-expanded={expanded} aria-controls={id} title={label}
            aria-label={label} data-current={menu[page][2]===group}
            onClick={()=>{setCompact(false);setOpenGroup(expanded ? null : group);}}>
            <SectionIcon size={18} aria-hidden="true"/>
            <span>{group}</span>
            {count>0 && <b className="mg-badge" aria-hidden="true">{count}</b>}
            <ChevronDown size={15} aria-hidden="true"/>
          </button>
          <div id={id} className="mg-section" inert={!expanded}>
            <div>
            {children.map(key=>{
              const [title,Icon]=menu[key];
              return <button key={key} aria-current={page===key?'page':undefined} onClick={()=>go(key)}>
                <Icon size={16}/><span>{title}</span>
                {pending[key]>0 && <b className="mg-badge" aria-label={pending[key]+' pending'}>{pending[key]}</b>}
              </button>;
            })}
            </div>
          </div>
        </div>;
      })}
    </nav>
    <main ref={main} tabIndex={-1}>
      <div className="mg-heading">
        <h1>{menu[page][0]}</h1>
        <span role="status">{busy?'Updating…':notice}</span>
        <button aria-label="Refresh records" title="Refresh records" disabled={busy||!dept} onClick={()=>{if(canLeave()){setSnapshot(undefined);void run('load',{});}}}><RefreshCw size={15}/></button>
      </div>
      <p className="mg-disclaimer">Synthetic demo only · Use fictional data. Monitoring alerts are not displayed here.</p>
      {(error || !dept) && <div role="alert">{error || 'No department assigned. Contact your administrator.'}</div>}
      {snapshot && props && links.includes(page) && <div key={dept+page+patientId}>
        {page==='dashboard' ? <Dashboard {...snapshot} stats={stats} go={go}/> :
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
