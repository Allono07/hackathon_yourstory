const router = require('express').Router();
const crypto = require('crypto');
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = require('../config/constants');
const { db, phone, result } = require('../services/userStore');
const { MOCK_OTP_TTL_MS, MOCK_OTP_PHONE_RATE_WINDOW_MINUTES, MOCK_OTP_PHONE_RATE_LIMIT } = require('../config/constants');
const judgeDemo = require('../services/judgeDemoService');
const mockEnabled = () => process.env.AUTH_MOCK_OTP_ENABLED === 'true';
const clientTypes = new Set(['resident_web', 'resident_app', 'rider_app']);
router.use(async (req, res) => {
  try {
    const path = req.path;
    const clientType = req.body?.clientType;
    const allowed = { '/otp':['POST'], '/otp/status':['POST'], '/verify':['POST'], '/token':['POST'], '/user':['GET'], '/logout':['POST'] };
    if (!allowed[path]?.includes(req.method)) return res.status(404).json({message:'Unknown auth endpoint'});
    if (judgeDemo.isJudgeDemoEnabled() && ['/otp','/otp/status','/verify'].includes(path) && phone(req.body?.phone) === judgeDemo.JUDGE_PHONE) {
      if (path === '/otp/status') {
        return res.json({ active: true, challengeId: 'judge-demo-challenge', expiresInSeconds: 3600 });
      }
      if (path === '/otp') {
        return res.json({ challengeId: 'judge-demo-challenge', expiresInSeconds: 3600, resendAvailableInSeconds: 60, reused: false, demo: true });
      }
      if (String(req.body?.token || '').trim() !== judgeDemo.JUDGE_OTP) {
        return res.status(400).json({ message: 'Invalid or expired code' });
      }
      const user = await judgeDemo.getOrCreateJudgeAuthUser();
      await judgeDemo.ensureJudgeDemoProvisioned(user).catch((err) => console.error('[Judge demo] provision warning:', err.message));
      const session = await require('../services/mockSessionService').issue(user, { demo: true });
      if (clientType === 'rider_app') {
        await require('../services/riderOperationsService')
          .recordEventForPhone(judgeDemo.JUDGE_PHONE, 'rider_login', { source: 'otp_verified', mode: 'judge_demo' })
          .catch((error) => console.error('[Rider event] login not recorded:', error.message));
      }
      return res.json(session);
    }
    if (mockEnabled() && ['/otp','/otp/status','/verify'].includes(path)) {
      const number = phone(req.body.phone);
      const suppliedClientId = String(req.body.clientId || '');
      const clientType = clientTypes.has(req.body.clientType) ? req.body.clientType : 'resident_app';
      // Keep older app builds working during rollout; they share a legacy challenge per app type
      // until updated to send a persistent installation ID.
      const clientId = /^[A-Za-z0-9_-]{8,128}$/.test(suppliedClientId)
        ? suppliedClientId : `legacy-${clientType}`;
      if (path === '/otp/status') {
        const challenge = await result(db().from('app_mock_otp_requests')
          .select('challenge_id,expires_at,created_at').eq('phone_number', number).eq('client_id', clientId)
          .is('consumed_at', null).gt('expires_at', new Date().toISOString())
          .order('created_at', {ascending:false}).limit(1).maybeSingle());
        if (!challenge) return res.json({active:false});
        return res.json({active:true,challengeId:challenge.challenge_id,
          expiresInSeconds:Math.max(0,Math.ceil((Date.parse(challenge.expires_at)-Date.now())/1000))});
      }
      if (path === '/otp') {
        const code = String(crypto.randomInt(100000, 1000000));
        const now = new Date();
        const created = await result(db().rpc('app_mock_otp_create_challenge', {
          p_phone_number:number,p_client_id:clientId,p_user_type:clientType,p_otp_code:code,
          p_expires_at:new Date(now.getTime()+MOCK_OTP_TTL_MS).toISOString(),
          p_phone_rate_limit:MOCK_OTP_PHONE_RATE_LIMIT,p_window_minutes:MOCK_OTP_PHONE_RATE_WINDOW_MINUTES,
        }));
        if (!created?.allowed) return res.status(429).json({
          message:'Too many code requests for this phone. Please wait before trying again.',
          retryAfterSeconds:created?.retryAfterSeconds || 60,
        });
        return res.json({
          challengeId:created.challengeId,
          expiresInSeconds:created.expiresInSeconds || MOCK_OTP_TTL_MS / 1000,
          resendAvailableInSeconds:created.expiresInSeconds || MOCK_OTP_TTL_MS / 1000,
          reused:created.reused===true,
        });
      }
      let challengeQuery=db().from('app_mock_otp_requests').select('challenge_id,otp_code,expires_at,consumed_at,attempts')
        .eq('phone_number',number).eq('client_id',clientId);
      if(req.body.challengeId) challengeQuery=challengeQuery.eq('challenge_id',String(req.body.challengeId));
      else challengeQuery=challengeQuery.eq('otp_code',String(req.body.token||''));
      const challenge = await result(challengeQuery.is('consumed_at',null).gt('expires_at',new Date().toISOString())
        .order('created_at',{ascending:false}).limit(1).maybeSingle());
      if (!challenge || challenge.consumed_at || Date.parse(challenge.expires_at) <= Date.now() || challenge.attempts >= 5)
        return res.status(400).json({message:'Invalid or expired code'});
      if (String(req.body.token || '') !== challenge.otp_code) {
        await result(db().from('app_mock_otp_requests')
          .update({ attempts: challenge.attempts + 1 }).eq('challenge_id', challenge.challenge_id).is('consumed_at', null));
        return res.status(400).json({message:'Invalid or expired code'});
      }
      await result(db().from('app_mock_otp_requests')
        .update({ consumed_at: new Date().toISOString() }).eq('challenge_id', challenge.challenge_id).is('consumed_at', null));
      const mockSessions=require('../services/mockSessionService');
      let found=await db().rpc('app_auth_user_by_phone',{number:number.replace(/^\+/, '')});
      if(found.error)throw found.error;
      let user;
      if(found.data){
        const existing=await db().auth.admin.getUserById(found.data);
        if(existing.error)throw existing.error;
        user=existing.data.user;
      } else {
        // Admin provisioning stores identity only; it does not perform Phone Auth or send SMS.
        const created=await db().auth.admin.createUser({phone:number,phone_confirm:true});
        if(created.error)throw created.error;
        user=created.data.user;
      }
      const session=await mockSessions.issue(user);
      if (clientType === 'rider_app') {
        await require('../services/riderOperationsService')
          .recordEventForPhone(number,'rider_login',{source:'otp_verified',mode:'mock'})
          .catch(error=>console.error('[Rider event] login not recorded:',error.message));
      }
      return res.json(session);
    }
    const mockSessions=require('../services/mockSessionService');
    if(path==='/token' && (String(req.body.refresh_token||'').startsWith('mock_') || String(req.body.refresh_token||'').startsWith('judge_')))return res.json(await mockSessions.refresh(req.body.refresh_token));
    if(['/user','/logout'].includes(path)){
      const identity=await mockSessions.authenticate((req.headers.authorization||'').replace(/^Bearer /,''),path==='/logout');
      if(identity){
        if(path==='/user')return res.json(identity.user);
        await mockSessions.revoke(identity.sessionId);
        await require('../services/riderOperationsService')
          .recordEventForPhone(identity.user.phone,'rider_logout',{source:'auth_logout'})
          .catch(error=>console.error('[Rider event] logout not recorded:',error.message));
        require('../utils/websocketManager').getIO()?.in(`session:${identity.sessionId}`).disconnectSockets(true);
        return res.status(204).end();
      }
    }
    let verifiedLogoutIdentity = null;
    if (path === '/logout' && req.headers.authorization) {
      try {
        verifiedLogoutIdentity = await require('../middleware/mobileAuth').authenticate(
          req.headers.authorization.replace(/^Bearer /,''), true,
        );
      } catch (_) {}
    }
    const headers={'apikey':SUPABASE_SECRET_KEY,'Content-Type':'application/json'};
    if(['/user','/logout'].includes(path) && req.headers.authorization)headers.Authorization=req.headers.authorization;
    const query=path==='/token'?'?grant_type=refresh_token':path==='/logout'?'?scope=local':'';
    if(path==='/otp/status') return res.json({active:false});
    const upstreamBody={...req.body};delete upstreamBody.clientId;delete upstreamBody.challengeId;delete upstreamBody.clientType;
    const upstream=await fetch(`${SUPABASE_URL}/auth/v1${path}${query}`,{method:req.method,headers,body:req.method==='GET'?undefined:JSON.stringify(upstreamBody),signal:AbortSignal.timeout(20000)});
    const body=await upstream.text();
    if (path === '/verify' && upstream.ok && clientType === 'rider_app') {
      await require('../services/riderOperationsService')
        .recordEventForPhone(phone(req.body.phone),'rider_login',{source:'otp_verified',mode:'supabase'})
        .catch(error=>console.error('[Rider event] login not recorded:',error.message));
    }
    if (path === '/logout' && upstream.ok && verifiedLogoutIdentity?.user?.phone) {
      await require('../services/riderOperationsService')
        .recordEventForPhone(verifiedLogoutIdentity.user.phone,'rider_logout',{source:'auth_logout'})
        .catch(error=>console.error('[Rider event] logout not recorded:',error.message));
    }
    res.status(upstream.status).type('application/json').send(body);
  } catch(error) {
    console.error('[Mobile auth]', {path:req.path,code:error.code||error.cause?.code||'auth_error',message:error.message});
    res.status(error.statusCode === 401 ? 401 : 503).json({message: error.statusCode === 401 ? 'Session expired. Please sign in again.' : 'Authentication service could not complete login. Check backend logs and Supabase configuration.'});
  }
});
module.exports=router;
