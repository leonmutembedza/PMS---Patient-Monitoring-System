import assert from 'node:assert/strict';
import { createCipheriv,createDecipheriv,randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Readable } from 'node:stream';
import { relay } from './pesepay-sandbox.mjs';

const key=Buffer.alloc(32,'x'),iv=key.subarray(0,16);
const token=randomUUID();
const env={PMS_GATEWAY_TOKEN:token,PESEPAY_SANDBOX_INTEGRATION_KEY:'test',
  PESEPAY_SANDBOX_ENCRYPTION_KEY:key.toString(),PESEPAY_SANDBOX_APP_ID:'42',PMS_PUBLIC_ORIGIN:'https://demo.example'};
const db=new DatabaseSync(':memory:');
const invoice={attemptId:randomUUID(),amount:1234,checkOnly:false};
const tx={referenceNumber:'demo-ref',applicationId:42,amountDetails:{amount:12.34,currencyCode:'USD'},transactionStatus:'PROCESSING'};
let calls=0;
const provider=async(url,options)=>{
  assert.match(url,/^https:\/\/api\.test\.sandbox\.pesepay\.com\//);
  assert.equal(options.headers.authorization,'test');
  let reply=tx;
  if(url.endsWith('/initiate')){
    calls++;
    const cipher=createDecipheriv('aes-256-cbc',key,iv);
    const data=JSON.parse(Buffer.concat([cipher.update(JSON.parse(options.body).payload,'base64'),cipher.final()]).toString());
    assert.deepEqual(data,{amountDetails:tx.amountDetails,reasonForPayment:'Appointment',merchantReference:invoice.attemptId,
      returnUrl:env.PMS_PUBLIC_ORIGIN+'/return',resultUrl:env.PMS_PUBLIC_ORIGIN+'/result'});
    reply={referenceNumber:tx.referenceNumber,redirectUrl:'https://checkout.pesepay.com/demo'};
  }else assert.ok(url.endsWith('check-payment?referenceNumber=demo-ref'));
  const cipher=createCipheriv('aes-256-cbc',key,iv);
  const payload=Buffer.concat([cipher.update(JSON.stringify(reply)),cipher.final()]).toString('base64');
  return {ok:true,json:async()=>({payload})};
};
let handle=relay(env,db,provider);
async function post(data,url='/checkout',authorization='Bearer '+token){
  const req=Object.assign(Readable.from([JSON.stringify(data)]),{method:'POST',url,headers:{authorization}});
  let status=200;
  return handle(req,{setHeader(){},writeHead(s){status=s;},end(text){return status===200?(text==='OK'?text:JSON.parse(text)):status;}});
}
assert.equal(await post(invoice,'/checkout','invalid'),403);
assert.equal((await post(invoice)).status,'INITIATED');
handle=relay(env,db,provider);
assert.ok((await post(invoice)).redirectUrl);
assert.equal(calls,1);
const check={...invoice,checkOnly:true};
const forged={referenceNumber:tx.referenceNumber,transactionStatus:'SUCCESS'};
assert.equal(await post(forged,'/result','wrong'),403);
assert.equal(await post(forged,'/result','test'),'OK');
assert.equal((await post(check)).status,'PROCESSING');
assert.equal(await post({...invoice,amount:300}),502);
tx.transactionStatus='SUCCESS';
tx.amountDetails.amount=10;
assert.equal(await post(check),502);
tx.amountDetails.amount=12.34;
tx.amountDetails.currencyCode='ZWG';
assert.equal(await post(check),502);
tx.amountDetails.currencyCode='USD';
tx.applicationId=1;
assert.equal(await post(check),502);
tx.applicationId=42;
assert.equal(await post(forged,'/result','test'),'OK');
assert.equal(await post(forged,'/result','test'),'OK');
const settled=await post(check);
assert.equal(settled.status,'SUCCESS');
assert.equal(settled.redirectUrl,undefined);
let timeouts=0;
handle=relay(env,db,async()=>{timeouts++;throw Error('timeout');});
const lost={...invoice,attemptId:randomUUID()};
assert.equal(await post(lost),502);
assert.equal(await post(lost),502);
assert.equal(timeouts,1);
db.close();
console.log('PesePay sandbox contract, privacy, idempotency and callback tests passed.');
