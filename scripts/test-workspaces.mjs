// Run after npm run build. A fresh headless browser profile sees synthetic IPC only.
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

async function smoke() {
  const wait = () => new Promise(resolve => setTimeout(resolve, 50));
  const find = text => Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes(text));
  async function check(condition, message) {
    for(let i=0;i<30;i++) {
      if(condition()) return;
      await wait();
    }
    throw Error(message);
  }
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
      if(command==='management_command') return {
        version:0,role:'ADMIN',monitorPatients:{},activity:[],checkpoints:[],staff:[],
        pages:['patients','appointments','queue','encounters','beds','prescriptions','laboratory','inventory','equipment','billing','expenses','reports','staff','history'],
        rows:[{id:'p',kind:'patient',name:'Demo patient',mrn:'DEMO-1',status:'Active'},
          {kind:'invoice',id:'inv',patientId:'p',total:100,paid:0},
          {id:'r',kind:'result',labId:'l',patientId:'p',at:'2026-01-03T11:00:00Z',name:'Example',value:'7',units:'units',stage:'Reported'}],
      };
      throw Error('Unexpected IPC '+command);
    }
  };
  await check(()=>find('Open monitoring') && find('Open management'), 'Workspace selector missing');
  find('Open management').click();
  await check(()=>find('Active patients'),'Dashboard missing');
  if(document.querySelectorAll('.mg-metrics button').length!==4 || document.querySelectorAll('.mg-worklist').length!==2)
    throw Error('Dashboard density');
  find('Active patients').click();
  await check(()=>find('Demo patient'),'Patient drill-down');
  find('Back to overview').click();
  await check(()=>find('Register patient'),'Patient shortcut');
  find('Register patient').click();
  await check(()=>document.activeElement?.name==='name','Registration form focus');
  find('Overview').click();
  await check(()=>find('Active patients'),'Return to dashboard');
  find('Settings').click();
  await check(()=>find('Governance') && find('Add staff'),'Governance');
  find('Department Management').click();
  await check(()=>find('Add department'),'Department Management');
  document.querySelector('input[name=id]').value='ORTHO';
  document.querySelector('input[name=name]').value='Orthopedics';
  find('Add department').click();
  const ortho=()=>document.querySelector('.management option[value=ORTHO]');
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
  const groups = Array.from(document.querySelectorAll('.management nav button[aria-expanded]'));
  const pages = Array.from(document.querySelectorAll('.mg-section button'));
  const icons = groups.map(b=>b.querySelector('svg').outerHTML);
  if(new Set(icons).size!==6) throw Error('Missing distinct section icons');
  const onlyOpen = active => groups.every(group =>
    group.getAttribute('aria-expanded') === String(group===active) &&
    document.getElementById(group.getAttribute('aria-controls')).inert === (group!==active));
  if(groups.length!==6 || !onlyOpen(null)) throw Error('Sidebar must start collapsed');
  if(pages.length!==15) throw Error('Missing destinations');
  const badge=document.querySelector('.mg-group .mg-badge');
  if(badge?.textContent!=='1'||!badge.closest('button').title.startsWith('Finance')) throw Error('Finance notification');
  const search=document.querySelector('[aria-label="Find a patient"]');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'DEMO-1');
  search.dispatchEvent(new Event('input',{bubbles:true}));
  await check(()=>find('Demo patient'),'Global search');
  find('Demo patient').click();
  await check(()=>find('Timeline'),'Chart navigation');
  find('Timeline').click();
  await check(()=>document.body.textContent.includes('2026-01-03T11:00:00Z') &&
    document.body.textContent.includes('Example · 7 · units · Reported'),'Timeline');
  for(const group of groups) {
    group.click();
    await check(()=>onlyOpen(group),'Exclusive section '+group.textContent);
    // Virtual time advances timers independently of compositor frames.
    document.querySelectorAll('.mg-section').forEach(el=>el.getAnimations().forEach(a=>a.finish()));
    await check(()=>document.getElementById(group.getAttribute('aria-controls')).offsetHeight>0,'Expanded height');
    for(const button of document.getElementById(group.getAttribute('aria-controls')).querySelectorAll('button')) {
      button.click();
      await check(()=>document.querySelector('main h1')?.textContent===button.querySelector('span').textContent,'Navigation '+button.textContent);
      if(document.documentElement.scrollWidth>innerWidth) throw Error('Overflow '+button.textContent);
    }
  }
  groups.at(-1).click();
  await check(()=>onlyOpen(null),'Collapse active section');
  document.querySelectorAll('.mg-section').forEach(el=>el.getAnimations().forEach(a=>a.finish()));
  await check(()=>pages.every(b=>b.closest('.mg-section').offsetHeight===0),'Collapsed height');
  document.querySelector('[aria-label="Collapse navigation"]').click();
  await check(()=>document.querySelector('[data-compact=true]') && onlyOpen(null),'Compact navigation');
  if(badge.offsetWidth!==8) throw Error('Compact notification dot');
  groups[1].click();
  await check(()=>document.querySelector('[data-compact=false]') && onlyOpen(groups[1]),'Expand by icon');
  find('Switch workspace').click();
  await check(()=>find('Open monitoring') && find('Open management'),'Switch failed');
  document.body.dataset.result='passed';
}

const index=readFileSync('dist/index.html','utf8').replace(/<link[^>]*https:[^>]*>/gs,'')
  .replace('<div id="root"></div>', '<div id="root"></div><script>('+smoke.toString()+')().catch(e=>document.body.dataset.result=e.message).finally(()=>fetch("/result/"+encodeURIComponent(document.body.dataset.result)))</script>');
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
  console.log('Selector, 15 destinations, shared theme cycle and workspace return passed.');
} finally {
  server.close();
  if(dirname(resolve(profile))===resolve(tmpdir()) && basename(profile).startsWith('pms-test-'))
    rmSync(profile,{recursive:true,force:true,maxRetries:5});
}
