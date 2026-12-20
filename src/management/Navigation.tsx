import { useState, useEffect } from 'react';
import { Bed, CalendarDays, GraduationCap, Bell, ListChecks, ClipboardList, Clock, FileText, FlaskConical, HeartPulse, History, Hospital, LayoutDashboard, Package, Pill, Receipt, Settings, Users, Wallet, ChevronDown, ChevronRight, CalendarPlus, List, UserPlus, CalendarClock, Boxes, X, type LucideIcon } from 'lucide-react';

export const menu:Record<string,[string,LucideIcon]>={
  dashboard:['Dashboard',LayoutDashboard],
  appointments:['Appointments',CalendarDays],
  patients:['Patients',Users],
  queue:['Waiting room',Clock],
  beds:['Beds & wards',Bed],
  encounters:['Consultations',ClipboardList],
  prescriptions:['Prescriptions',Pill],
  laboratory:['Laboratory',FlaskConical],
  reminders:['Appointment reminders',Bell],
  tasks:['Tasks',ListChecks],
  staff:['Staff',Hospital],
  courses:['Courses',GraduationCap],
  inventory:['Inventory',Package],
  equipment:['Equipment',HeartPulse],
  billing:['Billing',Receipt],
  expenses:['Expenses',Wallet],
  reports:['Reports',FileText],
  history:['Activity',History],
  settings:['Settings',Settings],
};

type Destination=[page:string, label?:string, focus?:string, icon?:LucideIcon];
const sections:[string,LucideIcon,Destination[]][]=[
  ['Dashboard',LayoutDashboard,[['dashboard']]],
  ['Appointments',CalendarDays,[
    ['appointments','Calendar'],['appointments','Book appointment','Book a visit',CalendarPlus],
    ['appointments','Requested appointments','Pending',Clock],['appointments','List','List',List],
    ['appointments','Set schedule','Provider availability',CalendarClock],['reminders'],
  ]],
  ['Patients',Users,[['patients','Patient directory'],['patients','Out Patients','Open',Users],
    ['patients','In Patients','Admitted',Bed],['patients','Register patient','Registration',UserPlus],
    ['queue'],['beds']]],
  ['Medical Record',ClipboardList,[['encounters'],['prescriptions'],['laboratory']]],
  ['Tasks',ListChecks,[['tasks']]],
  ['Staff',Hospital,[['staff','Staff & shifts'],['courses']]],
  ['Inventory & assets',Boxes,[['inventory'],['equipment']]],
  ['Finance',Wallet,[['billing'],['expenses']]],
  ['Reports',FileText,[['reports']]],
  ['Activity',History,[['history']]],
  ['Settings',Settings,[['settings']]],
];

export function Navigation({links,page,focus,pending,name,role,compact,expand,close,go}:{
  links:string[]; page:string; focus:string; pending:Record<string,number>; name:string; role:string;
  compact:boolean; expand:()=>void; close:()=>void; go:(page:string,id?:string,focus?:string)=>void;
}) {
  const active=sections.find(([, ,items])=>items.some(([key])=>page===key))?.[0];
  const [opened,setOpen]=useState<string[]>([]);
  useEffect(()=>{
    if(active) setOpen(old=>old.includes(active)?old:[...old,active]);
  },[active,page,focus]);
  const initials=name.split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase();
  return <nav aria-label="Management">
    <div className="mg-profile">
      <b>{initials}</b><span>{name}<small>{role.toLowerCase()}</small></span>
      <button className="mg-mobile" aria-label="Close navigation" onClick={close}><X size={17}/></button>
    </div>
    {sections.map(([title,Icon,items])=>{
      const visible=items.filter(([key,,target])=>links.includes(key)&&
        (target!=='Open'&&target!=='Admitted'||links.includes('encounters')));
      if(!visible.length) return null;
      const group=items.length>1;
      const open=group&&!compact&&opened.includes(title);
      const count=[...new Set(visible.map(([key])=>key))].reduce((n,key)=>n+(pending[key]??0),0);
      const current=visible.find(([key,,target])=>key===page&&target===focus)??visible.find(([key])=>key===page);
      return <div key={title}>
        <button title={title} aria-label={title} data-active={active===title}
          aria-expanded={group?open:undefined} data-page={group?undefined:visible[0][0]}
          aria-current={!group&&current?'page':undefined} onClick={()=>{
            if(!group) return go(visible[0][0]);
            expand();
            setOpen(old=>open?old.filter(item=>item!==title):[...new Set([...old,title])]);
          }}>
          <i><Icon size={18}/></i><span>{title}</span>
          {count>0&&<b className="mg-badge" aria-label={count+' pending'}>{count}</b>}
          {group&&<ChevronDown className="mg-chevron" size={15}/>}
        </button>
        {group&&<div className="mg-subnav" data-open={open} inert={!open}>
          <div>{visible.map(item=>{
            const [key,label,target,Symbol=menu[key][1]]=item;
            return <button key={key+target} data-page={key} data-view={target}
              aria-current={current===item?'page':undefined} onClick={()=>go(key,'',target)}>
              {current===item?<ChevronRight size={15}/>:<Symbol size={15}/>}{label??menu[key][0]}
              {!target&&pending[key]>0&&<b className="mg-badge">{pending[key]}</b>}
            </button>;
          })}</div>
        </div>}
      </div>;
    })}
  </nav>;
}
