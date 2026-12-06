const test=require('node:test');const assert=require('node:assert/strict');
process.env.SUPABASE_URL='https://example.supabase.co';process.env.SUPABASE_SECRET_KEY='test';
process.env.AUTH_MOCK_OTP_ENABLED='true';process.env.AUTH_MOCK_SESSION_SECRET='test-signing-secret-with-more-than-32-characters';
const {db}=require('../src/services/userStore');const client=db();
const user={id:'11111111-1111-4111-8111-111111111111',phone:'919876543210',phone_confirmed_at:new Date().toISOString()};
const rows=[],otpRows=[];let phoneSignIns=0;
client.rpc=async(name,args)=>{
 if(name==='app_auth_user_by_phone')return {data:user.id};
 if(name==='app_mock_otp_create_challenge'){
  const row={challenge_id:require('node:crypto').randomUUID(),phone_number:args.p_phone_number,client_id:args.p_client_id,user_type:args.p_user_type,otp_code:args.p_otp_code,created_at:new Date().toISOString(),expires_at:args.p_expires_at,consumed_at:null,attempts:0};otpRows.push(row);
  return {data:{allowed:true,reused:false,challengeId:row.challenge_id,expiresInSeconds:180}};
 }
 return {data:null,error:null};
};client.auth.admin.getUserById=async()=>({data:{user}});
client.auth.signInWithPassword=async()=>{phoneSignIns++;throw new Error('Phone provider disabled');};
client.from=table=>{
 let filters=[],op='select',value;
 const q={select(){return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},is(k,v){filters.push(r=>r[k]==v);return q;},gt(k,v){filters.push(r=>r[k]>v);return q;},order(){return q;},limit(){return q;},insert(v){op='insert';value=v;return q;},upsert(v){op='upsert';value=v;return q;},update(v){op='update';value=v;return q;},maybeSingle(){return q;},then(resolve,reject){
  let data=null;if(table==='app_mock_sessions'){
   if(op==='insert'){rows.push(value);}else{const row=rows.find(r=>filters.every(f=>f(r)));if(op==='update'&&row)Object.assign(row,value);data=row||null;}
  }else if(table==='app_mock_otp_requests'){
   const row=otpRows.filter(r=>filters.every(f=>f(r))).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];if(op==='update'&&row)Object.assign(row,value);data=row||null;
  }return Promise.resolve({data,error:null}).then(resolve,reject);
 }};return q;
};
const router=require('../src/routes/mobileAuthRoutes');const service=require('../src/services/mockSessionService');
function call(path,body){return new Promise(resolve=>{const res={code:200,status(c){this.code=c;return this;},json(data){resolve({code:this.code,data});}};router.stack[0].handle({path,method:'POST',body,headers:{}},res);});}
test('backend generated OTP works with Phone Auth unavailable, refreshes, and revokes',async()=>{
 const clientId='resident-install-123';
 const issued=await call('/otp',{phone:'+919876543210',clientId,clientType:'resident_app'});
 const generatedCode=otpRows[0].otp_code;
 assert.equal(issued.data.challengeId,otpRows[0].challenge_id);
 assert.match(generatedCode,/^\d{6}$/);
 const login=await call('/verify',{phone:'+919876543210',clientId,challengeId:issued.data.challengeId,token:generatedCode});
 assert.equal(login.code,200);assert.equal(phoneSignIns,0);
 assert.equal((await service.authenticate(login.data.access_token)).user.id,user.id);
 const refreshed=await service.refresh(login.data.refresh_token);assert.ok(refreshed.access_token);
 await service.revoke(rows[0].id);
 await assert.rejects(service.authenticate(login.data.access_token),e=>e.statusCode===401);
 await assert.rejects(service.refresh(login.data.refresh_token));
});
test('separate installations receive independently usable one-time codes',async()=>{
 const phone='+919876543210';
 const a=await call('/otp',{phone,clientId:'resident-install-device-a',clientType:'resident_app'});
 const b=await call('/otp',{phone,clientId:'resident-install-device-b',clientType:'resident_app'});
 const codeA=otpRows.find(r=>r.challenge_id===a.data.challengeId).otp_code;
 const codeB=otpRows.find(r=>r.challenge_id===b.data.challengeId).otp_code;
 const loginA=await call('/verify',{phone,clientId:'resident-install-device-a',challengeId:a.data.challengeId,token:codeA});
 assert.equal(loginA.code,200);
 const loginB=await call('/verify',{phone,clientId:'resident-install-device-b',challengeId:b.data.challengeId,token:codeB});
 assert.equal(loginB.code,200);
 assert.equal((await call('/verify',{phone,clientId:'resident-install-device-a',challengeId:a.data.challengeId,token:codeA})).code,400);
});
test('modified signatures and disabled mock mode reject issued tokens',()=>{
 const token=service.sign({iss:'trashbuddy-mock',exp:Math.floor(Date.now()/1000)+60});
 assert.throws(()=>service.decode(token.slice(0,-5)+'aaaaa'));
 process.env.AUTH_MOCK_OTP_ENABLED='false';assert.throws(()=>service.decode(token));
});

test('judge demo phone 1234567890 logs in with OTP 1122 even when mock mode is disabled',async()=>{
 process.env.AUTH_MOCK_OTP_ENABLED='false';
 const judgeUser={id:'99999999-9999-4999-8999-999999999999',phone:'911234567890',phone_confirmed_at:new Date().toISOString()};
 const origRpc=client.rpc;
 const origGetUser=client.auth.admin.getUserById;
 const origCreateUser=client.auth.admin.createUser;
 const origFrom=client.from;
 client.rpc=async(name)=>{if(name==='app_auth_user_by_phone')return {data:judgeUser.id,error:null};return {data:null,error:null};};
 client.auth.admin.getUserById=async()=>({data:{user:judgeUser},error:null});
 client.auth.admin.createUser=async()=>({data:{user:judgeUser},error:null});
 client.from=table=>{
  if(table==='app_mock_sessions'||table==='app_mock_otp_requests')return origFrom(table);
  return {select(){return this;},eq(){return this;},is(){return this;},limit(){return Promise.resolve({data:[{id:'demo-req'}],error:null});},upsert(){return Promise.resolve({data:[],error:null});},update(){return this;},maybeSingle(){return Promise.resolve({data:{id:'res-judge',auth_user_id:judgeUser.id},error:null});}};
 };
 try{
  const otpRes=await call('/otp',{phone:'+911234567890',clientType:'rider_app'});
  assert.equal(otpRes.code,200);assert.equal(otpRes.data.demo,true);
  const badRes=await call('/verify',{phone:'+911234567890',token:'9999',clientType:'rider_app'});
  assert.equal(badRes.code,400);
  const okRes=await call('/verify',{phone:'+911234567890',token:'1122',clientType:'rider_app'});
  assert.equal(okRes.code,200);
  assert.equal((await service.authenticate(okRes.data.access_token)).user.id,judgeUser.id);
 }finally{
  client.rpc=origRpc;client.auth.admin.getUserById=origGetUser;client.auth.admin.createUser=origCreateUser;client.from=origFrom;
 }
});
