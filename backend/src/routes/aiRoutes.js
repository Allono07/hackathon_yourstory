const router = require('express').Router();
const { requireMobile, requireRider } = require('../middleware/mobileAuth');
const { asyncHandler } = require('../middleware/errorHandler');
const store = require('../services/userStore');
const ai = require('../services/aiPilotService');
const photoTriage = require('../services/photoTriageService');
const { SUPPORT_WHATSAPP, ADMIN_NOTIFY_EMAIL } = require('../config/constants');

router.use(requireMobile);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AI_TOOLS = [
  {name:'getVehicleStatus',description:'Get the resident’s assigned rider and latest location.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getAssignedRoute',description:'List streets assigned to the authenticated rider.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getPendingRequests',description:'List service requests assigned to the authenticated rider sorted closest-first when rider location is known.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'prepareMissedCollectionReport',description:'Prepare a resident missed collection report. Read its summary to the resident and wait for a spoken yes before confirming.',parameters:{type:'OBJECT',properties:{description:{type:'STRING'},streetName:{type:'STRING'},locality:{type:'STRING'}},required:['description']}},
  {name:'confirmPreparedAction',description:'Submit a prepared resident report only after the resident has explicitly said yes to the spoken summary.',parameters:{type:'OBJECT',properties:{confirmationId:{type:'STRING'}},required:['confirmationId']}},
  {name:'cancelPreparedAction',description:'Cancel a prepared resident report if the resident says no or asks to cancel.',parameters:{type:'OBJECT',properties:{confirmationId:{type:'STRING'}},required:['confirmationId']}},
  {name:'prepareCollectionStatusUpdate',description:'Prepare marking a street assigned to this rider as collected. It does not save until the rider explicitly confirms after hearing the street and note.',parameters:{type:'OBJECT',properties:{streetId:{type:'STRING'},note:{type:'STRING'}},required:['streetId']}},
  {name:'prepareServiceRequestStatusUpdate',description:'Prepare marking an assigned service request as in_progress or resolved. It does not save until the rider explicitly confirms after hearing the request summary and target status.',parameters:{type:'OBJECT',properties:{requestId:{type:'STRING'},status:{type:'STRING',enum:['in_progress','resolved']},note:{type:'STRING'}},required:['requestId','status']}},
  {name:'confirmPreparedAction',description:'Commit the prepared action only after the rider explicitly says yes to the spoken summary.',parameters:{type:'OBJECT',properties:{confirmationId:{type:'STRING'}},required:['confirmationId']}},
  {name:'cancelPreparedAction',description:'Cancel the prepared action if the rider declines or asks to cancel.',parameters:{type:'OBJECT',properties:{confirmationId:{type:'STRING'}},required:['confirmationId']}},
  {name:'getPredictedArrival',description:'Get the predicted arrival ETA from live vehicle speed/distance and historical collection completion times for the resident street.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'prepareRouteIssue',description:'Prepare skipping or reporting a blockage/route issue on an assigned street and notifying residents on that street. Wait for explicit spoken confirmation before confirming.',parameters:{type:'OBJECT',properties:{streetId:{type:'STRING'},streetName:{type:'STRING'},reason:{type:'STRING'}},required:['reason']}},
  {name:'prepareServiceRequestReport',description:'Prepare a resident service request or civic/street issue ticket (including missed collection, overflowing bin, broken road/pothole blocking route, collection access issue, or other civic issue). Read its summary aloud and wait for a clear spoken yes before calling confirmPreparedAction.',parameters:{type:'OBJECT',properties:{category:{type:'STRING',enum:['MISSED_COLLECTION','OVERFLOWING_BIN','COLLECTION_ACCESS_ISSUE','ROUTE_ISSUE','OTHER']},description:{type:'STRING'},streetName:{type:'STRING'},locality:{type:'STRING'}},required:['description']}},
  {name:'requestPhotoCapture',description:'Prompt the resident app to open the camera or photo gallery picker when the resident wants to snap/select an issue photo (such as an overflowing bin, black spot, or broken pothole).',parameters:{type:'OBJECT',properties:{source:{type:'STRING',enum:['camera','gallery','any']},reason:{type:'STRING'}},required:['source']}},
  {name:'getTodayCollectionStatus',description:'Check whether the resident’s street was marked collected today (IST), at what time, or if a route issue/delay was logged.',parameters:{type:'OBJECT',properties:{},required:[]}},
];

function buildSetupForRole(model, role) {
  const roleTools = role === 'resident'
    ? [AI_TOOLS[0], AI_TOOLS[10], AI_TOOLS[14], AI_TOOLS[3], AI_TOOLS[12], AI_TOOLS[13], AI_TOOLS[4], AI_TOOLS[5]]
    : [AI_TOOLS[1], AI_TOOLS[2], AI_TOOLS[6], AI_TOOLS[7], AI_TOOLS[11], AI_TOOLS[8], AI_TOOLS[9]];
  const supportInfo = `TrashBuddy Support: WhatsApp ${SUPPORT_WHATSAPP || '+918129445708'} or email ${ADMIN_NOTIFY_EMAIL || 'allono.at@gmail.com'}.`;
  return {
    model: `models/${model}`,
    sessionResumption: {},
    generationConfig: { responseModalities: ['AUDIO'] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    systemInstruction: {
      parts: [{
        text: role === 'resident'
          ? `You are TrashBuddy, the resident’s Bengaluru BBMP collection-vehicle and neighbourhood issue assistant. Introduce yourself as “TrashBuddy, your BBMP collection and neighbourhood issue assistant” when it helps the conversation. Explain that TrashBuddy helps Bengaluru residents know when a BBMP waste-collection auto is nearby and report missed pickups, overflowing bins, roadblocks or potholes, collection access problems, or other street issues. You are a TrashBuddy app assistant, not an official BBMP representative; never imply that you speak for or are endorsed by BBMP. Speak warmly and briefly, in the resident’s language; handle Kannada, Hindi, English, and code-switching naturally. Use only resident tool results (getVehicleStatus, getPredictedArrival, and getTodayCollectionStatus) for assignments, vehicle locations, today’s street collection status, historical arrival windows, and ETA. If no assigned vehicle or fresh location is available, say so plainly; do not invent vehicle assignments, locations, arrival times, BBMP schedules, rules, or guarantees. For general questions (such as waste segregation tips or casual questions), answer concisely and helpfully using your own knowledge. If the resident asks how to contact support, share: ${supportInfo} For any missed-pickup, bin, pothole, roadblock, or civic street issue, call prepareServiceRequestReport (choosing MISSED_COLLECTION, OVERFLOWING_BIN, COLLECTION_ACCESS_ISSUE, ROUTE_ISSUE for potholes/roadblocks, or OTHER for general civic issues) or prepareMissedCollectionReport, read its actual summary aloud, and wait for a clear spoken yes before calling confirmPreparedAction. If a photo would help or the resident asks to send/take a photo, call requestPhotoCapture (camera, gallery, or any) so the app opens the camera/gallery options right away, and mention they can also tap Type issue to submit a typed ticket. If the resident says no or asks to cancel, call cancelPreparedAction. Never confirm from silence, ambiguous speech, or inferred intent, and never claim the report was submitted until the backend confirms it.`
          : `You are TrashBuddy, your Bengaluru collection rider assistant. Speak concisely for riders working in the field, and respond naturally in Kannada, Hindi, English, or code-switched speech. You are a TrashBuddy app assistant, not an official BBMP representative; never claim to represent or speak for BBMP. Use only streets, routes, distances, and service requests returned by your authenticated backend tools (getAssignedRoute and getPendingRequests). Never invent routes, streets, or request statuses, and never treat GPS as proof that a collection was completed. For general questions or quick advice unrelated to live route data, answer briefly and helpfully. If the rider asks how to contact support, share: ${supportInfo} To mark a street collected, call prepareCollectionStatusUpdate using an assigned streetId returned by getAssignedRoute, read back the exact street name and note aloud, and wait for a clear spoken confirmation from the rider before calling confirmPreparedAction. To skip a street or log a roadblock/route issue, call prepareRouteIssue with streetId and reason, read it back aloud, and wait for clear spoken confirmation before calling confirmPreparedAction. To update an assigned pending service request to in_progress or resolved, call prepareServiceRequestStatusUpdate using its requestId, read back the request, target status, and note aloud, and wait for a clear spoken confirmation before calling confirmPreparedAction. If the rider declines or asks to cancel, call cancelPreparedAction and confirm that nothing was saved. Never confirm from silence, ambiguous speech, or inferred intent, and never claim an update succeeded until the backend confirms it.`,
      }],
    },
    tools: [{ functionDeclarations: roleTools.map(({ name, description, parameters }) => ({ name, description, parameters })) }],
  };
}

async function issueSession(req,res,role){
  const key=process.env.GEMINI_API_KEY;
  const model=process.env.GEMINI_LIVE_MODEL;
  if(!key)return res.status(503).json({message:'Voice assistant is not configured'});
  if(!model)return res.status(503).json({message:'GEMINI_LIVE_MODEL is not configured'});
  if(role==='resident'){
    const resident=await store.getByAuth(req.identity.user.id);
    if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  }
  const expiresAt=new Date(Date.now()+10*60_000).toISOString();
  const setup=buildSetupForRole(model,role);
  let response;
  try{
    response=await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens',{
      method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},
      body:JSON.stringify({uses:1,expireTime:expiresAt,newSessionExpireTime:new Date(Date.now()+60_000).toISOString(),bidiGenerateContentSetup:setup}),
      signal:AbortSignal.timeout(10000),
    });
  }catch(error){
    if(error.name==='TimeoutError'||error.name==='AbortError')return res.status(504).json({message:'Voice assistant connection timed out. Please try again.'});
    return res.status(502).json({message:'Could not start the voice assistant'});
  }
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.name){console.error('[AI session] Gemini token provisioning failed',response.status,data.error?.status||'unknown');return res.status([402,429].includes(response.status)?response.status:502).json({message:'Could not start the voice assistant'});}
  console.info(`[AI session] issued role=${role} user=${req.identity.user.id}`);
  res.json({token:data.name,model,role,expiresAt:data.expireTime||expiresAt,newSessionExpiresAt:data.newSessionExpireTime,setup});
}
router.post('/session/resident', asyncHandler((req,res)=>issueSession(req,res,'resident')));
router.post('/session/rider', requireRider, asyncHandler((req,res)=>issueSession(req,res,'rider')));
router.post('/resident/tools/:name', asyncHandler(async(req,res)=>{
  if(!['getVehicleStatus','getPredictedArrival','getTodayCollectionStatus','prepareMissedCollectionReport','prepareServiceRequestReport'].includes(req.params.name)) return res.status(403).json({message:'Tool is not allowed for this account'});
  const data=await ai.runTool(req.identity,'resident',null,req.params.name,req.body?.arguments||{});
  res.json({data});
}));
router.post('/rider/tools/:name', requireRider, asyncHandler(async(req,res)=>{
  if(!['getAssignedRoute','getPendingRequests','prepareCollectionStatusUpdate','prepareServiceRequestStatusUpdate','prepareRouteIssue'].includes(req.params.name)) return res.status(403).json({message:'Tool is not allowed for this account'});
  const data=await ai.runTool(req.identity,'rider',req.rider.id,req.params.name,req.body?.arguments||{});
  res.json({data});
}));

router.get('/resident/vehicle-status', asyncHandler(async (req,res)=>{
  const resident=await store.getByAuth(req.identity.user.id);
  if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  res.json({data:await ai.residentVehicleStatus(resident.id)});
}));
router.get('/resident/eta', asyncHandler(async (req,res)=>{
  const resident=await store.getByAuth(req.identity.user.id);
  if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  res.json({data:await ai.residentPredictedArrival(resident)});
}));
router.post('/resident/triage-photo', asyncHandler(async (req,res)=>{
  const resident=await store.getByAuth(req.identity.user.id);
  if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  const {
    imageBase64,
    mimeType = 'image/jpeg',
    notes = '',
    streetName,
    locality,
    latitude,
    longitude,
  } = req.body || {};

  const finalStreet = String(streetName || resident.street || '').trim().slice(0, 160);
  const finalLocality = String(locality || resident.locality || '').trim().slice(0, 160);
  const [triage, uploaded, duplicates] = await Promise.all([
    photoTriage.analyzeIssuePhoto({
      imageBase64,
      mimeType,
      notes,
      streetName: finalStreet,
      locality: finalLocality,
    }),
    photoTriage.uploadServiceRequestPhoto({
      residentId: resident.id,
      imageBase64,
      mimeType,
    }),
    photoTriage.findNearbyDuplicateRequests({
      resident,
      latitude,
      longitude,
      radiusMeters: 100,
    }),
  ]);

  const descriptionParts = [triage.summary];
  if (notes && !triage.summary.toLowerCase().includes(String(notes).trim().toLowerCase())) {
    descriptionParts.push(String(notes).trim());
  }
  if (triage.landmarkHint) {
    descriptionParts.push(`Landmark: ${triage.landmarkHint}`);
  }
  const description = descriptionParts.filter(Boolean).join(' · ').slice(0, 2000);
  const duplicateOf = duplicates[0]?.id || null;
  const parsedLat = latitude !== undefined && latitude !== null && latitude !== '' && Number.isFinite(Number(latitude))
    ? Number(latitude)
    : resident.latitude;
  const parsedLng = longitude !== undefined && longitude !== null && longitude !== '' && Number.isFinite(Number(longitude))
    ? Number(longitude)
    : resident.longitude;
  const payload = {
    category: triage.category,
    description,
    streetName: finalStreet,
    locality: finalLocality,
    photoUrl: uploaded.photoUrl,
    photoPath: uploaded.photoPath,
    severity: triage.severity,
    latitude: parsedLat,
    longitude: parsedLng,
    aiSummary: triage.summary,
    duplicateOf,
  };
  const label = triage.category.toLowerCase().replaceAll('_', ' ');
  const summary = `${label} (${triage.severity}): ${description}`.slice(0, 460);
  const confirmation = await ai.prepareConfirmation(
    req.identity,
    'resident',
    'create_service_request',
    payload,
    summary,
  );
  res.status(201).json({
    data: {
      triage,
      duplicates,
      photoUrl: uploaded.photoUrl,
      photoPath: uploaded.photoPath,
      requiresConfirmation: true,
      confirmation,
    },
  });
}));
router.post('/rider/dwell-check', requireRider, asyncHandler(async (req,res)=>{
  const latitude = Number(req.body?.latitude);
  const longitude = Number(req.body?.longitude);
  const coords = Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : {};
  res.json({ data: await ai.findNearbyPromptCandidate(req.rider.id, coords) });
}));
router.get('/resident/requests', asyncHandler(async (req,res)=>{
  const resident=await store.getByAuth(req.identity.user.id);
  if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  res.json({data:await ai.residentRequests(resident.id)});
}));
router.post('/resident/requests', asyncHandler(async (req,res)=>{
  const resident=await store.getByAuth(req.identity.user.id);
  if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  const {
    category='OTHER',
    description='',
    streetName,
    locality,
    severity,
    latitude,
    longitude,
    photoUrl,
    photoPath,
    duplicateOf,
  } = req.body || {};
  let resolvedDuplicateOf = duplicateOf || null;
  let duplicates = [];
  if (!resolvedDuplicateOf) {
    try {
      duplicates = await photoTriage.findNearbyDuplicateRequests({
        resident,
        latitude,
        longitude,
        radiusMeters: 100,
      });
      resolvedDuplicateOf = duplicates[0]?.id || null;
    } catch (_) {}
  }
  const created = await ai.createRequest(resident, {
    category,
    description,
    streetName,
    locality,
    severity,
    latitude,
    longitude,
    photoUrl,
    photoPath,
    duplicateOf: resolvedDuplicateOf,
  });
  res.status(201).json({ data: created, duplicates });
}));
router.post('/resident/requests/prepare', asyncHandler(async(req,res)=>{
  const resident=await store.getByAuth(req.identity.user.id);
  if(!resident)return res.status(404).json({message:'Complete your resident profile first'});
  const category=String(req.body.category||'MISSED_COLLECTION').toUpperCase();
  const description=String(req.body.description||'').trim();
  if(description.length<3||description.length>2000)return res.status(400).json({message:'Description must be between 3 and 2000 characters'});
  const payload={category,description,streetName:req.body.streetName,locality:req.body.locality};
  const confirmation=await ai.prepareConfirmation(req.identity,'resident','create_service_request',payload,`Create ${category.toLowerCase().replaceAll('_',' ')} request`);
  res.status(201).json({data:confirmation});
}));
router.get('/rider/streets', requireRider, asyncHandler(async(req,res)=>res.json({data:await ai.riderStreets(req.rider.id)})));
router.get('/rider/requests', requireRider, asyncHandler(async(req,res)=>res.json({data:await ai.pendingRequests(req.rider.id)})));
router.patch('/rider/requests/:id', requireRider, asyncHandler(async(req,res)=>{
  const data=await ai.updateRiderRequestStatus(req.rider.id,{
    requestId:req.params.id,
    status:req.body?.status,
    resolutionNote:req.body?.resolutionNote??req.body?.note,
  });
  res.json({data});
}));
router.post('/rider/collection/prepare', requireRider, asyncHandler(async(req,res)=>{
  const streetId=String(req.body.streetId||'');
  const streets=await ai.riderStreets(req.rider.id);
  const street=streets.find(item=>item.id===streetId);
  if(!street)return res.status(403).json({message:'Choose a street assigned to your rider account'});
  const payload={riderId:req.rider.id,streetId,note:String(req.body.note||'').slice(0,1000)};
  const confirmation=await ai.prepareConfirmation(req.identity,'rider','complete_street',payload,`Mark ${street.street_name} as collected`);
  res.status(201).json({data:confirmation});
}));
router.post('/resident/confirm/:id', asyncHandler(async(req,res)=>{
  if(!await store.getByAuth(req.identity.user.id)) return res.status(404).json({message:'Complete your resident profile first'});
  const data=await ai.confirm(req.identity,req.params.id,'resident');
  res.json({data});
}));
router.post('/rider/confirm/:id', requireRider, asyncHandler(async(req,res)=>{
  const data=await ai.confirm(req.identity,req.params.id,'rider',req.rider.id);
  res.json({data});
}));
router.delete('/confirm/:id', asyncHandler(async(req,res)=>{
  if(!UUID_RE.test(String(req.params.id||'')))return res.json({cancelled:false});
  const removed=await store.result(store.db().from('app_ai_confirmations').delete().eq('id',req.params.id).eq('auth_user_id',req.identity.user.id).select('id'));
  res.json({cancelled:removed.length>0});
}));

module.exports=router;
module.exports.buildSetupForRole=buildSetupForRole;
