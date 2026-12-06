const crypto = require('crypto');
const {db,result}=require('./userStore');
const enabled=()=>process.env.AUTH_MOCK_OTP_ENABLED==='true';
const judgeDemoEnabled=()=>process.env.JUDGE_DEMO_LOGIN_ENABLED!=='false';
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function secret(){if(!process.env.AUTH_MOCK_SESSION_SECRET || process.env.AUTH_MOCK_SESSION_SECRET.length<32)throw new Error('AUTH_MOCK_SESSION_SECRET must be configured for mock login');return process.env.AUTH_MOCK_SESSION_SECRET;}
function sign(claims){const body=[{alg:'HS256',typ:'JWT'},claims].map(v=>Buffer.from(JSON.stringify(v)).toString('base64url')).join('.');return body+'.'+crypto.createHmac('sha256',secret()).update(body).digest('base64url');}
function decode(token){
 const parts=String(token).split('.');
 let claims;try{claims=JSON.parse(Buffer.from(parts[1]||'','base64url'));}catch{return null;}
 const isJudgeToken = claims.iss === 'trashbuddy-judge';
 if(claims.iss!=='trashbuddy-mock' && !isJudgeToken)return null;
 if(!isJudgeToken && !enabled())throw Object.assign(new Error('Mock login disabled'),{statusCode:401});
 if(isJudgeToken && !judgeDemoEnabled())throw Object.assign(new Error('Judge demo login disabled'),{statusCode:401});
 const signature=crypto.createHmac('sha256',secret()).update(parts.slice(0,2).join('.')).digest();
 const supplied=Buffer.from(parts[2]||'','base64url');
 if(parts.length!==3||signature.length!==supplied.length||!crypto.timingSafeEqual(signature,supplied)||!Number.isFinite(claims.exp)||claims.exp*1000<=Date.now())throw Object.assign(new Error('Session expired'),{statusCode:401});
 return claims;
}
function response(row,refresh,iss='trashbuddy-mock'){const expires=Math.floor(Date.now()/1000)+3600;return {access_token:sign({iss,sub:row.user_id,session_id:row.id,exp:expires,iat:Math.floor(Date.now()/1000),role:'authenticated'}),token_type:'bearer',expires_in:3600,expires_at:expires,refresh_token:refresh,user:row.user_data};}
async function issue(user,{demo=false}={}){
 secret();const refresh=(demo?'judge_':'mock_')+crypto.randomBytes(48).toString('hex');
 const row={id:crypto.randomUUID(),user_id:user.id,user_data:{...user,...(demo?{demo:true}:{})},refresh_hash:hash(refresh),expires_at:new Date(Date.now()+30*86400000).toISOString()};
 await result(db().from('app_mock_sessions').insert(row));return response(row,refresh,demo?'trashbuddy-judge':'trashbuddy-mock');
}
async function authenticate(token,allowRevoked=false){
 const claims=decode(token);if(!claims)return null;
 const row=await result(db().from('app_mock_sessions').select('*').eq('id',claims.session_id).eq('user_id',claims.sub).maybeSingle());
 if(!row||Date.parse(row.expires_at)<=Date.now()||(!allowRevoked&&row.revoked_at))throw Object.assign(new Error('Session revoked'),{statusCode:401});
 const session=await result(db().from('app_device_sessions').select('*').eq('session_id',row.id).maybeSingle());
 if(session?.revoked_at&&!allowRevoked)throw Object.assign(new Error('Session revoked'),{statusCode:401});
 return {user:row.user_data,sessionId:row.id,session,expiresAt:claims.exp*1000,mock:true};
}
async function refresh(token){
 const isJudgeRefresh=String(token||'').startsWith('judge_');
 if(!isJudgeRefresh && !enabled())throw Object.assign(new Error('Mock login disabled'),{statusCode:401});
 if(isJudgeRefresh && !judgeDemoEnabled())throw Object.assign(new Error('Judge demo login disabled'),{statusCode:401});
 const row=await result(db().from('app_mock_sessions').select('*').eq('refresh_hash',hash(token)).is('revoked_at',null).gt('expires_at',new Date().toISOString()).maybeSingle());
 if(!row)throw Object.assign(new Error('Refresh session expired'),{statusCode:401});
 const device=await result(db().from('app_device_sessions').select('revoked_at').eq('session_id',row.id).maybeSingle());
 if(device?.revoked_at)throw Object.assign(new Error('Session revoked'),{statusCode:401});
 return response(row,token,isJudgeRefresh?'trashbuddy-judge':'trashbuddy-mock');
}
async function revoke(id){await result(db().from('app_mock_sessions').update({revoked_at:new Date().toISOString()}).eq('id',id));}
module.exports={issue,authenticate,refresh,revoke,decode,sign};
