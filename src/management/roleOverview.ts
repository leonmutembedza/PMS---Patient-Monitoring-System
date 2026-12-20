import type { Row } from './shared';
import { overview } from './dashboard';

export interface Summary {
  title:string;
  page:string;
  rows:Row[];
  value:string;
  attention:boolean;
  caption?:string;
  trend?:number[];
}
export interface Action { label:string; page:string; focus?:string }
export const money=(cents:number)=> (cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'});

export function roleOverview(rows:Row[],role:string,userId:string,pages:string[],now=new Date()){
  const stats=overview(rows,now);
  const of=(kind:string)=>rows.filter(r=>r.kind===kind);
  const today=(date:string)=>new Date(date).toDateString()===now.toDateString();
  const utc=now.toISOString().slice(0,10);
  const month=(r:Row)=>r.at?.slice(0,7)===utc.slice(0,7);
  const sum=(records:Row[])=>records.reduce((n,r)=>n+r.amount,0);
  const cards:Summary[]=[], panels:Summary[]=[], actions:Action[]=[];
  function section(title:string,page:string,list:Row[],value=String(list.length),attention=false) {
    return {title,page,rows:list,value,attention:attention&&list.length>0};
  }
  function quick(label:string,page:string,focus?:string){
    if(pages.includes(page)) actions.push({label,page,focus});
  }
  const register=()=>quick('Register patient','patients','Registration');
  const beds=of('bed');
  const occupied=beds.filter(b=>b.status==='Occupied');
  const occupancy=section('Bed occupancy','beds',occupied,beds.length?
    Math.round(100*occupied.length/beds.length)+'%':'—');
  const available=section('Available beds','beds',stats.beds);
  const appointments=stats.appointments.filter(r=>r.status!=='No show');
  const upcoming=appointments.filter(r=>['Scheduled','Confirmed'].includes(r.status)&&Date.parse(r.start)>=now.getTime());
  const visits=section("Today's appointments",'appointments',appointments);
  const schedule=section('Upcoming appointments','appointments',upcoming);
  const queue=section('Waiting patients','queue',stats.queue);
  const mine=stats.patients.filter(p=>userId && p.assignedStaff?.includes(userId));
  const assigned=new Set(mine.map(p=>p.id));
  const myRecords=(list:Row[])=>list.filter(r=>assigned.has(r.patientId));
  const admissions=stats.encounters.filter(e=>e.status==='Admitted');
  const payments=of('payment');
  const receipts=payments.filter(r=>r.at?.startsWith(utc)&&r.amount!==0);
  const revenue=section('Revenue today · UTC','billing',receipts,money(sum(receipts)));
  const wardCounts=new Map<string,Row>();
  for(const bed of beds){
    const ward=bed.ward||'Unassigned';
    const item=wardCounts.get(ward)??{kind:'ward',name:ward,total:0,occupied:0};
    item.total++;
    if(bed.status==='Occupied') item.occupied++;
    wardCounts.set(ward,item);
  }
  const wards=section('Occupancy by ward','beds',[...wardCounts.values()]);
  const events=of('bedEvent').reverse();
  switch(role){
    case 'ADMIN': {
      const registrations=of('patient');
      const enrolled=of('enrollment');
      const paid=payments.filter(month).filter(r=>r.amount!==0);
      const completed=appointments.filter(r=>r.status==='Completed').length;
      // Daily events, including today. Missing demo creation timestamps do not count as registrations.
      const daily=(list:Row[],field:string,cash=false)=>{
        const points=Array<number>(7).fill(0);
        const day=(date:Date)=>cash?Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()):
          Date.UTC(date.getFullYear(),date.getMonth(),date.getDate());
        for(const row of list){
          const index=6-(day(now)-day(new Date(row[field])))/86400000;
          if(index>=0 && index<7) points[index]+=cash?row.amount:1;
        }
        return points;
      };
      cards.push({...section('Total Patients','patients',registrations),
          caption:stats.patients.length+' active',trend:daily(registrations,'created')},
        {...visits,caption:completed+' completed, '+(appointments.length-completed)+' remaining',
          trend:daily(of('appointment').filter(r=>!['Cancelled','No show'].includes(r.status)),'start')},
        {...section('Course Enrollment','courses',enrolled),caption:enrolled.filter(r=>r.status==='Completed').length+' completed',
          trend:daily(enrolled,'created')},
        {...section('Monthly Revenue','billing',paid,money(sum(paid))),caption:'Receipts less refunds · UTC',
          trend:daily(payments,'at',true)});
      panels.push(wards,section('Operational alerts','inventory',[
        ...stats.inventory,...stats.equipment.filter(r=>r.due<utc)]));
      register(); quick('Book appointment','appointments','Book a visit'); quick('View Users','staff');
      quick('Create invoice','billing','Issue invoice'); quick('Reports','reports');
      break;
    }
    case 'DOCTOR':
    case 'CLINICIAN': {
      const pending=myRecords(stats.laboratory);
      cards.push(section('My patients','patients',mine),visits,
        section('Pending lab tests','laboratory',pending,undefined,true),
        section('My active encounters','encounters',myRecords(stats.encounters)));
      panels.push(schedule,section('Needs attention','encounters',[
        ...of('note').filter(r=>r.actor===userId&&r.status==='Draft'),...pending]));
      quick('Start consultation','encounters','Start consultation'); quick('Find patient','patients','search');
      break;
    }
    case 'NURSE': {
      const due=myRecords(of('prescription')).filter(r=>r.status==='Dispensed');
      cards.push(section('Assigned patients','patients',mine),section('Awaiting administration','prescriptions',due,undefined,true),
        available,section('Active admissions','encounters',admissions));
      panels.push(section('Medication tasks','prescriptions',due),section('Recent bed activity','beds',events));
      quick('Beds & admissions','beds'); quick('Medications','prescriptions');
      break;
    }
    case 'RECEPTIONIST':
      cards.push(visits,queue,section('Checked in today','queue',of('queue').filter(r=>today(r.arrived))),
        section('New registrations','patients',of('patient').filter(r=>today(r.created))));
      panels.push(section('Waiting room','queue',stats.queue),schedule);
      register(); quick('Book appointment','appointments','Book a visit'); quick('Check in','queue','Walk-in check-in');
      break;
    case 'PHARMACIST': {
      const stock=of('batch');
      const low=stock.filter(b=>b.quantity<=b.reorderAt);
      const soon=stock.filter(b=>b.expiry>=utc&&Date.parse(b.expiry)-Date.parse(utc)<=30*86400000);
      cards.push(section('Awaiting dispensing','prescriptions',stats.prescriptions),
        section('Low stock','inventory',low,undefined,true),section('Expiring in 30 days','inventory',soon,undefined,true),
        section('Dispensed today','prescriptions',of('dispense').filter(r=>today(r.at))));
      panels.push(section('Prescription queue','prescriptions',stats.prescriptions),
        section('Stock alerts','inventory',[...new Set([...stats.inventory,...soon])]));
      quick('Dispense medication','prescriptions'); quick('Receive stock','inventory','Receive a new batch');
      break;
    }
    case 'LAB_TECH': {
      const labs=stats.laboratory;
      cards.push(section('Pending requests','laboratory',labs),
        section('Awaiting collection','laboratory',labs.filter(l=>l.status==='Requested')),
        section('Awaiting verification','laboratory',labs.filter(l=>l.status==='Reported'),undefined,true),
        section('Verified today','laboratory',of('result').filter(r=>r.stage==='Verified'&&today(r.at))));
      panels.push(section('Laboratory queue','laboratory',labs),
        section('Recently reported','laboratory',of('result').filter(r=>r.stage==='Reported').reverse()));
      quick('View requests','laboratory'); quick('Record result','laboratory','Report result or amend a verified result');
      break;
    }
    case 'ACCOUNTANT': {
      const expenses=of('expense').filter(month);
      const paid=payments.filter(month);
      const days=new Map<string,number>();
      for(const row of paid) days.set(row.at.slice(0,10),(days.get(row.at.slice(0,10))??0)+row.amount);
      cards.push(revenue,section('Outstanding invoices','billing',stats.billing,money(stats.balance),true),
        section('Monthly expenses · UTC','expenses',expenses,money(sum(expenses))),
        section('Net cash flow · UTC','reports',[...paid,...expenses],money(sum(paid)-sum(expenses))));
      panels.push(section('Daily receipts · UTC','reports',[...days].sort().reverse().map(([name,amount])=>({kind:'day',name,amount}))),
        section('Outstanding payments','billing',stats.billing));
      quick('Create invoice','billing','Issue invoice'); quick('Record payment','billing','Record transaction');
      break;
    }
    case 'COORDINATOR':
      cards.push(occupancy,available,queue,section('Awaiting cleaning','beds',beds.filter(r=>r.status==='Cleaning'),undefined,true));
      panels.push(wards,section('Queue activity','queue',of('queue').reverse()));
      quick('Manage beds','beds'); quick('Waiting room','queue');
      break;
  }
  const allowed=(item:Summary)=>pages.includes(item.page);
  return {cards:cards.filter(allowed),panels:panels.filter(allowed),actions};
}
