const express = require("express");
const adminController = require("../controllers/adminController");
const { requireAdmin } = require("../middleware/adminAuth");
const {
  handleValidationErrors,
  asyncHandler,
} = require("../middleware/errorHandler");
const { body } = require("express-validator");

const router = express.Router();
const pilotStore = require("../services/userStore");
const pilotDb = () => pilotStore.db();
const pilotResult = (query) => pilotStore.result(query);
router.get("/ai/analytics", requireAdmin, asyncHandler(async(req,res)=>{
  const data=await require("../services/aiPilotService").getAdminAnalytics();
  res.json({data});
}));
router.post("/ai/test", requireAdmin, asyncHandler(async(req,res)=>{
  const role=req.body.role;
  const targetId=role==="admin"?"admin":String(req.body.targetId||"");
  const prompt=String(req.body.prompt||"").trim();
  const history=Array.isArray(req.body.history)?req.body.history:[];
  if(!["resident","rider","admin"].includes(role)||!targetId||prompt.length<2||prompt.length>1000)
    return res.status(400).json({message:"Choose an account or admin analytics and enter a prompt of 2–1000 characters"});
  const result=await require("../services/aiAdminTestService").run({role,targetId,prompt,history});
  res.json({data:result});
}));
router.post("/ai/live-session", requireAdmin, asyncHandler(async(req,res)=>{
  const role=req.body.role;
  const targetId=role==="admin"?"admin":String(req.body.targetId||"");
  if(!["resident","rider","admin"].includes(role)||!targetId)
    return res.status(400).json({message:"Choose resident, rider, or admin analytics for the Live voice test"});
  const data=await require("../services/aiAdminLiveService").createSession(role,targetId);
  res.json({data});
}));
router.post("/ai/live-tool", requireAdmin, asyncHandler(async(req,res)=>{
  const {role,targetId,name}=req.body;
  const selectedId=role==="admin"?"admin":String(targetId||"");
  if(!["resident","rider","admin"].includes(role)||!selectedId||typeof name!=="string")
    return res.status(400).json({message:"Invalid Live tool request"});
  const data=await require("../services/aiAdminLiveService").runTool({
    adminToken:req.adminToken,role,targetId:selectedId,name,
    args:req.body.arguments&&typeof req.body.arguments==="object"?req.body.arguments:{},
    spokenText:String(req.body.spokenText||"").slice(0,500),
  });
  res.json({data});
}));

router.get("/ai/assignments", requireAdmin, asyncHandler(async (req,res)=>{
  const rows=await pilotResult(pilotDb().from("app_resident_rider_assignments")
    .select("resident_id,rider_id,assigned_by,created_at,updated_at,app_residents(name,phone_number,street,locality),app_riders(name,vehicle_number)").order("updated_at",{ascending:false}));
  res.json({data:rows});
}));
router.post("/ai/assignments/sync", requireAdmin, asyncHandler(async(req,res)=>{
  const data=await require("../services/riderAssignmentService").syncAutoAssignments();
  res.json({data});
}));
router.put("/ai/assignments/:residentId", requireAdmin, asyncHandler(async(req,res)=>{
  const riderId=String(req.body.riderId||"");
  if(!riderId)return res.status(400).json({message:"riderId is required"});
  const assignmentService=require("../services/riderAssignmentService");
  const data=await pilotResult(pilotDb().from("app_resident_rider_assignments").upsert({resident_id:req.params.residentId,rider_id:riderId,assigned_by:"admin",updated_at:new Date().toISOString()},{onConflict:"resident_id"}).select().single());
  await assignmentService.backfillUnassignedOpenRequests(req.params.residentId,riderId);
  res.json({data});
}));
router.delete("/ai/assignments/:residentId", requireAdmin, asyncHandler(async(req,res)=>{
  await pilotResult(pilotDb().from("app_resident_rider_assignments").delete().eq("resident_id",req.params.residentId));
  res.json({success:true});
}));
router.get("/ai/riders/:riderId/zones", requireAdmin, asyncHandler(async(req,res)=>{
  const rows=await pilotResult(pilotDb().from("app_rider_zones").select("*").eq("rider_id",req.params.riderId).order("created_at",{ascending:false}));
  res.json({data:rows});
}));
router.post("/ai/riders/:riderId/zones", requireAdmin, asyncHandler(async(req,res)=>{
  const assignmentService=require("../services/riderAssignmentService");
  const zonePayload=assignmentService.validateZonePayload(req.body);
  const rider=await pilotResult(pilotDb().from("app_riders").select("id").eq("id",req.params.riderId).maybeSingle());
  if(!rider)return res.status(404).json({message:"Rider not found"});
  const row=await pilotResult(pilotDb().from("app_rider_zones").insert({rider_id:req.params.riderId,...zonePayload}).select().single());
  const sync=await assignmentService.syncAutoAssignments();
  res.status(201).json({data:row,sync});
}));
router.patch("/ai/zones/:zoneId", requireAdmin, asyncHandler(async(req,res)=>{
  if(typeof req.body.active!=="boolean")return res.status(400).json({message:"active must be boolean"});
  const row=await pilotResult(pilotDb().from("app_rider_zones").update({active:req.body.active,updated_at:new Date().toISOString()}).eq("id",req.params.zoneId).select().maybeSingle());
  if(!row)return res.status(404).json({message:"Rider zone not found"});
  const sync=await require("../services/riderAssignmentService").syncAutoAssignments();
  res.json({data:row,sync});
}));
router.delete("/ai/zones/:zoneId", requireAdmin, asyncHandler(async(req,res)=>{
  const removed=await pilotResult(pilotDb().from("app_rider_zones").delete().eq("id",req.params.zoneId).select("id"));
  if(!removed.length)return res.status(404).json({message:"Rider zone not found"});
  const sync=await require("../services/riderAssignmentService").syncAutoAssignments();
  res.json({success:true,sync});
}));
router.get("/ai/riders/:riderId/streets", requireAdmin, asyncHandler(async(req,res)=>{
  const rows=await pilotResult(pilotDb().from("app_rider_streets").select("*").eq("rider_id",req.params.riderId).order("street_name"));
  res.json({data:rows});
}));
router.post("/ai/riders/:riderId/streets", requireAdmin, asyncHandler(async(req,res)=>{
  const streetName=String(req.body.streetName||"").trim();
  const locality=String(req.body.locality||"").trim();
  if(!streetName||streetName.length>160||locality.length>160)return res.status(400).json({message:"Provide a street name and valid locality"});
  const row=await pilotResult(pilotDb().from("app_rider_streets").insert({rider_id:req.params.riderId,street_name:streetName,locality}).select().single());
  res.status(201).json({data:row});
}));
router.patch("/ai/streets/:streetId", requireAdmin, asyncHandler(async(req,res)=>{
  if(typeof req.body.active!=="boolean")return res.status(400).json({message:"active must be boolean"});
  const row=await pilotResult(pilotDb().from("app_rider_streets").update({active:req.body.active,updated_at:new Date().toISOString()}).eq("id",req.params.streetId).select().maybeSingle());
  if(!row)return res.status(404).json({message:"Street assignment not found"});
  res.json({data:row});
}));
router.get("/ai/requests", requireAdmin, asyncHandler(async(req,res)=>{
  const data=await pilotResult(pilotDb().from("app_service_requests").select("*,app_residents(name,phone_number),app_riders(name)").order("created_at",{ascending:false}).limit(200));
  res.json({data});
}));
router.patch("/ai/requests/:id", requireAdmin, asyncHandler(async(req,res)=>{
  const allowed=new Set(["acknowledged","in_progress","resolved","rejected"]);
  if(!allowed.has(req.body.status))return res.status(400).json({message:"Invalid request status"});
  const now=new Date().toISOString();
  const update={status:req.body.status,updated_at:now,resolution_note:String(req.body.resolutionNote||"").slice(0,1000)||null};
  if(req.body.status==="resolved")update.resolved_at=now;
  const row=await pilotResult(pilotDb().from("app_service_requests").update(update).eq("id",req.params.id).select("id,status,updated_at,resolved_at").maybeSingle());
  if(!row)return res.status(404).json({message:"Service request not found"});
  res.json({data:row});
}));

router.post(
  "/login",
  [body("username").notEmpty(), body("password").notEmpty()],
  handleValidationErrors,
  asyncHandler((req, res) => adminController.login(req, res)),
);

router.post(
  "/logout",
  requireAdmin,
  asyncHandler((req, res) => adminController.logout(req, res)),
);

router.get(
  "/overview",
  requireAdmin,
  asyncHandler((req, res) => adminController.getOverview(req, res)),
);

router.get(
  "/residents",
  requireAdmin,
  asyncHandler((req, res) => adminController.getResidents(req, res)),
);

router.get(
  "/mock-otp-requests",
  requireAdmin,
  asyncHandler((req, res) => adminController.getMockOtpRequests(req, res)),
);

router.get(
  "/logs",
  requireAdmin,
  asyncHandler((req, res) => adminController.getLogs(req, res)),
);

router.patch(
  "/settings",
  requireAdmin,
  asyncHandler((req, res) => adminController.updateSettings(req, res)),
);

router.post(
  "/residents",
  requireAdmin,
  asyncHandler((req, res) => adminController.createResident(req, res)),
);

router.put(
  "/residents/:id",
  requireAdmin,
  asyncHandler((req, res) => adminController.updateResident(req, res)),
);

router.delete(
  "/residents/:id",
  requireAdmin,
  asyncHandler((req, res) => adminController.deleteResident(req, res)),
);

router.patch(
  "/residents/:id/communications",
  requireAdmin,
  [body("enabled").isBoolean()],
  handleValidationErrors,
  asyncHandler((req, res) =>
    adminController.updateResidentCommunications(req, res),
  ),
);

router.post(
  "/residents/:id/test-push",
  requireAdmin,
  [body("installationId").isString().isLength({ min: 16, max: 128 })],
  handleValidationErrors,
  asyncHandler((req, res) => adminController.testPush(req, res)),
);

router.post(
  "/residents/:id/test-web-push",
  requireAdmin,
  asyncHandler((req, res) => adminController.testWebPush(req, res)),
);

router.post(
  "/residents/:id/test-call",
  requireAdmin,
  asyncHandler((req, res) => adminController.testCall(req, res)),
);

router.post(
  "/riders",
  requireAdmin,
  [body("driverId").notEmpty()],
  handleValidationErrors,
  asyncHandler((req, res) => adminController.addRider(req, res)),
);

router.delete(
  "/riders/:id",
  requireAdmin,
  asyncHandler((req, res) => adminController.removeRider(req, res)),
);

router.get(
  "/riders/:id/events",
  requireAdmin,
  asyncHandler((req, res) => adminController.getRiderEvents(req, res)),
);

router.get(
  "/riders/:id/presence",
  requireAdmin,
  asyncHandler((req, res) => adminController.getRiderPresence(req, res)),
);

router.post(
  "/riders/:id/silent-ping",
  requireAdmin,
  asyncHandler((req, res) => adminController.sendRiderSilentPing(req, res)),
);

router.delete(
  "/riders/:id/device-token",
  requireAdmin,
  [body("installationId").isString().isLength({ min: 16, max: 128 })],
  handleValidationErrors,
  asyncHandler((req, res) => adminController.removeRiderDeviceToken(req, res)),
);

router.put(
  "/riders/:id",
  requireAdmin,
  asyncHandler(async (req, res) =>
    res.json({
      data: await require("../services/userStore").updateDriver(
        req.params.id,
        req.body,
      ),
    }),
  ),
);

router.get(
  "/tracking",
  requireAdmin,
  asyncHandler(async (req, res) =>
    res.json({
      driver: require("../services/settingsStore").isTrackingEnabledStatus()
        ? await require("../services/driverService").getDriverState()
        : [],
    }),
  ),
);
module.exports = router;
