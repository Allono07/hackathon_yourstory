const store=require('./userStore');
const aiPilot=require('./aiPilotService');

const DEFAULT_GROQ_MODEL='openai/gpt-oss-20b';
const GROQ_CHAT_COMPLETIONS_URL='https://api.groq.com/openai/v1/chat/completions';
const GEMINI_API_BASE='https://generativelanguage.googleapis.com/v1beta/models';

const DECLARATIONS=[
  {name:'getVehicleStatus',description:'Return the selected resident’s assigned rider and latest location.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getAssignedRoute',description:'Return streets assigned to the selected rider.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'getPendingRequests',description:'Return open requests assigned to the selected rider.',parameters:{type:'OBJECT',properties:{},required:[]}},
  {name:'prepareMissedCollectionReport',description:'Prepare a missed collection report. In this admin test, this is always a dry run and creates no request.',parameters:{type:'OBJECT',properties:{description:{type:'STRING'},streetName:{type:'STRING'},locality:{type:'STRING'}},required:['description']}},
  {name:'prepareCollectionStatusUpdate',description:'Prepare a street completion. In this admin test, this is always a dry run and writes no event.',parameters:{type:'OBJECT',properties:{streetId:{type:'STRING'},note:{type:'STRING'}},required:['streetId']}},
  {name:'getAdminAnalytics',description:'Return platform-wide TrashBuddy analytics for admin: total users, residents (with locality counts), riders (enabled/active tracking), assignments, coverage zones/streets, and service request counts by status and category.',parameters:{type:'OBJECT',properties:{},required:[]}},
];

async function executeReadTool(role,targetId,name,args){
  if(role==='admin'&&name==='getAdminAnalytics')return aiPilot.getAdminAnalytics();
  if(role==='resident'&&name==='getVehicleStatus')return aiPilot.residentVehicleStatus(targetId);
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
  let response;
  try{
    response=await fetch(`${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`,{
      method:'POST',
      headers:{'Content-Type':'application/json','x-goog-api-key':apiKey},
      body:JSON.stringify({systemInstruction:{parts:[{text:systemInstruction}]},contents,tools:[{functionDeclarations:tools}]}),
      signal:AbortSignal.timeout(timeoutMs),
    });
  }catch(error){
    if(error.name==='TimeoutError'||error.name==='AbortError'){
      throw Object.assign(new Error(`Gemini AI test timed out after ${Math.round(timeoutMs/1000)} seconds. Check the connection and try again.`),{statusCode:504,publicMessage:'Gemini request timed out. Check the connection and try again.'});
    }
    throw error;
  }
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
    const statusCode=[402,429].includes(response.status)?response.status:502;
    const message=data.error?.message||`Gemini request failed (${response.status})`;
    throw Object.assign(new Error(message),{statusCode});
  }
  const parts=data.candidates?.[0]?.content?.parts||[];
  return {
    content:parts.filter(part=>typeof part.text==='string').map(part=>part.text).join('\n')||null,
    tool_calls:parts.filter(part=>part.functionCall?.name).map((part,index)=>({
      id:`gemini-${round}-${index}`,
      type:'function',
      function:{name:part.functionCall.name,arguments:JSON.stringify(part.functionCall.args||{})},
    })),
  };
}

async function run({role,targetId,prompt}){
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
    ?[DECLARATIONS[5]]
    :role==='resident'
      ?[DECLARATIONS[0],DECLARATIONS[3]]
      :[DECLARATIONS[1],DECLARATIONS[2],DECLARATIONS[4]];
  const systemPrompt=role==='admin'
    ?'You are TrashBuddy Admin Analytics Assistant on the web admin dashboard. Use getAdminAnalytics to answer questions about user counts, resident counts, locality counts, rider counts, active tracking, coverage zones, assignments, and service requests accurately. Only report numbers returned by getAdminAnalytics.'
    :`You are TrashBuddy admin test mode for a selected ${role}. Use only supplied tools. Never claim a write happened: all write tools are dry-run only. Do not invent location, assignments or arrival times.`;
  const messages=[
    {role:'system',content:systemPrompt},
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
    messages.push({role:'assistant',content:assistantMessage.content||null,tool_calls:calls});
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
