const test=require('node:test');
const assert=require('node:assert/strict');
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-only';
const {db}=require('../src/services/userStore');
const {executeReadTool}=require('../src/services/aiAdminTestService');
const aiPilot=require('../src/services/aiPilotService');

test('admin AI missed-collection tool is a dry run and requires a useful description',async()=>{
  const result=await executeReadTool('resident','resident-test','prepareMissedCollectionReport',{description:'Collection was missed today'});
  assert.equal(result.dryRun,true);
  assert.equal(result.wouldPrepare,'MISSED_COLLECTION');
  assert.match(result.notice,/No request was saved/);
  await assert.rejects(()=>executeReadTool('resident','resident-test','prepareMissedCollectionReport',{description:'x'}),/3–2000 characters/);
});

test('admin AI test denies tools that do not match the selected role',async()=>{
  await assert.rejects(()=>executeReadTool('resident','resident-test','getPendingRequests',{}),/not enabled/);
  await assert.rejects(()=>executeReadTool('resident','resident-test','getAdminAnalytics',{}),/not enabled/);
  await assert.rejects(()=>executeReadTool('rider','rider-test','getAdminAnalytics',{}),/not enabled/);
});

test('admin analytics tool summarizes users, residents, riders, zones, and service requests',async()=>{
  const client=db();
  const origFrom=client.from;
  const freshIso=new Date().toISOString();
  client.from=(table)=>({
    select(_cols,opts){
      if(opts?.head){
        return Promise.resolve({count:4,error:null});
      }
      return this;
    },
    order(){return this;},
    range:async()=>{
      if(table==='app_residents'){
        return {data:[
          {id:'res-1',locality:'SG Palya',latitude:12.933,longitude:77.605,communications_enabled:true},
          {id:'res-2',locality:'SG Palya',latitude:12.934,longitude:77.606,communications_enabled:false},
        ],error:null};
      }
      if(table==='app_riders'){
        return {data:[
          {id:'rider-1',name:'Ramesh',vehicle_number:'KA-01-1111',enabled:true},
          {id:'rider-2',name:'Suresh',vehicle_number:'KA-01-2222',enabled:false},
        ],error:null};
      }
      if(table==='app_rider_locations'){
        return {data:[{rider_id:'rider-1',received_at:freshIso,state:{status:'active'}}],error:null};
      }
      if(table==='app_resident_rider_assignments'){
        return {data:[{resident_id:'res-1',rider_id:'rider-1',assigned_by:'auto_geo'}],error:null};
      }
      if(table==='app_service_requests'){
        return {data:[
          {id:'req-1',status:'open',category:'MISSED_COLLECTION',assigned_rider_id:'rider-1'},
          {id:'req-2',status:'resolved',category:'OTHER',assigned_rider_id:'rider-1'},
        ],error:null};
      }
      if(table==='app_rider_streets')return {data:[{id:'s1',active:true}],error:null};
      if(table==='app_rider_zones')return {data:[{id:'z1',active:true,label:'SG Palya'}],error:null};
      return {data:[],error:null};
    },
  });
  try{
    const stats=await executeReadTool('admin','admin','getAdminAnalytics',{});
    assert.equal(stats.totalUsers,4);
    assert.equal(stats.residents.total,2);
    assert.equal(stats.residents.byLocality[0].locality,'SG Palya');
    assert.equal(stats.residents.byLocality[0].count,2);
    assert.equal(stats.riders.total,2);
    assert.equal(stats.riders.enabled,1);
    assert.equal(stats.riders.activeTracking,1);
    assert.equal(stats.assignments.autoGeo,1);
    assert.equal(stats.assignments.unassignedResidents,1);
    assert.equal(stats.coverage.activeZones,1);
    assert.equal(stats.serviceRequests.total,2);
    assert.equal(stats.serviceRequests.byStatus.open,1);
    assert.equal(stats.serviceRequests.byStatus.resolved,1);
  }finally{
    client.from=origFrom;
  }
});

test('residentVehicleStatus includes resident coordinates and distance to assigned rider',async()=>{
  const client=db();
  const origFrom=client.from;
  client.from=(table)=>({
    select(){return this;},
    eq(){return this;},
    maybeSingle:async()=>{
      if(table==='app_resident_rider_assignments'){
        return {data:{rider_id:'rider-1',app_riders:{id:'rider-1',name:'Ramesh',vehicle_number:'KA-01-1111'}},error:null};
      }
      if(table==='app_rider_locations'){
        return {data:{state:{latitude:12.935,longitude:77.606},received_at:new Date().toISOString()},error:null};
      }
      return {data:null,error:null};
    },
  });
  try{
    const status=await aiPilot.residentVehicleStatus({
      id:'res-1',latitude:12.933,longitude:77.605,street:'12th Main',locality:'SG Palya',
    });
    assert.equal(status.assigned,true);
    assert.equal(status.resident.latitude,12.933);
    assert.equal(status.resident.longitude,77.605);
    assert.equal(status.location.latitude,12.935);
    assert.ok(typeof status.distanceMeters==='number'&&status.distanceMeters>150&&status.distanceMeters<350);
  }finally{
    client.from=origFrom;
  }
});

test('admin sendDelayBroadcast supports all-user broadcast preview and delivery',async()=>{
  const store=require('../src/services/userStore');
  const notificationService=require('../src/services/notificationService');
  const firebase=require('../src/config/firebase');
  const origGetAll=store.getAllResidents;
  const origGetInternal=store.getResidentInternalById;
  const origEligible=notificationService.eligible;
  const origMessagingDesc=Object.getOwnPropertyDescriptor(firebase,'messaging');
  const sentMessages=[];

  store.getAllResidents=async()=>[
    {id:'res-1',name:'Asha',locality:'SG Palya',street:'1st Cross'},
    {id:'res-2',name:'Vikram',locality:'Indiranagar',street:'12th Main'},
  ];
  store.getResidentInternalById=async(id)=>({id,name:id,communicationsEnabled:true});
  notificationService.eligible=async(res)=>({
    current:{id:res.id,name:res.name,street:'1st Cross',communicationsEnabled:true},
    sessions:[{push_enabled:true,fcm_token:`tok-${res.id}`}],
    webPush:[],
  });
  Object.defineProperty(firebase,'messaging',{
    configurable:true,
    value:()=>({
      async send(msg){
        sentMessages.push(msg);
        return 'msg-1';
      },
    }),
  });

  try{
    const preview=await executeReadTool('admin','admin','sendDelayBroadcast',{
      allUsers:true,
      message:'Collection vehicles delayed by 30 minutes across Bengaluru',
      confirm:false,
    });
    assert.equal(preview.requiresConfirmation,true);
    assert.equal(preview.scope,'all');
    assert.equal(preview.matchedResidents,2);
    assert.equal(preview.eligiblePushResidents,2);
    assert.equal(sentMessages.length,0);

    const sent=await executeReadTool('admin','admin','sendDelayBroadcast',{
      allUsers:true,
      message:'Collection vehicles delayed by 30 minutes across Bengaluru',
      confirm:true,
    });
    assert.equal(sent.sent,true);
    assert.equal(sent.scope,'all');
    assert.equal(sent.residentsNotified,2);
    assert.equal(sentMessages.length,2);
    assert.equal(sentMessages[0].data.type,'waste_route_issue');
  }finally{
    store.getAllResidents=origGetAll;
    store.getResidentInternalById=origGetInternal;
    notificationService.eligible=origEligible;
    if(origMessagingDesc)Object.defineProperty(firebase,'messaging',origMessagingDesc);
    else delete firebase.messaging;
  }
});
