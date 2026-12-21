import {useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CalendarDays,Users,RefreshCw} from 'lucide-react';
import {Care} from './management/Care';
import type {Row} from './management/shared';
import {usePreferences} from './management/Settings';
import './index.css';
import './management/management.css';
import './pilot.css';

type Session={username:string;role:'RECEPTIONIST'|'CLINICIAN';departments:string[]};
type Snapshot={rows:Row[];version:number};
class SignedOut extends Error {}
async function request<T>(body:Row):Promise<T>{
  const response=await fetch('/api/command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(response.status===401)throw new SignedOut();
  if(!response.ok)throw Error(await response.text());
  return response.json();
}

function Pilot(){
  const [user,setUser]=useState<Session>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    request<Session>({action:'session'}).then(setUser).catch(e=>{
      if(!(e instanceof SignedOut))setError('PMS service unavailable');
    }).finally(()=>setBusy(false));
  },[]);
  if(user)return <Workspace user={user} clear={()=>setUser(undefined)}/>;
  return <main className="pilot-login">
    <form onSubmit={async e=>{
      e.preventDefault();
      const data=Object.fromEntries(new FormData(e.currentTarget));
      setBusy(true);setError('');
      try{setUser(await request<Session>({action:'login',...data}));}
      catch(e){setError(String(e));}finally{setBusy(false);}
    }}>
      <strong>PMS · Browser pilot</strong><h1>Sign in</h1>
      <p>Local testing · Fictional records only</p>
      <label>Username<input name="username" required autoComplete="username"/></label>
      <label>Password<input name="password" type="password" required autoComplete="current-password"/></label>
      {error&&<p role="alert">{error}</p>}
      <button disabled={busy}>Sign in</button>
    </form>
  </main>;
}

function Workspace({user,clear}:{user:Session;clear:()=>void}){
  const [department,choose]=useState(user.departments[0]);
  const [page,show]=useState('patients');
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const {style}=usePreferences(user.username);
  async function run(action:string,data:Row={}){
    if(busy)return false;
    setBusy(true);setError('');
    try{
      const result=await request<Snapshot>({action,data,department,version:snapshot?.version});
      if(action==='logout')clear();else setSnapshot(result);
      return true;
    }catch(e){
      if(e instanceof SignedOut)clear();else setError(String(e));
      return false;
    }finally{setBusy(false);}
  }
  useEffect(()=>{void run('load');},[department]);
  const leave=()=>!document.querySelector('form[data-dirty=yes]')||confirm('Discard unsaved changes?');
  return <div className="management pilot" style={style}>
    <header>
      <strong>PMS · Browser pilot</strong>
      {user.departments.map(d=><button key={d} disabled={busy} aria-pressed={department===d}
        onClick={()=>{if(d!==department&&leave()){setSnapshot(undefined);choose(d);}}}>{d}</button>)}
      <span>{user.username} · {user.role}</span>
      <button disabled={busy} onClick={()=>leave()&&run('logout')}>Sign out</button>
    </header>
    <nav aria-label="Management">
      <button data-active={page==='patients'} disabled={busy} onClick={()=>page!=='patients'&&leave()&&show('patients')}><Users size={18}/>Patients</button>
      <button data-active={page==='appointments'} disabled={busy} onClick={()=>page!=='appointments'&&leave()&&show('appointments')}><CalendarDays size={18}/>Appointments</button>
    </nav>
    <main>
      <div className="mg-list-heading"><h2>{page==='patients'?'Patients':'Appointments'}</h2>
        <button disabled={busy} onClick={()=>run('load')}><RefreshCw size={15}/> Refresh</button></div>
      <p>Synthetic data only · {user.role==='CLINICIAN'?'Read only':'Reception'} · {department}</p>
      {error&&<div role="alert">{error}</div>}
      {snapshot&&<Care key={department+page} pilot page={page} department={department} rows={snapshot.rows}
        role={user.role} run={run} monitorPatients={{}}/>}
    </main>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Pilot/>);
