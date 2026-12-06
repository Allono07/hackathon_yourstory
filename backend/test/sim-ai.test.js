const test = require("node:test");
const assert = require("node:assert/strict");
const simAi = require("../src/services/simAiService");

test("simAiService builds isolated simulation setup per role", () => {
  const resSetup = simAi.buildSimSetup("gemini-live-test", "resident");
  assert.deepEqual(
    resSetup.tools[0].functionDeclarations.map((d) => d.name),
    [
      "getVehicleStatus",
      "getMyReports",
      "prepareMissedCollectionReport",
      "confirmPreparedAction",
      "cancelPreparedAction",
    ],
  );

  const riderSetup = simAi.buildSimSetup("gemini-live-test", "rider");
  assert.deepEqual(
    riderSetup.tools[0].functionDeclarations.map((d) => d.name),
    [
      "getAssignedRoute",
      "getPendingRequests",
      "prepareCollectionStatusUpdate",
      "prepareServiceRequestStatusUpdate",
      "confirmPreparedAction",
      "cancelPreparedAction",
    ],
  );

  const adminSetup = simAi.buildSimSetup("gemini-live-test", "admin");
  assert.deepEqual(
    adminSetup.tools[0].functionDeclarations.map((d) => d.name),
    ["getAdminAnalytics"],
  );
});

test("simAiService executeSimTool enforces role boundaries and mutates simulation snapshot safely", () => {
  const state = simAi.normalizeSimState({
    online: true,
    home: [12.9716, 77.5946],
    truck: [12.973, 77.595],
    assignedRiderId: "rider-central-01",
    assignedRiderName: "Allen",
    assignedVehicleNumber: "KA-01-1234",
    assignedZoneLabel: "MG Road",
    zones: [{ riderId: "rider-central-01", active: true }],
    serviceRequests: [],
  });

  // Resident cannot invoke admin analytics
  assert.throws(
    () => simAi.executeSimTool("resident", "getAdminAnalytics", {}, state, []),
    /not allowed/,
  );

  const mutations = [];
  const prep = simAi.executeSimTool(
    "resident",
    "prepareMissedCollectionReport",
    { description: "Missed pickup near park" },
    state,
    mutations,
  );
  assert.equal(prep.requiresConfirmation, true);
  assert.equal(mutations[0].type, "prepare_voice_action");

  const conf = simAi.executeSimTool(
    "resident",
    "confirmPreparedAction",
    {},
    state,
    mutations,
  );
  assert.equal(conf.saved, true);
  assert.equal(mutations[1].type, "confirm_voice_action");

  const analytics = simAi.executeSimTool("admin", "getAdminAnalytics", {}, state, []);
  assert.equal(analytics.totalUsers, 48);
  assert.equal(analytics.riders.onlineInSimulation, 1);
});
