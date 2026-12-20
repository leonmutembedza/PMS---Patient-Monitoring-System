// Standalone sandbox relay. Run on a trusted host behind an HTTPS reverse proxy.
import { createServer } from 'node:http';
import { createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isMainThread } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';

const api='https://api.test.sandbox.pesepay.com/payments-engine/v1/payments/';
const waiting=new Set(['INITIATED','PENDING','PROCESSING','PARTIALLY_PAID']);
function assert(valid){ if(!valid) throw Error('Invalid gateway data'); }
function equal(a,b){
  const left=Buffer.from(a??''),right=Buffer.from(b);
  return left.length===right.length && timingSafeEqual(left,right);
}

export function relay(env,db,request=fetch) {
  const {PMS_GATEWAY_TOKEN:token, PESEPAY_SANDBOX_INTEGRATION_KEY:integration,
    PESEPAY_SANDBOX_ENCRYPTION_KEY:secret, PESEPAY_SANDBOX_APP_ID:appId, PMS_PUBLIC_ORIGIN:origin}=env;
  assert(token?.length>=32 && integration && secret && appId && new URL(origin).protocol==='https:' && new URL(origin).origin===origin);
  const key=Buffer.from(secret);
  assert(key.length===32);
  const iv=key.subarray(0,16);
  db.exec('CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, cents INTEGER NOT NULL, ref TEXT UNIQUE, link TEXT, status TEXT)');
  const lookup=db.prepare('SELECT * FROM attempts WHERE id=?');
  async function send(path,body) {
    const headers={authorization:integration,'content-type':'application/json'};
    const options={headers,redirect:'error',signal:AbortSignal.timeout(12000)};
    if(body) {
      const cipher=createCipheriv('aes-256-cbc',key,iv);
      const payload=Buffer.concat([cipher.update(JSON.stringify(body)),cipher.final()]).toString('base64');
      Object.assign(options,{method:'POST',body:JSON.stringify({payload})});
    }
    const response=await request(api+path,options);
    assert(response.ok);
    const {payload}=await response.json();
    const decipher=createDecipheriv('aes-256-cbc',key,iv);
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(payload,'base64')),decipher.final()]).toString());
  }
  async function verify(row){
    assert(row?.ref);
    if(!waiting.has(row.status))return row;
    const tx=await send('check-payment?referenceNumber='+encodeURIComponent(row.ref));
    assert(tx.referenceNumber===row.ref && String(tx.applicationId)===appId &&
      tx.amountDetails.currencyCode==='USD' && tx.amountDetails.amount===row.cents/100 &&
      typeof tx.transactionStatus==='string');
    // A slow pending response must not overwrite a concurrent terminal result.
    db.prepare('UPDATE attempts SET status=? WHERE id=? AND status=?').run(tx.transactionStatus,row.id,row.status);
    return lookup.get(row.id);
  }
  async function checkout({attemptId:id,amount,checkOnly}) {
    assert(typeof id==='string' && /^[a-f0-9-]{36}$/.test(id) &&
      Number.isSafeInteger(amount) && amount>0 && amount<=100000000000 && typeof checkOnly==='boolean');
    let row=lookup.get(id);
    if(!row){
      assert(!checkOnly);
      // Persist before the request. An ambiguous timeout needs reconciliation, never a blind second charge.
      db.prepare('INSERT INTO attempts(id,cents) VALUES(?,?)').run(id,amount);
      const tx=await send('initiate',{amountDetails:{amount:amount/100,currencyCode:'USD'},
        reasonForPayment:'Appointment',merchantReference:id,resultUrl:origin+'/result',returnUrl:origin+'/return'});
      const link=new URL(tx.redirectUrl);
      assert(link.protocol==='https:' && link.hostname.endsWith('.pesepay.com') && typeof tx.referenceNumber==='string' && tx.referenceNumber);
      db.prepare("UPDATE attempts SET ref=?,link=?,status='INITIATED' WHERE id=?").run(tx.referenceNumber,link.href,id);
      row=lookup.get(id);
    }else{
      assert(row.cents===amount);
      row=await verify(row);
    }
    return {attemptId:id,amount,currency:'USD',reference:row.ref,status:row.status,
      ...(!checkOnly&&waiting.has(row.status)?{redirectUrl:row.link}:{})};
  }

  return async function handle(req,res){
    res.setHeader('Cache-Control','no-store');
    const path=req.url.split('?')[0];
    if(path==='/return'&&req.method==='GET'){
      res.setHeader('Content-Type','text/plain; charset=utf-8');
      return res.end('Return to PMS and select Check status to verify your sandbox payment.');
    }
    const callback=path==='/result';
    if(req.method!=='POST'||(!callback&&path!=='/checkout')||
       !equal(req.headers.authorization,callback?integration:'Bearer '+token)){
      res.writeHead(403);return res.end();
    }
    try{
      let body='';
      for await(const part of req){body+=part;assert(body.length<=32768);}
      const data=JSON.parse(body);
      if(callback){
        await verify(db.prepare('SELECT * FROM attempts WHERE ref=?').get(data.referenceNumber));
        return res.end('OK');
      }
      const result=await checkout(data);
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify(result));
    }catch{
      res.writeHead(502);return res.end('Cannot verify sandbox attempt');
    }
  };
}

if(isMainThread && process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const path=process.env.PMS_GATEWAY_DATABASE;
  if(!path)throw Error('Set PMS_GATEWAY_DATABASE to a private SQLite file outside the project.');
  const server=createServer(relay(process.env,new DatabaseSync(path)));
  server.listen(Number(process.env.PORT||8095),'127.0.0.1');
}
