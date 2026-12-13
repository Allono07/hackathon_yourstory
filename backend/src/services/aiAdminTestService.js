const store=require('./userStore');
const aiPilot=require('./aiPilotService');
const { SUPPORT_WHATSAPP, ADMIN_NOTIFY_EMAIL } = require('../config/constants');

const DEFAULT_GROQ_MODEL='openai/gpt-oss-20b';
const GROQ_CHAT_COMPLETIONS_URL='https://api.groq.com/openai/v1/chat/completions';
const GEMINI_API_BASE='https://generativelanguage.googleapis.com/v1beta/models';

const DECLARATIONS=[
  {name:'getVehicleStatus',description:'Return the selected resident’s assigned rider and latest location.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getAssignedRoute',description:'Return streets assigned to the selected rider.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getPendingRequests',description:'Return open requests assigned to the selected rider.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'prepareMissedCollectionReport',description:'Prepare a missed collection report. In this admin test, this is always a dry run and creates no request.',parameters:{type:'OBJECT',properties:{description:{type:'STRING'},streetName:{type:'STRING'},locality:{type:'STRING'}},required:['description']}},
  {name:'prepareCollectionStatusUpdate',description:'Prepare a street completion. In this admin test, this is always a dry run and writes no event.',parameters:{type:'OBJECT',properties:{streetId:{type:'STRING'},note:{type:'STRING'}},required:['streetId']}},
  {name:'getAdminAnalytics',description:'Return platform-wide TrashBuddy analytics for admin: total users, residents (with locality counts), riders (enabled/active tracking and today street completion progress), assignments, coverage zones/streets, and service request counts by status and category.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'listResidents',description:'List residents with optional name/phone/locality search and how many active mobile push devices each resident has.',parameters:{type:'OBJECT',properties:{search:{type:'STRING',description:'Optional name, phone, street, or locality filter.'},limit:{type:'INTEGER',description:'Max residents to return (1-50, default 15).'}},required:[]}},
  {name:'sendTestNotification',description:'Send a test push notification to a specific resident. Call first with confirm=false to preview/verify the resident and eligible devices, then call with confirm=true only after the admin confirms.',parameters:{type:'OBJECT',properties:{residentId:{type:'STRING',description:'Resident UUID (or name/phone if UUID unknown).'},query:{type:'STRING',description:'Resident name or phone if residentId is not provided.'},channel:{type:'STRING',enum:['push','web_push']},confirm:{type:'BOOLEAN',description:'Must be true only after the admin confirms sending.'}},required:[]}},
  {name:'getTodayCollectionStatus',description:'Check whether the selected resident’s street was marked collected today (IST), at what time, or if a route issue/delay was logged.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'listOpenRequests',description:'List open, acknowledged, or in-progress service requests with age in hours, severity, locality, and assigned rider.',parameters:{type:'OBJECT',properties:{status:{type:'STRING',enum:['open','acknowledged','in_progress']},severity:{type:'STRING',enum:['low','medium','high','critical']},unassignedOnly:{type:'BOOLEAN'},limit:{type:'INTEGER'}},required:[]}},
  {name:'syncAutoAssignments',description:'Run auto-geo resident-to-rider assignment sync. Preview unassigned count with confirm=false first, then call confirm=true after admin confirmation.',parameters:{type:'OBJECT',properties:{confirm:{type:'BOOLEAN'}},required:[]}},
  {name:'sendDelayBroadcast',description:'Broadcast a collection delay or service push notification to all residents (set allUsers=true or omit locality/street) or to residents in a specific locality or street. Always preview matched residents with confirm=false first, then call confirm=true after admin confirmation.',parameters:{type:'OBJECT',properties:{locality:{type:'STRING'},street:{type:'STRING'},allUsers:{type:'BOOLEAN',description:'Set true to broadcast to all residents across the platform.'},title:{type:'STRING',description:'Optional notification title.'},message:{type:'STRING'},confirm:{type:'BOOLEAN'}},required:['message']}},
];

async function executeReadTool(role,targetId,name,args){
  if(role==='admin'&&name==='getAdminAnalytics')return aiPilot.getAdminAnalytics();
  if(role==='admin'&&name==='listResidents')return aiPilot.adminListResidents(args||{});
  if(role==='admin'&&name==='sendTestNotification')return aiPilot.adminSendTestNotification(args||{});
  if(role==='admin'&&name==='listOpenRequests')return aiPilot.adminListOpenRequests(args||{});
  if(role==='admin'&&name==='syncAutoAssignments')return aiPilot.adminSyncAutoAssignments(args||{});
  if(role==='admin'&&name==='sendDelayBroadcast')return aiPilot.adminSendDelayBroadcast(args||{});
  if(role==='resident'&&name==='getVehicleStatus')return aiPilot.residentVehicleStatus(targetId);
  if(role==='resident'&&name==='getTodayCollectionStatus')return aiPilot.residentTodayCollectionStatus(targetId);
  if(role==='rider'&&name==='getAssignedRoute')return aiPilot.riderStreets(targetId);
  if(role==='rider'&&name==='getPendingRequests')return aiPilot.pendingRequests(targetId);
  if(role==='resident'&&name==='prepareMissedCollectionReport'){
    const description=String(args.description||'').trim();
    if(description.length<3||description.length>2000)throw new Error('Report description must be 3–2000 characters');
    return {dryRun:true,wouldPrepare:'MISSED_COLLECTION',description,streetName:args.streetName||null,locality:args.locality||null,notice:'No request was saved by this admin test.'};
  }
  if(role==='rider'&&name==='prepareCollectionStatusUpdate'){
    const streets=await aiPilot.riderStreets(targetId);
    const street=streets.find(row=>row.id===String(args.streetId||''));
    if(!street)throw new Error('That street is not assigned to the selected rider');
    return {dryRun:true,wouldPrepare:'COLLECTION_COMPLETED',street,notice:'No collection event was saved by this admin test.'};
  }
  throw new Error(`Tool ${name} is not enabled for the selected ${role} test`);
}

function toJsonSchemaType(type){
  if(typeof type!=='string')return type;
  return type.toLowerCase();
}

function toGroqTools(declarations){
  const normalize=(value)=>{
    if(Array.isArray(value))return value.map(normalize);
    if(!value||typeof value!=='object')return value;
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[
      key,key==='type'?toJsonSchemaType(item):normalize(item),
    ]));
  };
  return declarations.map(({name,description,parameters})=>({
    type:'function',
    function:{name,description,parameters:normalize(parameters)},
  }));
}

async function requestGroq({apiKey,model,messages,tools}){
  const response=await fetch(GROQ_CHAT_COMPLETIONS_URL,{
    method:'POST',
    headers:{'Content-Type':'application/json',Authorization:`Bearer ${apiKey}`},
    body:JSON.stringify({model,messages,tools:toGroqTools(tools),tool_choice:'auto',temperature:0.2}),
    signal:AbortSignal.timeout(20000),
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
    const statusCode=response.status===429?429:502;
    const message=data.error?.message||`Groq request failed (${response.status})`;
    throw Object.assign(new Error(message),{statusCode});
  }
  return data.choices?.[0]?.message||{};
}

async function requestGemini({apiKey,model,messages,tools,round}){
  const toolNameById=new Map();
  const contents=[];
  let previousWasToolResponse=false;
  for(const message of messages){
    if(message.role==='system')continue;
    if(message.role==='user'){
      contents.push({role:'user',parts:[{text:message.content||''}]});
      previousWasToolResponse=false;
      continue;
    }
    if(message.role==='assistant'){
      for(const call of message.tool_calls||[]){
        if(call.id&&call.function?.name)toolNameById.set(call.id,call.function.name);
      }
      if(Array.isArray(message._geminiParts)&&message._geminiParts.length){
        contents.push({role:'model',parts:message._geminiParts});
        previousWasToolResponse=false;
        continue;
      }
      const parts=[];
      if(message.content)parts.push({text:message.content});
      for(const call of message.tool_calls||[]){
        const name=call.function?.name;
        if(!name)continue;
        toolNameById.set(call.id,name);
        let args={};
        try{args=call.function?.arguments?JSON.parse(call.function.arguments):{};}catch{}
        parts.push({functionCall:{name,args}});
      }
      if(parts.length)contents.push({role:'model',parts});
      previousWasToolResponse=false;
      continue;
    }
    if(message.role==='tool'){
      const name=toolNameById.get(message.tool_call_id);
      if(!name)continue;
      let response={};
      try{response=JSON.parse(message.content||'{}');}catch{response={error:'Invalid tool response'};}
      if(previousWasToolResponse){
        contents[contents.length-1].parts.push({functionResponse:{name,response}});
      }else{
        contents.push({role:'user',parts:[{functionResponse:{name,response}}]});
      }
      previousWasToolResponse=true;
    }
  }
  const systemInstruction=messages.find(message=>message.role==='system')?.content||'';
  const timeoutMs=Number(process.env.GEMINI_TEST_TIMEOUT_MS)||60000;
  const primaryModel=String(model||'').replace(/^models\//,'');
  const fallbackModel=String(process.env.GEMINI_FALLBACK_MODEL||'gemini-3.5-flash-lite').replace(/^models\//,'');
  const models=Array.from(new Set([primaryModel,fallbackModel].filter(Boolean)));
  const transientStatuses=new Set([429,500,502,503,504]);
  let data=null;
  let lastError=null;

  for(const candidateModel of models){
    for(let attempt=0;attempt<2;attempt++){
      let response;
      try{
        response=await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(candidateModel)}:generateContent`,{
          method:'POST',
          headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},
          body:JSON.stringify({systemInstruction:{parts:[{text:systemInstruction}]},contents,tools:[{functionDeclarations:tools}]}),
          signal:AbortSignal.timeout(timeoutMs),
        });
      }catch(error){
        const isTimeout=error.name==='TimeoutError'||error.name==='AbortError';
        lastError=Object.assign(
          new Error(isTimeout?`Gemini AI test timed out after ${Math.round(timeoutMs/1000)} seconds.`:'Could not reach Gemini AI.'),
          {statusCode:isTimeout?504:502,publicMessage:isTimeout?'Gemini request timed out. Please try again.':'Could not reach Gemini AI. Please try again.'},
        );
        if(attempt===0){await new Promise(r=>setTimeout(r,400));continue;}
        break;
      }
      const parsed=await response.json().catch(()=>({}));
      if(response.ok){data=parsed;break;}
      const upstreamMsg=parsed.error?.message||`Gemini request failed (${response.status})`;
      const statusCode=[402,429].includes(response.status)?response.status:502;
      const publicMessage=(response.status===429||response.status===503)
        ?'Gemini AI is temporarily busy due to high demand. Please try again in a moment.'
        :`Gemini AI error: ${upstreamMsg}`;
      lastError=Object.assign(new Error(upstreamMsg),{statusCode,publicMessage});
      if(transientStatuses.has(response.status)&&attempt===0){await new Promise(r=>setTimeout(r,400));continue;}
      if(!transientStatuses.has(response.status))throw lastError;
      break;
    }
    if(data)break;
  }
  if(!data)throw lastError;

  const parts=data.candidates?.[0]?.content?.parts||[];
  const tool_calls=parts.filter(part=>part.functionCall?.name).map((part,index)=>{
    const id=`gemini-${round}-${index}`;
    toolNameById.set(id,part.functionCall.name);
    return {
      id,
      type:'function',
      function:{name:part.functionCall.name,arguments:JSON.stringify(part.functionCall.args||{})},
    };
  });
  return {
    content:parts.filter(part=>typeof part.text==='string'&&!part.thought).map(part=>part.text).join('\n')||null,
    tool_calls,
    _geminiParts:parts,
  };
}

async function run({role,targetId,prompt,history=[]}){
  const provider=String(process.env.AI_TEXT_PROVIDER||'groq').trim().toLowerCase();
  let apiKey,model;
  if(provider==='groq'){
    apiKey=process.env.GROQ_API_KEY;
    model=process.env.GROQ_TEST_MODEL||DEFAULT_GROQ_MODEL;
    if(!apiKey)throw Object.assign(new Error('AI_TEXT_PROVIDER is groq but GROQ_API_KEY is not configured'),{statusCode:503});
  }else if(provider==='gemini'){
    apiKey=process.env.GEMINI_API_KEY;
    model=process.env.GEMINI_TEST_MODEL||process.env.GEMINI_LIVE_MODEL;
    if(!apiKey||!model)throw Object.assign(new Error('AI_TEXT_PROVIDER is gemini; configure GEMINI_API_KEY and GEMINI_TEST_MODEL (or GEMINI_LIVE_MODEL)'),{statusCode:503});
  }else{
    throw Object.assign(new Error('AI_TEXT_PROVIDER must be either groq or gemini'),{statusCode:503});
  }
  let target;
  if(role==='admin')target={id:'admin',name:'Admin Analytics Dashboard',vehicle_number:''};
  else if(role==='resident')target=await store.getResidentById(targetId);
  else if(role==='rider')target=await store.result(store.db().from('app_riders').select('id,name,vehicle_number').eq('id',targetId).maybeSingle());
  if(!target)throw Object.assign(new Error(`Selected ${role} was not found`),{statusCode:404});
  const tools=role==='admin'
    ?[DECLARATIONS[5],DECLARATIONS[6],DECLARATIONS[7],DECLARATIONS[9],DECLARATIONS[10],DECLARATIONS[11]]
    :role==='resident'
      ?[DECLARATIONS[0],DECLARATIONS[8],DECLARATIONS[3]]
      :[DECLARATIONS[1],DECLARATIONS[2],DECLARATIONS[4]];
  const supportInfo=`TrashBuddy Support: WhatsApp ${SUPPORT_WHATSAPP||'+918129445708'} or email ${ADMIN_NOTIFY_EMAIL||'allono.at@gmail.com'}.`;
  const systemPrompt=role==='admin'
    ?`You are TrashBuddy Admin Analytics & Operations Assistant on the web admin dashboard. Use getAdminAnalytics for live metrics, listOpenRequests for SLA/open ticket details, and listResidents to look up residents and their push-eligible devices. You can also sendTestNotification (to one resident), sendDelayBroadcast (to all users when allUsers=true or locality/street is omitted, or to a specific street/locality), or syncAutoAssignments: always preview with confirm=false first and ask the admin to confirm, then call with confirm=true once confirmed. Only report tool-returned numbers for live metrics. For general knowledge or casual questions, answer concisely and helpfully. If asked how to contact support, share: ${supportInfo}`
    :`You are TrashBuddy admin test mode for a selected ${role}. Use supplied tools for live location, assignments, routes, or arrival times, and never invent live data or claim a write happened (all write tools are dry-run only). For general questions or waste-management tips, answer briefly and helpfully. If asked how to contact support, share: ${supportInfo}`;
  const priorMessages=Array.isArray(history)
    ?history
      .filter(m=>m&&(m.role==='user'||m.role==='assistant')&&typeof m.text==='string'&&m.text.trim())
      .slice(-10)
      .map(m=>({role:m.role,content:m.text.trim().slice(0,2000)}))
    :[];
  const messages=[
    {role:'system',content:systemPrompt},
    ...priorMessages,
    {role:'user',content:String(prompt).trim()},
  ];
  const toolCalls=[];
  for(let round=0;round<4;round++){
    const assistantMessage=provider==='gemini'
      ?await requestGemini({apiKey,model,messages,tools,round})
      :await requestGroq({apiKey,model,messages,tools});
    const calls=Array.isArray(assistantMessage.tool_calls)?assistantMessage.tool_calls:[];
    if(!calls.length){
      const answer=typeof assistantMessage.content==='string'?assistantMessage.content.trim():'';
      const providerName=provider==='gemini'?'Gemini':'Groq';
      return {role,target:{id:target.id,name:target.name||'',vehicleNumber:target.vehicle_number||''},answer:answer||`${providerName} returned no text.`,toolCalls};
    }
    messages.push({role:'assistant',content:assistantMessage.content||null,tool_calls:calls,_geminiParts:assistantMessage._geminiParts});
    for(const call of calls){
      const name=call.function?.name;
      try{
        if(!name)throw new Error('Groq returned a tool call without a name');
        let args={};
        try{args=call.function?.arguments?JSON.parse(call.function.arguments):{};}
        catch{throw new Error('Groq returned invalid JSON for tool arguments');}
        const result=await executeReadTool(role,targetId,name,args);
        toolCalls.push({name,ok:true,dryRun:Boolean(result?.dryRun),result});
        messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify({result})});
      }catch(error){
        toolCalls.push({name:name||'unknown',ok:false,error:error.message});
        messages.push({role:'tool',tool_call_id:call.id,content:JSON.stringify({error:error.message})});
      }
    }
  }
  return {role,target:{id:target.id,name:target.name||'',vehicleNumber:target.vehicle_number||''},answer:'Tool-call limit reached. Try a more specific prompt.',toolCalls};
}

module.exports={run,executeReadTool,toGroqTools};
