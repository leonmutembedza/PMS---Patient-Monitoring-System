import { useEffect, useState } from 'react';
import { GraduationCap, History, Hospital, ArrowLeft, ArrowUpRight, Bed, CalendarDays, ChevronRight, ClipboardList, Clock, FlaskConical, Package, Pill, Receipt, Users, Wallet, ChartColumn, type LucideIcon } from 'lucide-react';
import { staffRoles } from '../components/AdminPanel';
import type { Row } from './shared';
import { money, roleOverview, type Summary, type Action } from './roleOverview';

const icons:Record<string,LucideIcon>={courses:GraduationCap,staff:Hospital,patients:Users,appointments:CalendarDays,beds:Bed,queue:Clock,
  laboratory:FlaskConical,inventory:Package,prescriptions:Pill,billing:Receipt,expenses:Wallet,reports:ChartColumn,encounters:ClipboardList};

interface Props {
  rows:Row[];
  activity?:Row[];
  staff?:Row[];
  canManage?:boolean;
  pages:string[];
  role:string;
  userId:string;
  displayName:string;
  department:string;
  navigate:(action:Action,record?:Row)=>void;
}

function describe(r:Row){
  switch(r.kind){
    case 'ward': return r.occupied+' / '+r.total+' occupied';
    case 'payment': case 'expense': case 'day': return money(r.amount);
    case 'dispense': return 'Dispensed';
    case 'invoice': return money(r.total-r.paid)+' due';
    case 'appointment': return new Date(r.start).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+' · '+r.status;
    case 'batch': return r.quantity+' left · Expires '+r.expiry;
    case 'loan': return 'Overdue · '+r.due;
    case 'queue': return '#'+r.number+' · '+r.status;
    case 'result': return r.stage;
    case 'note': return 'Unsigned note';
    case 'enrollment': return r.learner+' · '+r.status;
    case 'patient': return r.mrn;
    default: return r.status;
  }
}

function Trend({values,page}:{values:number[];page:string}){
  const max=Math.max(0,...values);
  const min=Math.min(0,...values);
  const y=(v:number)=>36-32*(v-min)/(max-min||1);
  const points=values.map((v,i)=>i*30+','+y(v)).join(' ');
  const names:Record<string,string>={patients:'Registrations',appointments:'Appointments',courses:'Enrollments',billing:'Net receipts (UTC)'};
  const label=names[page]+' over seven days ending today: '+values.map(v=>page==='billing'?money(v):v).join(', ');
  return <svg className="mg-trend" role="img" aria-label={label} viewBox="0 0 180 40" preserveAspectRatio="none">
    <title>{label}</title>
    <polygon points={'0,'+y(0)+' '+points+' 180,'+y(0)} fill="currentColor" opacity=".14"/>
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke"/>
  </svg>;
}

export function Dashboard({rows,pages,role,userId,displayName,department,navigate,activity=[],staff=[],canManage=false}:Props){
  const [now,setNow]=useState(()=>new Date());
  const [detail,setDetail]=useState('');
  useEffect(()=>{
    const timer=setInterval(()=>setNow(new Date()),60000);
    return ()=>clearInterval(timer);
  },[]);
  const {cards,panels,actions}=roleOverview(rows,role,userId,pages,now);
  const names=new Map(rows.filter(r=>r.kind==='patient').map(r=>[r.id,r.name]));
  const selected=[...cards,...panels].find(c=>c.title===detail);
  const recent=activity.filter(r=>r.action!=='load').slice(0,5);
  const greeting=now.getHours()<12?'morning':now.getHours()<18?'afternoon':'evening';
  const date=now.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  function list(item:Summary,full=false){
    const shown=full?item.rows:item.rows.slice(0,5);
    const largestDay=shown.reduce((max,d)=>d.kind==='day'?Math.max(max,Math.abs(d.amount)):max,1);
    return <section className="mg-card mg-worklist" key={item.title}>
      <div className="mg-list-heading">
        <h3>{item.title}</h3>
        {full ? <button onClick={()=>navigate({page:item.page,label:item.title})}>Open workspace <ArrowUpRight size={14}/></button>
          : item.rows.length>5 && <button onClick={()=>setDetail(item.title)}>View all ({item.rows.length})</button>}
      </div>
      {!shown.length && <p>{item.value==='—'?'No beds configured.':'No matching records.'}</p>}
      {shown.map((r,i)=>{
        const page=({loan:'equipment',lab:'laboratory',note:'encounters'} as Record<string,string>)[r.kind]??item.page;
        const patient=names.get(r.patientId);
        const title=patient||r.name||r.serial||r.service||r.description||r.reference||r.kind;
        const subtitle=patient && (r.name||r.service||r.category||r.reason);
        return <button key={r.id??i} className="mg-record" disabled={!pages.includes(page)}
          onClick={()=>navigate({page,label:item.title},r)}>
          <span>{title}{subtitle && <small>{subtitle}</small>}
            {r.kind==='ward' && <progress aria-label={r.name+' occupied beds'} value={r.occupied} max={r.total}/>}
            {r.kind==='day' && <progress aria-label={r.name+' absolute receipts'} value={Math.abs(r.amount)}
              max={largestDay}/>}
          </span>
          <span>{describe(r)}</span><ChevronRight size={15}/>
        </button>;
      })}
    </section>;
  }
  if(selected) return <><button onClick={()=>setDetail('')}><ArrowLeft size={16}/>Back to overview</button>{list(selected,true)}</>;
  return <section className="mg-overview">
    <div className="mg-welcome">
      <p>Good {greeting}, {displayName} · {staffRoles[role]} · {department} · {date}</p>
    </div>
    {!cards.length && <p>No overview available for this role.</p>}
    <div className="mg-metrics">
      {cards.map(card=>{
        const Icon=icons[card.page];
        return <button key={card.title} data-attention={card.attention} onClick={()=>setDetail(card.title)}>
          <span className="mg-symbol"><Icon size={18}/>{card.title}</span>
          <span className="mg-stat"><strong>{card.value}</strong>
            <small>{card.caption??(card.title==='Bed occupancy' && card.value!=='—'?card.rows.length+' occupied':'View details')}</small>
          </span>
          {card.trend && <Trend values={card.trend} page={card.page}/>}
        </button>;
      })}
    </div>
    <div className="mg-grid">
      {pages.includes('history') && <section className="mg-card">
        <div className="mg-list-heading"><h3>Recent Activity</h3>
          <button onClick={()=>navigate({label:'Activity',page:'history'})}>View All <ArrowUpRight size={14}/></button>
        </div>
        {!recent.length && <p>No changes recorded in this department yet.</p>}
        {recent.map(r=><div className="mg-event" key={r.version}>
          <History size={17}/><div>{staff.find(u=>u.user_id===r.actor)?.display_name??'Department member'}
            <small>{new Date(r.time).toLocaleString()}</small></div>
          <span>{r.action.replace('.', ' · ').replace(/([a-z])([A-Z])/g,'$1 $2')}</span>
        </div>)}
      </section>}
      <section className="mg-card mg-quick">
        <h3>Quick Actions</h3>
        {actions.map(a=>{
          const Icon=icons[a.page];
          return <button key={a.label} onClick={()=>navigate(a)}><Icon size={17}/>{a.label}<ChevronRight size={15}/></button>;
        })}
        {canManage && <button onClick={()=>navigate({label:'Settings',page:'settings'})}><Hospital size={17}/>Manage accounts<ChevronRight size={15}/></button>}
      </section>
      {panels.map(panel=>list(panel))}
    </div>
  </section>;
}
