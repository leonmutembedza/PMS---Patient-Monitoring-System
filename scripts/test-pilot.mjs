import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

delete process.env.PMS_PILOT_PG;
const binary = 'server/target/debug/pms-api';
const password = randomUUID();
const hash = execFileSync(binary, ['hash'], {input:password, encoding:'utf8'}).trim();
const accounts = {
  desk:{hash, role:'RECEPTIONIST', departments:['ED']},
  viewer:{hash, role:'CLINICIAN', departments:['ED']},
  other:{hash, role:'RECEPTIONIST', departments:['ICU']},
};
const dir = mkdtempSync(join(tmpdir(), 'pms-pilot-'));
let child, origin, browser;
async function start() {
  child = spawn(binary, [], {stdio:['ignore','pipe','inherit'], env:{
    ...process.env, ...(process.env.PMS_TEST_SOCKET ? {PMS_PILOT_PG:'host='+process.env.PMS_TEST_SOCKET+' user=pilot dbname=postgres'} : {}), PORT:'0', PMS_PILOT_DB:join(dir,'pilot.sqlite3'),
    PMS_PILOT_ACCOUNTS:JSON.stringify(accounts)
  }});
  const [line] = await once(child.stdout, 'data', {signal:AbortSignal.timeout(10000)});
  origin = line.toString().trim();
  for (const path of ['/api/health','/api/ready','/']) {
    assert.equal((await fetch(origin+path)).status,200,path);
  }
}
async function stop() {
  if (child?.pid && child.exitCode===null && !child.signalCode) {
    const exited = once(child,'exit');
    child.kill();
    await exited;
  }
}
async function post(cookie, action, fields={}, status=200, source=origin) {
  const response = await fetch(origin+'/api/command',{
    method:'POST',headers:{origin:source,cookie,'content-type':'application/json'},
    body:JSON.stringify({action, department:'ED', ...fields})
  });
  const result = response.ok ? await response.json() : await response.text();
  if(status===null)return response.status;
  assert.equal(response.status,status,action+' '+JSON.stringify(result));
  if(action==='login' && status===200) {
    const header = response.headers.get('set-cookie');
    assert.match(header,/HttpOnly/i);
    assert.match(header,/SameSite=Strict/i);
    return header.split(';')[0];
  }
  return result;
}
const login = username=>post('','login',{username,password});
try {
  await start();
  await post('','load',{},401);
  const desk = await login('desk'), viewer = await login('viewer'), other = await login('other');
  await post(other,'load',{},403);
  await post(desk,'load',{},403,'https://example.invalid');
  const data = {name:'Synthetic Example',dob:'2001-01-01'};
  await post(viewer,'patients.register',{data,version:0},403);
  const patient = await post(desk,'patients.register',{data,version:0});
  await post(desk,'patients.register',{data,version:0},409);
  const slot = {provider:'Demo',start:'2026-02-02T09:00:00.000Z'};
  await post(desk,'appointments.hours',{version:1,data:{...slot,end:'2026-02-02T11:00:00.000Z'}});
  const booking = {...slot,patientId:patient.rows[0].id};
  const saved = await post(desk,'appointments.book',{version:2,data:booking});
  await post(desk,'appointments.book',{version:3,data:booking},422);
  assert.deepEqual(await post(viewer,'load'),saved);
  assert.deepEqual((await post(other,'load',{department:'ICU'})).rows,[]);
  const second=await login('other');
  const results=await Promise.all([other,second].map((cookie,i)=>
    post(cookie,'patients.register',{department:'ICU',version:0,data:{...data,name:'Concurrent '+i}},null)));
  assert.deepEqual(results.sort(),[200,409]);
  assert.equal((await post(other,'load',{department:'ICU'})).rows.length,1);
  await post(desk,'logout');
  await post(desk,'session',{},401);
  await post(viewer,'session');
  await stop();
  await start();
  await post(viewer,'session',{},401);
  assert.deepEqual(await post(await login('viewer'),'load'),saved);
  console.log('Pilot API and restart checks passed');
  if(process.env.PMS_BROWSER) {
    const {chromium} = await import(process.env.PLAYWRIGHT_CORE || 'playwright-core');
    browser = await chromium.launch({executablePath:process.env.PMS_BROWSER});
    let reception;
    for(const username of ['desk','viewer']) {
      const page = await browser.newPage({timezoneId:'UTC'});
      page.setDefaultTimeout(10000);
      await page.goto(origin);
      await page.fill('[name=username]',username);
      if(username==='desk') {
        await page.fill('[name=password]','invalid');
        await page.press('[name=password]','Enter');
        await page.getByRole('alert').waitFor();
      }
      await page.fill('[name=password]',password);
      await page.press('[name=password]','Enter');
      await page.getByText(data.name,{exact:true}).first().waitFor();
      assert.equal(await page.getByText('Register patient').count(),username==='desk'?1:0);
      const click = name=>page.getByRole('button',{name,exact:true}).click();
      await click('Appointments');
      await click('List');
      await page.getByText(data.name).first().waitFor();
      if(username==='desk') {
        reception=page;
        await click('Patients');
        await page.getByText('Register patient').click();
        await page.fill('input[name=name]','Browser Example');
        await page.fill('input[name=dob]','2000-05-01');
        await click('Register');
        await page.locator('tr').filter({hasText:'Browser Example'}).waitFor();
        await click('Appointments');
        await click('Set schedule');
        await page.fill('input[name=provider]','Demo');
        await page.fill('input[name=start]','2032-04-04T10:00');
        await page.fill('input[name=end]','2032-04-04T12:00');
        await click('Save');
        await page.locator('tr').filter({hasText:'2032'}).waitFor();
        await click('Book appointment');
        await click('Patient');
        await page.locator('.mg-options button').filter({hasText:'Browser Example'}).click();
        await page.fill('input[type=date]','2032-04-04');
        await click('10:00');
        await click('Book visit');
        await click('Reschedule');
        await click('10:30');
        await click('Save new time');
        await click('Day');
        await page.locator('tr').filter({hasText:'10:30'}).waitFor();
        await click('Awaiting confirmation');
        await page.locator('tr').filter({hasText:'Browser Example'}).waitFor();
        await click('Week');
        await page.locator('.mg-visit').filter({hasText:'10:30'}).waitFor();
        await click('Month');
        await page.locator('.mg-visit').filter({hasText:'Browser Example'}).waitFor();
        continue;
      }
      await page.locator('tr').filter({hasText:'Browser Example'}).filter({hasText:'10:30'}).waitFor();
      assert.equal(await page.getByText('Reschedule').count(),0);
      await reception.getByText('Sign out').click();
      await reception.waitForSelector('[name=username]');
      await click('Refresh');
      await page.reload();
      await page.getByText('Browser Example',{exact:true}).first().waitFor();
      await click('Sign out');
      await page.waitForSelector('[name=username]');
    }
    console.log('Both browser roles passed');
  }
} finally {
  await browser?.close();
  await stop();
  rmSync(dir,{recursive:true,force:true});
}
