const { randomUUID } = require('node:crypto');
const store = require('./userStore');
const ai = require('./aiPilotService');

const tokenUrl='https://generativelanguage.googleapis.com/v1beta/auth_tokens';
const pending=new Map();

const COMMON_TOOLS=[
  {name:'getVehicleStatus',description:'Read the selected resident’s assigned collection vehicle and latest location. Never guess missing data.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'prepareMissedCollectionReport',description:'Prepare a missed-collection service request for the selected resident. This does not save it. Read the exact summary aloud and ask the user whether to submit it. Only call confirmPreparedAction after the user clearly says yes.',parameters:{type:'OBJECT',properties:{description:{type:'STRING',description:'What was missed and when.',minLength:3,maxLength:2000},streetName:{type:'STRING',description:'Street, if the resident mentions it.',maxLength:160},locality:{type:'STRING',description:'Locality, if the resident mentions it.',maxLength:160}},required:['description']}},
  {name:'getAssignedRoute',description:'Read the selected rider’s active assigned streets.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getPendingRequests',description:'Read open service requests assigned to the selected rider.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'prepareCollectionStatusUpdate',description:'Prepare a collection completion for one active street assigned to the selected rider. This does not save it. Read the exact street aloud and ask the rider whether to record completion. Only call confirmPreparedAction after the rider clearly says yes.',parameters:{type:'OBJECT',properties:{streetId:{type:'STRING',description:'ID of an active street returned by getAssignedRoute.'},note:{type:'STRING',description:'Optional collection note.',maxLength:1000}},required:['streetId']}},
  {name:'prepareServiceRequestStatusUpdate',description:'Prepare marking an assigned service request as in_progress or resolved. Read the request and target status aloud and wait for a clear spoken yes before calling confirmPreparedAction.',parameters:{type:'OBJECT',properties:{requestId:{type:'STRING'},status:{type:'STRING',enum:['in_progress','resolved']},note:{type:'STRING',maxLength:1000}},required:['requestId','status']}},
  {name:'confirmPreparedAction',description:'Commit the one prepared action only after the user clearly confirmed it in their latest spoken response. Include their latest spoken words verbatim in spokenConfirmation. Never call this based on the original request alone.',parameters:{type:'OBJECT',properties:{confirmationId:{type:'STRING'},spokenConfirmation:{type:'STRING',description:'Latest user utterance verbatim, from input transcription.'}},required:['confirmationId','spokenConfirmation']}},
  {name:'cancelPreparedAction',description:'Cancel the prepared action if the user declines or changes their mind.',parameters:{type:'OBJECT',properties:{confirmationId:{type:'STRING'}},required:['confirmationId']}},
  {name:'getAdminAnalytics',description:'Read platform-wide TrashBuddy analytics for admin: total users, residents, localities, riders, today rider task completion, active tracking, assignments, coverage zones, and service request counts.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'listResidents',description:'List residents with optional search filter and active mobile push device counts.',parameters:{type:'OBJECT',properties:{search:{type:'STRING'},limit:{type:'INTEGER'}},required:[]}},
  {name:'sendTestNotification',description:'Send a test push notification to a resident. Preview with confirm=false first, then call with confirm=true only after the admin confirms.',parameters:{type:'OBJECT',properties:{residentId:{type:'STRING'},query:{type:'STRING'},channel:{type:'STRING',enum:['push','web_push']},confirm:{type:'BOOLEAN'}},required:[]}},
  {name:'getTodayCollectionStatus',description:'Check whether the selected resident’s street was collected today (IST), at what time, or if a route issue was logged.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'listOpenRequests',description:'List open, acknowledged, or in-progress service requests with age, severity, locality, and assigned rider.',parameters:{type:'OBJECT',properties:{status:{type:'STRING',enum:['open','acknowledged','in_progress']},severity:{type:'STRING',enum:['low','medium','high','critical']},unassignedOnly:{type:'BOOLEAN'},limit:{type:'INTEGER'}},required:[]}},
  {name:'syncAutoAssignments',description:'Run auto-geo resident-to-rider assignment sync. Preview with confirm=false first, then call confirm=true after admin confirmation.',parameters:{type:'OBJECT',properties:{confirm:{type:'BOOLEAN'}},required:[]}},
  {name:'sendDelayBroadcast',description:'Broadcast a collection delay or service push alert to all residents (set allUsers=true or omit locality/street) or to residents in a specific locality or street. Preview with confirm=false first, then call confirm=true after admin confirmation.',parameters:{type:'OBJECT',properties:{locality:{type:'STRING'},street:{type:'STRING'},allUsers:{type:'BOOLEAN'},title:{type:'STRING'},message:{type:'STRING'},confirm:{type:'BOOLEAN'}},required:['message']}},
];

function toolsFor(role){
  if(role==='admin')return [COMMON_TOOLS[8],COMMON_TOOLS[9],COMMON_TOOLS[10],COMMON_TOOLS[12],COMMON_TOOLS[13],COMMON_TOOLS[14]];
  return role==='resident'?[COMMON_TOOLS[0],COMMON_TOOLS[11],COMMON_TOOLS[1],COMMON_TOOLS[6],COMMON_TOOLS[7]]
    :[COMMON_TOOLS[2],COMMON_TOOLS[3],COMMON_TOOLS[4],COMMON_TOOLS[5],COMMON_TOOLS[6],COMMON_TOOLS[7]];
}

function instructions(role){
  if(role==='admin'){
    return 'You are TrashBuddy Admin Analytics Assistant on the web admin dashboard. Answer questions concisely in Kannada, Hindi, English, or code-switched speech using getAdminAnalytics for live metrics, listResidents / sendTestNotification to look up or notify a resident, listOpenRequests for open tickets, syncAutoAssignments for geo sync, and sendDelayBroadcast to notify either a specific locality/street or all users (allUsers=true) after previewing (confirm=false) and getting explicit confirmation (confirm=true). Only state numbers returned by tools for live metrics.';
  }
  const base='You are TrashBuddy, a concise, friendly voice assistant for Bengaluru civic waste collection. Respond naturally to Kannada, Hindi, English, and code-switched speech. Keep replies short and use only backend tool results for operational facts. Never invent vehicle locations, assignments, routes, or request status.';
  return role==='resident'
    ?`${base} You are speaking with a resident. Use getVehicleStatus for assigned vehicle facts. For a missed collection, gather a concise description, call prepareMissedCollectionReport, read its summary aloud, then ask clearly if the resident wants to submit. Wait for a new spoken response. Only if that response is an affirmative confirmation, call confirmPreparedAction with its exact transcription. If they decline, call cancelPreparedAction. Never claim a request was submitted until confirmation succeeds.`
    :`${base} You are speaking with a collection rider. Use getAssignedRoute and getPendingRequests for current work. To record a completed street, call prepareCollectionStatusUpdate for an active assigned street, read the exact street aloud, and ask whether to record it. Wait for a new spoken response. Only if that response is an affirmative confirmation, call confirmPreparedAction with its exact transcription. If they decline, call cancelPreparedAction. Never claim a collection was recorded until confirmation succeeds.`;
}

async function getTarget(role,targetId){
  if(role==='admin')return {id:'admin',name:'Admin Analytics Dashboard',vehicle_number:''};
  if(role==='resident')return store.getResidentById(targetId);
  if(role==='rider')return store.result(store.db().from('app_riders').select('id,name,vehicle_number').eq('id',targetId).maybeSingle());
  return null;
}

async function createSession(role,targetId){
  if(!['resident','rider','admin'].includes(role))throw Object.assign(new Error('Choose resident, rider, or admin analytics'),{statusCode:400});
  if(!process.env.GEMINI_API_KEY)throw Object.assign(new Error('GEMINI_API_KEY is not configured on the backend'),{statusCode:503});
  const model=String(process.env.GEMINI_LIVE_MODEL||'').replace(/^models\//,'');
  if(!model)throw Object.assign(new Error('GEMINI_LIVE_MODEL is not configured on the backend'),{statusCode:503});
  const target=await getTarget(role,targetId);
  if(!target)throw Object.assign(new Error(`Selected ${role} was not found`),{statusCode:404});
  const now=Date.now();
  const expiresAt=new Date(now+10*60_000).toISOString();
  const setup={
    model:`models/${model}`,
    generationConfig:{responseModalities:['AUDIO']},
    inputAudioTranscription:{},
    outputAudioTranscription:{},
    sessionResumption:{},
    systemInstruction:{parts:[{text:instructions(role)}]},
    tools:[{functionDeclarations:toolsFor(role)}],
  };
  let response;
  try{
    response=await fetch(tokenUrl,{
      method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':process.env.GEMINI_API_KEY},
      body:JSON.stringify({uses:1,expireTime:expiresAt,newSessionExpireTime:new Date(now+60_000).toISOString(),bidiGenerateContentSetup:setup}),
      signal:AbortSignal.timeout(15000),
    });
  }catch(error){
    if(error.name==='TimeoutError'||error.name==='AbortError')throw Object.assign(new Error('Gemini Live session setup timed out. Check the network and try again.'),{statusCode:504});
    throw error;
  }
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.name){
    const statusCode=[402,429].includes(response.status)?response.status:502;
    console.error('[AI Live admin] token provisioning failed',response.status,data.error?.status||'unknown');
    throw Object.assign(new Error(data.error?.message||`Gemini could not create a Live session (${response.status})`),{statusCode});
  }
  console.info(`[AI Live admin] token issued role=${role} target=${targetId}`);
  return {
    token:data.name,model,role,
    target:{id:target.id,name:target.name||'',vehicleNumber:target.vehicle_number||''},
    apiVersion:'v1beta',expiresAt:data.expireTime||expiresAt,
    // Return the exact constrained setup so the browser's first WebSocket frame
    // matches the setup authorized by this one-use ephemeral token.
    setup,
  };
}

function affirmative(text){
  const value=String(text||'').trim().toLocaleLowerCase().replace(/[.!?,;:]+$/g,'').trim();
  if(!value||/(\b(no|nope|don't|do not|cancel|stop|wait|later)\b|ಬೇಡ|ಇಲ್ಲ|नहीं|मत|வேண்டாம்|இல்லை|వద్దు|కాదు)/iu.test(value))return false;
  return /^(yes|yeah|yep|okay|ok|confirm|submit|do it|go ahead|please do|हाँ|हां|जी|ठीक है|कर दीजिए|हाँ करिए|ಹೌದು|ಸರಿ|ಮಾಡಿ|ஆம்|சரி|செய்யுங்கள்|అవును|సరే|చేయండి)(\b|\s|$)/iu.test(value);
}

function cleanExpired(){
  const now=Date.now();
  for(const [id,item] of pending)if(item.expiresAt<=now)pending.delete(id);
  while(pending.size>300)pending.delete(pending.keys().next().value);
}

async function runTool({adminToken,role,targetId,name,args={},spokenText=''}){
  cleanExpired();
  const target=await getTarget(role,targetId);
  if(!target)throw Object.assign(new Error(`Selected ${role} was not found`),{statusCode:404});
  if(role==='admin'&&name==='getAdminAnalytics')return ai.getAdminAnalytics();
  if(role==='admin'&&name==='listResidents')return ai.adminListResidents(args||{});
  if(role==='admin'&&name==='sendTestNotification')return ai.adminSendTestNotification(args||{});
  if(role==='admin'&&name==='listOpenRequests')return ai.adminListOpenRequests(args||{});
  if(role==='admin'&&name==='syncAutoAssignments')return ai.adminSyncAutoAssignments(args||{});
  if(role==='admin'&&name==='sendDelayBroadcast')return ai.adminSendDelayBroadcast(args||{});
  if(role==='resident'&&name==='getVehicleStatus')return ai.residentVehicleStatus(targetId);
  if(role==='resident'&&name==='getTodayCollectionStatus')return ai.residentTodayCollectionStatus(targetId);
  if(role==='rider'&&name==='getAssignedRoute'){const streets=await ai.riderStreets(targetId);return {count:streets.length,streets};}
  if(role==='rider'&&name==='getPendingRequests'){const requests=await ai.pendingRequests(targetId);return {count:requests.length,requests};}
  if(role==='resident'&&name==='prepareMissedCollectionReport'){
    const description=String(args.description||'').trim();
    if(description.length<3||description.length>2000)throw Object.assign(new Error('Describe the missed collection in 3 to 2000 characters'),{statusCode:400});
    const payload={category:'MISSED_COLLECTION',description,streetName:String(args.streetName||'').slice(0,160),locality:String(args.locality||'').slice(0,160)};
    const confirmationId=randomUUID();
    const summary=`Submit a missed collection report for ${target.name||'the selected resident'}: ${description}`;
    pending.set(confirmationId,{adminToken,role,targetId,payload,summary,expiresAt:Date.now()+5*60_000});
    return {requiresConfirmation:true,confirmationId,summary,expiresInSeconds:300};
  }
  if(role==='rider'&&name==='prepareCollectionStatusUpdate'){
    const streets=await ai.riderStreets(targetId);
    const street=streets.find(item=>item.id===String(args.streetId||''));
    if(!street)throw Object.assign(new Error('That street is not actively assigned to the selected rider'),{statusCode:403});
    const payload={riderId:targetId,streetId:street.id,note:String(args.note||'').trim().slice(0,1000)};
    const confirmationId=randomUUID();
    const summary=`Record ${street.street_name}${street.locality?`, ${street.locality}`:''} as collected for ${target.name||'the selected rider'}`;
    pending.set(confirmationId,{adminToken,role,targetId,operation:'complete_street',payload,summary,expiresAt:Date.now()+5*60_000});
    return {requiresConfirmation:true,confirmationId,summary,expiresInSeconds:300};
  }
  if(role==='rider'&&name==='prepareServiceRequestStatusUpdate'){
    const status=String(args.status||'').trim().toLowerCase();
    if(!['in_progress','resolved'].includes(status))throw Object.assign(new Error('Riders can only mark service requests as in_progress or resolved'),{statusCode:400});
    const pendingReqs=await ai.pendingRequests(targetId);
    const requestRow=pendingReqs.find(item=>item.id===String(args.requestId||''));
    if(!requestRow)throw Object.assign(new Error('That pending request is not assigned to the selected rider'),{statusCode:403});
    const note=String(args.note||'').trim().slice(0,1000);
    const payload={riderId:targetId,requestId:requestRow.id,status,note};
    const confirmationId=randomUUID();
    const summary=`Mark ${requestRow.category.toLowerCase().replaceAll('_',' ')} request as ${status==='in_progress'?'in progress':'resolved'} for ${target.name||'the selected rider'}`;
    pending.set(confirmationId,{adminToken,role,targetId,operation:'update_service_request',payload,summary,expiresAt:Date.now()+5*60_000});
    return {requiresConfirmation:true,confirmationId,summary,expiresInSeconds:300};
  }
  if(name==='cancelPreparedAction'){
    const action=pending.get(String(args.confirmationId||''));
    if(!action||action.adminToken!==adminToken)throw Object.assign(new Error('Confirmation not found or expired'),{statusCode:404});
    pending.delete(String(args.confirmationId));
    return {cancelled:true,notice:'The action was cancelled; nothing was saved.'};
  }
  if(name==='confirmPreparedAction'){
    const confirmationId=String(args.confirmationId||'');
    const action=pending.get(confirmationId);
    if(!action||action.adminToken!==adminToken||action.role!==role||action.targetId!==targetId||action.expiresAt<=Date.now()){
      pending.delete(confirmationId);
      throw Object.assign(new Error('Confirmation not found, expired, or belongs to another test session'),{statusCode:409});
    }
    const utterance=String(spokenText||args.spokenConfirmation||'');
    if(!affirmative(utterance))throw Object.assign(new Error('I did not detect a clear spoken yes. Ask again, or cancel; nothing was saved.'),{statusCode:400});
    pending.delete(confirmationId);
    if(role==='resident')return {saved:true,action:await ai.createRequest(target,action.payload)};
    if(action.operation==='update_service_request')return {saved:true,action:await ai.updateRiderRequestStatus(targetId,action.payload)};
    return {saved:true,action:await ai.recordCollection(targetId,action.payload)};
  }
  throw Object.assign(new Error(`Tool ${name} is not enabled for the selected ${role} test`),{statusCode:403});
}

module.exports={createSession,runTool,affirmative,toolsFor};
