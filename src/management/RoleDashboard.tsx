import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, Bed, CalendarDays, ChevronRight, ClipboardList, Clock, FlaskConical, Package, Pill, Receipt, Users, Wallet, ChartColumn, type LucideIcon } from 'lucide-react';
import { staffRoles } from '../components/AdminPanel';
import type { Row } from './shared';
import { money, roleOverview, type Summary, type Action } from './roleOverview';

const icons:Record<string,LucideIcon>={patients:Users,appointments:CalendarDays,beds:Bed,queue:Clock,
  laboratory:FlaskConical,inventory:Package,prescriptions:Pill,billing:Receipt,expenses:Wallet,reports:ChartColumn,encounters:ClipboardList};

interface Props {
  rows:Row[];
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
    case 'patient': return r.mrn;
    default: return r.status;
  }
}

export function Dashboard({rows,pages,role,userId,displayName,department,navigate}:Props){
  const [now,setNow]=useState(()=>new Date());
  const [detail,setDetail]=useState('');
  useEffect(()=>{
    const timer=setInterval(()=>setNow(new Date()),60000);
    return ()=>clearInterval(timer);
  },[]);
  const {cards,panels,actions}=roleOverview(rows,role,userId,pages,now);
  const names=new Map(rows.filter(r=>r.kind==='patient').map(r=>[r.id,r.name]));
  const selected=[...cards,...panels].find(c=>c.title===detail);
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
      <div><h2>Good {greeting}, {displayName}</h2><p>{staffRoles[role]} · {department} · {date}</p></div>
      <div className="mg-actions">{actions.map(a=><button key={a.label} onClick={()=>navigate(a)}>{a.label}<ArrowUpRight size={14}/></button>)}</div>
    </div>
    {!cards.length && <p>No overview available for this role.</p>}
    <div className="mg-metrics">
      {cards.map(card=>{
        const Icon=icons[card.page];
        return <button key={card.title} data-attention={card.attention} onClick={()=>setDetail(card.title)}>
          <span className="mg-symbol"><Icon size={26}/></span>
          <span className="mg-stat"><strong>{card.value}</strong>{card.title}
            {card.title==='Bed occupancy' && card.value!=='—' && <small>{card.rows.length} occupied</small>}
          </span>
          <ArrowUpRight size={19}/>
        </button>;
      })}
    </div>
    <div className="mg-grid">{panels.map(panel=>list(panel))}</div>
  </section>;
}
