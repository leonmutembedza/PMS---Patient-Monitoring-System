// Run after npm run build. A fresh headless browser profile sees synthetic IPC only.
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

async function smoke() {
  const wait = () => new Promise(resolve => setTimeout(resolve, 50));
  const find = text => Array.from(document.querySelectorAll('button')).find(b => !b.closest('[inert],dialog:not([open])') && b.textContent.includes(text));
  async function check(condition, message) {
    for(let i=0;i<30;i++) {
      if(condition()) return;
      await wait();
    }
    throw Error(message);
  }
  const at=(h,m=0)=>{const date=new Date();date.setHours(h,m,0,0);return date.toISOString();};
  const bookings=[{kind:'appointment',id:'a',patientId:'p',provider:'Demo provider',status:'Scheduled',start:at(9)}];
  const myShifts=[];
  const invoices=[];
  let directory=[{id:'ICU',name:'Intensive Care Unit'},{id:'ED',name:'Emergency Department'}];
  window.__TAURI_INTERNALS__ = {
    async invoke(command,args) {
      if(command==='list_departments') return directory;
      if(command==='list_users'||command==='list_device_profiles') return [];
      if(command==='add_device_profile') return [{...args.profile,id:'profile'}];
      if(command==='delete_device_profile') return [];
      if(command==='add_department') return directory=[...directory,args];
      if(command==='delete_department') return directory=directory.filter(d=>d.id!==args.id);
      if(command==='get_current_user') return {
        session_id:'test', expires_at:Date.now()/1000+3600, display_name:'Test admin',
        roles:['ADMIN'], departments:['ICU','ED'], permissions:['management:read','monitoring:read','administration:manage'],
      };
      if(command==='management_command'&&args.action==='appointments.book') {
        const insured=args.data.start===at(10);
        if((!insured&&args.data.start!==at(9,30))||args.data.patientId!=='p'||args.data.provider!=='Demo provider')
          throw Error('Incorrect booking data');
        const payment=args.data.payment;
        if(insured){
          if(payment?.method!=='Medical insurance'||payment.policy!=='TEST-1'||payment.insurer!=='Demo plan'||payment.amountUsd!=='20')
            throw Error('Incorrect insurance claim');
          invoices.push({kind:'invoice',id:'claim',appointmentId:'insured',patientId:'p',total:2000,paid:0,method:'Medical insurance',claim:'Submitted'});
        }else{
          if(payment?.method!=='Cash'||payment.amountUsd!=='15.25'||payment.received!==true)throw Error('Incorrect booking receipt');
          invoices.push({kind:'invoice',id:'cash',appointmentId:'booked',patientId:'p',total:1525,paid:1525,method:'Cash'});
        }
        bookings.push({...args.data,id:insured?'insured':'booked',status:'Scheduled',kind:'appointment'});
      }
      if(command==='management_command'&&args.action==='appointments.payment'){
        if(args.data.appointmentId!=='a'||args.data.method!=='PesePay'||args.data.amountUsd!=='12')throw Error('Wrong payment request');
        invoices.push({kind:'invoice',id:'online',appointmentId:'a',patientId:'p',total:1200,paid:0,method:'PesePay',checkoutStatus:'Ready'});
      }
      if(command==='management_command'&&args.action==='appointments.checkout'){
        const invoice=invoices.find(i=>i.id===args.data.invoiceId);
        if(args.data.checkOnly){
          if(!invoice.checkoutLocked)throw Error('No pending checkout');
          Object.assign(invoice,{checkoutLocked:false,checkoutStatus:'SUCCESS',paid:1200});
        }else Object.assign(invoice,{checkoutLocked:true,checkoutStatus:'PENDING'});
      }
      if(command==='management_command'&&args.action==='clock.in')myShifts.push({kind:'shift',name:'Test admin',status:'Present',arrival:at(8)});
      if(command==='management_command'&&args.action==='clock.out')Object.assign(myShifts[0],{status:'Complete',departure:at(16,30)});
      if(command==='management_command') return {
        myShifts,
        gatewayConfigured:true,
        version:0,role:'ADMIN',monitorPatients:{},activity:[],checkpoints:[],staff:[],
        pages:['patients','appointments','queue','encounters','beds','prescriptions','laboratory','inventory','equipment','billing','expenses','reports','staff','history','courses','tasks','reminders'],
        rows:[{id:'p',kind:'patient',name:'Demo patient',mrn:'DEMO-1',status:'Active',insurance:'Demo plan',policy:'TEST-1'},
          ...myShifts,...bookings,...invoices,{kind:'availability',id:'hours',provider:'Demo provider',start:at(9),end:at(11)},
          {kind:'invoice',id:'inv',patientId:'p',total:100,paid:0},
          {id:'r',kind:'result',labId:'l',patientId:'p',at:'2026-01-03T11:00:00Z',name:'Example',value:'7',units:'units',stage:'Reported'}],
      };
      throw Error('Unexpected IPC '+command);
    }
  };
  await check(()=>find('Open monitoring') && find('Open management'), 'Workspace selector missing');
  find('Open management').click();
  await check(()=>find('Total Patients'),'Dashboard missing');
  if(document.querySelectorAll('.mg-metrics button').length!==4 || document.querySelectorAll('.mg-worklist').length!==2)
    throw Error('Dashboard density');
  document.querySelector('[aria-label="My time clock"]').click();
  find('Clock in').click();
  await check(()=>find('Clock out')?.matches(':enabled'),'Clock in');
  find('Clock out').click();
  await check(()=>document.querySelector('.mg-clock')?.textContent.includes('8h 30m'),'Shift duration');
  document.querySelector('[aria-label="Close time clock"]').click();
  find('Total Patients').click();
  await check(()=>find('Demo patient'),'Patient drill-down');
  find('Back to overview').click();
  await check(()=>find('Register patient'),'Patient shortcut');
  find('Register patient').click();
  await check(()=>document.activeElement?.name==='name','Registration form focus');
  find('Dashboard').click();
  await check(()=>find('Total Patients'),'Return to dashboard');
  find('Settings').click();
  await check(()=>find('Ocean'),'Personal settings');
  const root=document.querySelector('.management');
  find('Ocean').click();
  await check(()=>root.style.getPropertyValue('--primary')==='#1564ce','Palette applies');
  const styleKey=Object.keys(localStorage).find(key=>key.startsWith('pms-management-style-v1:'));
  if(JSON.parse(localStorage.getItem(styleKey)).accent!=='#1564ce')throw Error('Style persistence');
  find('Workspace').click();
  await check(()=>find('Compact'),'Workspace settings');
  find('Compact').click();
  await check(()=>root.dataset.density==='Compact','Compact mode');
  find('Reset all styles').click();
  await check(()=>root.dataset.density==='Comfortable'&&root.style.getPropertyValue('--primary')==='#d00924','Reset styles');
  find('Administration').click();
  await check(()=>find('Governance') && find('Add staff'),'Governance');
  find('Department Management').click();
  await check(()=>find('Add department'),'Department Management');
  document.querySelector('input[name=id]').value='ORTHO';
  document.querySelector('input[name=name]').value='Orthopedics';
  find('Add department').click();
  const ortho=()=>document.querySelector('.management button[value=ORTHO]');
  await check(()=>ortho()?.textContent==='Orthopedics','Department added');
  document.querySelector('[aria-label="Delete Orthopedics"]').click();
  await check(()=>find('Confirm deletion'),'Deletion confirmation');
  find('Confirm deletion').click();
  await check(()=>!ortho(),'Department removed');
  find('Connectivity').click();
  await check(()=>find('Connectivity').getAttribute('aria-current')==='page','Connectivity');
  await check(()=>find('Save profile')?.matches(':enabled'),'Profile form');
  document.querySelector('select[name=department]').value='ICU';
  document.querySelector('input[name=device]').value='Demo device';
  document.querySelector('input[name=host]').value='gateway.example';
  document.querySelector('input[name=port]').value='443';
  find('Save profile').click();
  const removeProfile=()=>document.querySelector('[aria-label="Delete profile Demo device"]');
  await check(()=>removeProfile() && document.body.textContent.includes('Offline'),'Offline profile');
  removeProfile().click();
  await check(()=>find('Confirm deletion'),'Profile deletion confirmation');
  find('Confirm deletion').click();
  await check(()=>!removeProfile(),'Profile deleted');
  find('Back to PMS').click();
  await check(()=>!find('Governance'),'Settings closed');
  for(const theme of ['dark','glass','light']) {
    document.querySelector('[aria-label^="Appearance:"]').click();
    await check(()=>localStorage.getItem('pms-theme')===theme,'Theme '+theme);
  }
  const byLabel=label=>document.querySelector('[aria-label="'+label+'"]');
  const pages = Array.from(document.querySelectorAll('.management nav button[data-page]:not([data-view])'))
    .filter(b=>b.dataset.page!=='settings');
  if(pages.length!==18) throw Error('Missing destinations '+pages.length);
  const badge=document.querySelector('[data-page="billing"] .mg-badge');
  if(badge?.textContent!=='1') throw Error('Finance notification');
  const search=document.querySelector('[aria-label="Search management"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'DEMO-1');
  search.dispatchEvent(new Event('input',{bubbles:true}));
  await check(()=>find('Demo patient'),'Global search');
  find('Demo patient').click();
  await check(()=>find('Timeline'),'Chart navigation');
  find('Timeline').click();
  await check(()=>document.body.textContent.includes('2026-01-03T11:00:00Z') &&
    document.body.textContent.includes('Example · 7 · units · Reported'),'Timeline');
  for(const section of ['Appointments','Patients','Medical Record']){
    const toggle=byLabel(section);
    toggle.click();
    await check(()=>toggle.getAttribute('aria-expanded')==='true' &&
      document.querySelectorAll('.management nav button[aria-expanded=true]').length===1,'Exclusive navigation '+section);
  }
  byLabel('Medical Record').click();
  await check(()=>!document.querySelector('.management nav button[aria-expanded=true]'),'Collapse active section');
  for(const button of pages) {
    const title=button.dataset.page;
    const parent=button.closest('.mg-subnav');
    if(parent?.inert) {
      parent.previousElementSibling.click();
      await check(()=>!parent.inert,'Expand '+title);
    }
    button.click();
    await check(()=>document.querySelector('main h1')&&button.getAttribute('aria-current')==='page','Navigation '+title);
    if(document.documentElement.scrollWidth>innerWidth) throw Error('Overflow '+title);
    if(title==='appointments') {
      const inMain=text=>Array.from(document.querySelectorAll('main button')).find(b=>(b.querySelector('.mg-full')??b).textContent.trim()===text);
      const event=()=>document.querySelector('.mg-calendar .mg-visit');
      await check(()=>document.querySelectorAll('.mg-calendar button').length===42&&event()?.textContent.includes('Demo patient'),'Month visits');
      byLabel('Next month').click();
      await check(()=>byLabel('Agenda start').value.endsWith('-01'),'Next month');
      byLabel('Previous month').click();
      await check(()=>event(),'Calendar restored');
      event().closest('button').click();
      await check(()=>inMain('Day')?.getAttribute('aria-pressed')==='true'&&inMain('Check in'),'Day agenda');
      inMain('Week').click();
      await check(()=>document.querySelectorAll('.mg-calendar button').length===7&&event(),'Week visits');
      inMain('Awaiting confirmation').click();
      await check(()=>!byLabel('Agenda start')&&inMain('Confirm'),'Pending appointments');
      inMain('Book appointment').click();
      await check(()=>byLabel('Patient'),'Booking');
      byLabel('Patient').click();
      await check(()=>document.querySelector('dialog[open] button[value=p]'),'Patient picker');
      const input=byLabel('Search Patient');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'DEMO-1');
      input.dispatchEvent(new Event('input',{bubbles:true}));
      await wait();
      document.querySelector('dialog[open] button[value=p]').click();
      await check(()=>inMain('09:30')&&!inMain('09:00'),'Available slots');
      inMain('09:30').click();
      await check(()=>inMain('Book visit')?.matches(':enabled'),'Slot selected');
      const method=value=>document.querySelector('input[name=method][value="'+value+'"]');
      const setFee=amount=>{
        const fee=document.querySelector('input[name=fee]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(fee,amount);
        fee.dispatchEvent(new Event('input',{bubbles:true}));
      };
      if(!method('Later').checked)throw Error('Booking must allow deferred payment');
      method('Medical insurance').click();
      await check(()=>document.querySelector('input[name=insurer]')?.required&&document.querySelector('input[name=policy]')?.required,'Claim fields');
      method('Cash').click();
      await check(()=>document.querySelector('input[name=received]')?.required,'Cash confirmation');
      setFee('15.25');
      await wait();
      document.querySelector('input[name=received]').click();
      inMain('Book visit').click();
      await check(()=>document.querySelectorAll('main .mg-table tbody tr').length===2,'Saved appointment');
      await check(()=>document.body.textContent.includes('Paid · Cash'),'Cash receipt');
      inMain('Payment').click();
      await check(()=>method('PesePay'),'Payment panel');
      method('PesePay').click();
      await check(()=>document.querySelector('input[name=fee]'),'PesePay amount');
      setFee('12');
      await wait();
      inMain('Save payment details').click();
      await check(()=>inMain('Open PesePay checkout')?.matches(':enabled'),'Checkout ready');
      inMain('Open PesePay checkout').click();
      await check(()=>inMain('Check status')?.matches(':enabled'),'Pending checkout');
      inMain('Check status').click();
      await check(()=>document.body.textContent.includes('Paid · PesePay'),'Payment verified');
      await check(()=>inMain('Close')?.matches(':enabled'),'Payment close enabled');
      inMain('Close').click();
      await check(()=>inMain('Month'),'Back to paid agenda');
      inMain('Month').click();
      await check(()=>document.querySelectorAll('.mg-visit').length===2,'Booked visit on calendar');
      document.querySelector('[data-view="Provider availability"]').click();
      await check(()=>document.querySelector('[data-form="Provider availability"]'),'Provider schedule');
      document.querySelector('[data-view="List"]').click();
      await check(()=>inMain('List')?.getAttribute('aria-pressed')==='true','List');
      inMain('Reschedule').click();
      await check(()=>inMain('09:00')&&!inMain('09:30'),'Reschedule excludes occupied time');
      inMain('Close').click();
      await check(()=>event(),'Close booking');
      event().closest('button').click();
      await check(()=>inMain('Day')?.getAttribute('aria-pressed')==='true','Day for insured booking');
      inMain('Book appointment').click();
      await check(()=>byLabel('Patient'),'Second booking');
      byLabel('Patient').click();
      await check(()=>document.querySelector('dialog[open] button[value=p]'),'Insurance picker');
      document.querySelector('dialog[open] button[value=p]').click();
      await check(()=>inMain('10:00'),'Insurance slot');
      inMain('10:00').click();
      method('Medical insurance').click();
      await check(()=>document.querySelector('input[name=policy]')?.value==='TEST-1','Insurance prefill');
      setFee('20');
      await wait();
      inMain('Book visit').click();
      await check(()=>document.querySelector('main .mg-table')?.textContent.includes('Claim submitted · USD 20.00')
        &&byLabel('Refresh records').matches(':enabled')&&!document.querySelector('.management form[data-dirty=yes]'),
        'Submitted claim stays unpaid');
    }
  }
  document.querySelector('[aria-label="Collapse navigation"]').click();
  await check(()=>document.querySelector('[data-compact=true]'),'Compact navigation');
  pages[0].click();
  await check(()=>find('Total Patients'),'Compact navigation to dashboard');
  document.querySelector('[aria-label="Expand navigation"]').click();
  await check(()=>document.querySelector('[data-compact=false]'),'Expand navigation');
  byLabel('Switch workspace').click();
  await check(()=>find('Open monitoring') && find('Open management'),'Switch failed');
  document.body.dataset.result='passed';
}

const index=readFileSync('dist/index.html','utf8').replace(/<link[^>]*https:[^>]*>/gs,'')
  .replace('<div id="root"></div>', '<div id="root"></div><script>('+smoke.toString()+')().catch(e=>document.body.dataset.result=e.stack||e.message).finally(()=>fetch("/result/"+encodeURIComponent(document.body.dataset.result)))</script>');
let result;
const server=createServer((req,res)=>{
  const path=req.url;
  if(path.startsWith('/result/')) {result=decodeURIComponent(path.slice(8));return res.end();}
  if(path==='/') {res.setHeader('content-type','text/html; charset=utf-8');return res.end(index);}
  if(!/^\/assets\/index-[\w-]+\.(js|css)$/.test(path)) { res.writeHead(404); return res.end(); }
  res.setHeader('content-type',path.endsWith('.js')?'text/javascript':'text/css');
  res.end(readFileSync('dist'+path));
});
const profile=mkdtempSync(join(tmpdir(),'pms-test-'));
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=process.env.PMS_BROWSER || (process.platform==='win32' ?
    join(process.env.ProgramFiles,'Google','Chrome','Application','chrome.exe'):'chromium');
  const {stderr}=await promisify(execFile)(browser,[
    '--headless=new','--no-first-run','--disable-background-networking','--user-data-dir='+profile,
    '--virtual-time-budget=12000','--window-size=1280,800','--dump-dom','http://127.0.0.1:'+server.address().port
  ],{timeout:45000,windowsHide:true});
  if(result!=='passed') throw Error(result||'No browser test result: '+stderr.slice(-500));
  console.log('Selector, 18 destinations, shared theme cycle and workspace return passed.');
} finally {
  server.close();
  if(dirname(resolve(profile))===resolve(tmpdir()) && basename(profile).startsWith('pms-test-'))
    rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
