const test = require('node:test');
const assert = require('node:assert/strict');
process.env.AUTH_MOCK_OTP_ENABLED = 'true';
process.env.AUTH_MOCK_SESSION_SECRET = 'test-signing-secret-with-more-than-32-characters';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = 'test';

const { db } = require('../src/services/userStore');
const client = db();
const rows = [];
client.rpc = async (name, args) => {
  if (name !== 'app_mock_otp_create_challenge') return {data:null,error:null};
  const now=Date.now();
  const previous=rows.filter(row=>row.phone_number===args.p_phone_number&&row.client_id===args.p_client_id).sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at))[0];
  if(previous&&!previous.consumed_at&&Date.parse(previous.expires_at)>now)return {data:{allowed:true,reused:true,challengeId:previous.challenge_id,expiresInSeconds:Math.ceil((Date.parse(previous.expires_at)-now)/1000)},error:null};
  const recent=rows.filter(row=>row.phone_number===args.p_phone_number&&Date.parse(row.created_at)>now-args.p_window_minutes*60000);
  if(recent.length>=args.p_phone_rate_limit)return {data:{allowed:false,retryAfterSeconds:60},error:null};
  const row={challenge_id:require('node:crypto').randomUUID(),phone_number:args.p_phone_number,client_id:args.p_client_id,user_type:args.p_user_type,otp_code:args.p_otp_code,created_at:new Date().toISOString(),expires_at:args.p_expires_at,consumed_at:null,attempts:0};
  rows.push(row);return {data:{allowed:true,reused:false,challengeId:row.challenge_id,expiresInSeconds:180},error:null};
};
client.from = table => {
  let filters = [], operation = 'select', value;
  const query = {
    select() { return query; },
    eq(key, expected) { filters.push(row => row[key] === expected); return query; },
    is(key, expected) { filters.push(row => row[key] == expected); return query; },
    gt(key, expected) { filters.push(row => row[key] > expected); return query; },
    order() { return query; },
    limit() { return query; },
    maybeSingle() { return query; },
    upsert(input) { operation = 'upsert'; value = input; return query; },
    update(input) { operation = 'update'; value = input; return query; },
    then(resolve, reject) {
      if (table !== 'app_mock_otp_requests') return Promise.resolve({data:null,error:null}).then(resolve,reject);
      let row = rows.find(item => filters.every(filter => filter(item)));
      let data = null;
      if (operation === 'upsert') {
        if (row) Object.assign(row, value); else { row = value; rows.push(row); }
        data = row;
      } else if (operation === 'update' && row) {
        Object.assign(row, value); data = row;
      } else data = row || null;
      return Promise.resolve({data,error:null}).then(resolve,reject);
    },
  };
  return query;
};

const router = require('../src/routes/mobileAuthRoutes');
function call(path, body) {
  return new Promise(resolve => {
    const response = { code: 200, status(code) { this.code = code; return this; }, json(data) { resolve({code:this.code,data}); } };
    router.stack[0].handle({path,method:'POST',body,headers:{}},response);
  });
}

test('mock OTP is reused on the same installation and independently issued on another', async () => {
  const phone = '+919876543210';
  const clientId='install-device-a';
  assert.equal((await call('/verify',{phone,clientId,token:'000000'})).code,400);
  const requested = await call('/otp',{phone,clientId,clientType:'resident_web'});
  assert.equal(requested.code,200);
  assert.equal(requested.data.expiresInSeconds,180);
  assert.equal(requested.data.resendAvailableInSeconds,180);
  assert.match(rows[0].otp_code,/^\d{6}$/);
  assert.notEqual(rows[0].otp_code,'1122');
  const same = await call('/otp',{phone,clientId,clientType:'resident_web'});
  assert.equal(same.code,200);assert.equal(same.data.reused,true);assert.equal(same.data.challengeId,requested.data.challengeId);
  const status=await call('/otp/status',{phone,clientId});
  assert.equal(status.code,200);assert.equal(status.data.active,true);assert.equal(status.data.challengeId,requested.data.challengeId);
  const other = await call('/otp',{phone,clientId:'install-device-b',clientType:'resident_app'});
  assert.equal(other.code,200);assert.notEqual(other.data.challengeId,requested.data.challengeId);assert.equal(rows.length,2);
  assert.equal((await call('/verify',{phone,clientId,challengeId:requested.data.challengeId,token:'000000'})).code,400);
  assert.equal(rows[0].attempts,1);
});

test('mock OTP applies a shared per-phone request limit across installations',async()=>{
  const phone='+919123456789';
  for(let i=0;i<5;i++)assert.equal((await call('/otp',{phone,clientId:`install-${i}-abcdefgh`,clientType:'resident_app'})).code,200);
  const blocked=await call('/otp',{phone,clientId:'install-6-abcdefgh',clientType:'rider_app'});
  assert.equal(blocked.code,429);assert.ok(blocked.data.retryAfterSeconds>0);
});

test('older clients without installation IDs remain compatible',async()=>{
  const issued=await call('/otp',{phone:'+919000000000',clientType:'rider_app'});
  assert.equal(issued.code,200);assert.equal(rows.at(-1).client_id,'legacy-rider_app');
});
