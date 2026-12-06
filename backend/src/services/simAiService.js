const geolib = require("geolib");

const GEMINI_TOKEN_URL =
  "https://generativelanguage.googleapis.com/v1beta/auth_tokens";
const GEMINI_GENERATE_BASE =
  "https://generativelanguage.googleapis.com/v1beta/models";

const SIM_TOOLS = {
  getVehicleStatus: {
    name: "getVehicleStatus",
    description:
      "Get the simulated resident's assigned rider, vehicle number, assignment mode, and live truck distance.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  getMyReports: {
    name: "getMyReports",
    description: "List the simulated resident's submitted service requests.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  prepareMissedCollectionReport: {
    name: "prepareMissedCollectionReport",
    description:
      "Prepare a simulated missed-collection report. Read back the summary and ask the resident to confirm before calling confirmPreparedAction.",
    parameters: {
      type: "OBJECT",
      properties: {
        description: { type: "STRING" },
        streetName: { type: "STRING" },
        locality: { type: "STRING" },
      },
      required: ["description"],
    },
  },
  getAssignedRoute: {
    name: "getAssignedRoute",
    description: "List simulated streets assigned to the active rider.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  getPendingRequests: {
    name: "getPendingRequests",
    description: "List simulated pending service requests assigned to the rider.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
  prepareCollectionStatusUpdate: {
    name: "prepareCollectionStatusUpdate",
    description:
      "Prepare marking an assigned simulated street as collected. Wait for spoken/explicit confirmation before calling confirmPreparedAction.",
    parameters: {
      type: "OBJECT",
      properties: {
        streetId: { type: "STRING" },
        note: { type: "STRING" },
      },
      required: ["streetId"],
    },
  },
  prepareServiceRequestStatusUpdate: {
    name: "prepareServiceRequestStatusUpdate",
    description:
      "Prepare marking an assigned simulated service request as in_progress or resolved. Wait for explicit confirmation before calling confirmPreparedAction.",
    parameters: {
      type: "OBJECT",
      properties: {
        requestId: { type: "STRING" },
        status: { type: "STRING", enum: ["in_progress", "resolved"] },
        note: { type: "STRING" },
      },
      required: ["requestId", "status"],
    },
  },
  confirmPreparedAction: {
    name: "confirmPreparedAction",
    description:
      "Commit the currently prepared simulation action after explicit user confirmation.",
    parameters: {
      type: "OBJECT",
      properties: {
        confirmationId: { type: "STRING" },
      },
      required: [],
    },
  },
  cancelPreparedAction: {
    name: "cancelPreparedAction",
    description: "Cancel the currently prepared simulation action.",
    parameters: {
      type: "OBJECT",
      properties: {
        confirmationId: { type: "STRING" },
      },
      required: [],
    },
  },
  getAdminAnalytics: {
    name: "getAdminAnalytics",
    description:
      "Return live simulated platform analytics: total users, residents, riders, online tracking status, zones, and service request breakdown.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
};

function declarationsForRole(role) {
  if (role === "resident") {
    return [
      SIM_TOOLS.getVehicleStatus,
      SIM_TOOLS.getMyReports,
      SIM_TOOLS.prepareMissedCollectionReport,
      SIM_TOOLS.confirmPreparedAction,
      SIM_TOOLS.cancelPreparedAction,
    ];
  }
  if (role === "rider") {
    return [
      SIM_TOOLS.getAssignedRoute,
      SIM_TOOLS.getPendingRequests,
      SIM_TOOLS.prepareCollectionStatusUpdate,
      SIM_TOOLS.prepareServiceRequestStatusUpdate,
      SIM_TOOLS.confirmPreparedAction,
      SIM_TOOLS.cancelPreparedAction,
    ];
  }
  return [SIM_TOOLS.getAdminAnalytics];
}

function instructionForRole(role) {
  if (role === "admin") {
    return "You are TrashBuddy Admin Analytics Assistant on the live simulation dashboard. Speak concisely and use getAdminAnalytics to report user counts, resident counts, riders, geo-zone assignments, and service request metrics. State only tool-returned data.";
  }
  if (role === "rider") {
    return "You are TrashBuddy, your Bengaluru collection rider assistant (simulation mode). Be concise for noisy streets and handle Kannada, Hindi, English, or code-switched speech. Use getAssignedRoute and getPendingRequests for facts. Before recording a collected street (prepareCollectionStatusUpdate) or updating a request to in_progress/resolved (prepareServiceRequestStatusUpdate), read back the exact summary and wait for clear confirmation before calling confirmPreparedAction.";
  }
  return "You are TrashBuddy, your Bengaluru BBMP collection vehicle tracking assistant (simulation mode). Speak warmly and concisely in Kannada, Hindi, English, or code-switched speech. Use getVehicleStatus and getMyReports for facts. For a missed pickup report, call prepareMissedCollectionReport, read the summary aloud, and wait for clear confirmation before calling confirmPreparedAction.";
}

function buildSimSetup(model, role) {
  return {
    model: `models/${model}`,
    sessionResumption: {},
    generationConfig: { responseModalities: ["AUDIO"] },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    systemInstruction: {
      parts: [{ text: instructionForRole(role) }],
    },
    tools: [{ functionDeclarations: declarationsForRole(role) }],
  };
}

async function createSimLiveSession(role) {
  if (!["resident", "rider", "admin"].includes(role)) {
    throw Object.assign(new Error("Invalid simulation AI role"), {
      statusCode: 400,
    });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  const model = String(process.env.GEMINI_LIVE_MODEL || "").replace(
    /^models\//,
    "",
  );
  if (!apiKey || !model) {
    throw Object.assign(
      new Error("GEMINI_API_KEY or GEMINI_LIVE_MODEL is not configured on the backend"),
      { statusCode: 503 },
    );
  }
  const now = Date.now();
  const expiresAt = new Date(now + 10 * 60_000).toISOString();
  const setup = buildSimSetup(model, role);

  let response;
  try {
    response = await fetch(GEMINI_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        uses: 1,
        expireTime: expiresAt,
        newSessionExpireTime: new Date(now + 60_000).toISOString(),
        bidiGenerateContentSetup: setup,
      }),
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      throw Object.assign(
        new Error("Gemini Live session setup timed out. Please try again."),
        { statusCode: 504 },
      );
    }
    throw Object.assign(new Error("Could not reach Gemini Live"), {
      statusCode: 502,
    });
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.name) {
    throw Object.assign(
      new Error(data.error?.message || "Could not provision Gemini Live session"),
      { statusCode: [402, 429].includes(response.status) ? response.status : 502 },
    );
  }

  return {
    token: data.name,
    model,
    role,
    expiresAt: data.expireTime || expiresAt,
    setup,
  };
}

function normalizeSimState(raw = {}) {
  const home =
    Array.isArray(raw.home) && raw.home.length === 2
      ? [Number(raw.home[0]) || 12.9716, Number(raw.home[1]) || 77.5946]
      : [12.9716, 77.5946];
  const truck =
    Array.isArray(raw.truck) && raw.truck.length === 2
      ? [Number(raw.truck[0]) || 12.975, Number(raw.truck[1]) || 77.598]
      : [12.975, 77.598];
  return {
    online: Boolean(raw.online),
    arrived: Boolean(raw.arrived),
    home,
    homeAddress: String(raw.homeAddress || "Bengaluru").slice(0, 160),
    truck,
    assignedRiderId: raw.assignedRiderId ? String(raw.assignedRiderId) : null,
    assignedRiderName: String(raw.assignedRiderName || "").slice(0, 120),
    assignedVehicleNumber: String(raw.assignedVehicleNumber || "").slice(0, 40),
    assignedZoneLabel: String(raw.assignedZoneLabel || "").slice(0, 120),
    assignmentMode: String(raw.assignmentMode || "auto_geo"),
    notifications: Number(raw.notifications || 0),
    calls: Number(raw.calls || 0),
    zones: Array.isArray(raw.zones) ? raw.zones.slice(0, 20) : [],
    riderStreets: Array.isArray(raw.riderStreets)
      ? raw.riderStreets.slice(0, 50)
      : [],
    serviceRequests: Array.isArray(raw.serviceRequests)
      ? raw.serviceRequests.slice(0, 50)
      : [],
    pendingVoiceAction: raw.pendingVoiceAction || null,
    aiStats: {
      residentsCount: Number(raw.aiStats?.residentsCount || 42),
      ridersCount: Number(raw.aiStats?.ridersCount || 6),
    },
  };
}

function executeSimTool(role, name, args = {}, state, mutations = []) {
  const allowed = new Set(declarationsForRole(role).map((d) => d.name));
  if (!allowed.has(name)) {
    throw new Error(`Tool ${name} is not allowed for ${role}`);
  }

  if (name === "getVehicleStatus") {
    const d = geolib.getDistance(
      { latitude: state.home[0], longitude: state.home[1] },
      { latitude: state.truck[0], longitude: state.truck[1] },
    );
    return {
      assigned: Boolean(state.assignedRiderId),
      assignmentMode: state.assignmentMode,
      zone: state.assignedZoneLabel,
      vehicle: state.assignedRiderId
        ? {
            riderId: state.assignedRiderId,
            riderName: state.assignedRiderName,
            vehicleNumber: state.assignedVehicleNumber,
          }
        : null,
      online: state.online,
      arrived: state.arrived,
      distanceMeters: state.online ? d : null,
      resident: {
        latitude: state.home[0],
        longitude: state.home[1],
        street: state.homeAddress,
      },
      location: state.online
        ? { latitude: state.truck[0], longitude: state.truck[1] }
        : null,
    };
  }

  if (name === "getMyReports") {
    return { count: state.serviceRequests.length, requests: state.serviceRequests };
  }

  if (name === "prepareMissedCollectionReport") {
    const description = String(args.description || "").trim();
    if (description.length < 3) {
      throw new Error("Describe the missed collection in at least 3 characters");
    }
    const street = String(args.streetName || state.homeAddress).slice(0, 160);
    const locality = String(
      args.locality || state.assignedZoneLabel || "Bengaluru",
    ).slice(0, 160);
    const summary = `Missed collection report: ${description} (${street})`;
    const action = {
      kind: "create_service_request",
      summary,
      payload: { description, street, locality },
    };
    state.pendingVoiceAction = action;
    mutations.push({ type: "prepare_voice_action", action });
    return { requiresConfirmation: true, confirmationId: "sim-pending", summary };
  }

  if (name === "getAssignedRoute") {
    const riderId = state.assignedRiderId || state.zones[0]?.riderId || "rider-central-01";
    const streets = state.riderStreets.filter((s) => s.riderId === riderId);
    return { count: streets.length, streets };
  }

  if (name === "getPendingRequests") {
    const riderId = state.assignedRiderId || state.zones[0]?.riderId || "rider-central-01";
    const requests = state.serviceRequests.filter(
      (r) =>
        r.assignedRiderId === riderId &&
        ["open", "acknowledged", "in_progress"].includes(r.status),
    );
    return { count: requests.length, requests };
  }

  if (name === "prepareCollectionStatusUpdate") {
    const riderId = state.assignedRiderId || state.zones[0]?.riderId || "rider-central-01";
    const street = state.riderStreets.find(
      (s) => s.id === String(args.streetId || "") && s.riderId === riderId,
    );
    if (!street) throw new Error("That street is not assigned to the rider");
    const note = String(args.note || "").trim().slice(0, 500);
    const summary = `Mark ${street.name}, ${street.locality} as collected${note ? ` (${note})` : ""}`;
    const action = {
      kind: "complete_street",
      summary,
      payload: { streetId: street.id, streetName: street.name, note },
    };
    state.pendingVoiceAction = action;
    mutations.push({ type: "prepare_voice_action", action });
    return { requiresConfirmation: true, confirmationId: "sim-pending", summary };
  }

  if (name === "prepareServiceRequestStatusUpdate") {
    const riderId = state.assignedRiderId || state.zones[0]?.riderId || "rider-central-01";
    const status = String(args.status || "").trim().toLowerCase();
    if (!["in_progress", "resolved"].includes(status)) {
      throw new Error("Status must be in_progress or resolved");
    }
    const reqRow = state.serviceRequests.find(
      (r) => r.id === String(args.requestId || "") && r.assignedRiderId === riderId,
    );
    if (!reqRow) throw new Error("Service request not found for this rider");
    const note = String(args.note || "").trim().slice(0, 500);
    const summary = `Mark ${reqRow.id} (${reqRow.street}) as ${status.replace("_", " ")}`;
    const action = {
      kind: "update_service_request",
      summary,
      payload: { requestId: reqRow.id, status, note },
    };
    state.pendingVoiceAction = action;
    mutations.push({ type: "prepare_voice_action", action });
    return { requiresConfirmation: true, confirmationId: "sim-pending", summary };
  }

  if (name === "confirmPreparedAction") {
    if (!state.pendingVoiceAction) {
      throw new Error("No action is waiting for confirmation");
    }
    const action = state.pendingVoiceAction;
    state.pendingVoiceAction = null;
    mutations.push({ type: "confirm_voice_action" });
    return { saved: true, confirmedAction: action.summary };
  }

  if (name === "cancelPreparedAction") {
    state.pendingVoiceAction = null;
    mutations.push({ type: "cancel_voice_action" });
    return { cancelled: true };
  }

  if (name === "getAdminAnalytics") {
    const byStatus = { open: 0, acknowledged: 0, in_progress: 0, resolved: 0, rejected: 0 };
    for (const r of state.serviceRequests) {
      if (r.status in byStatus) byStatus[r.status] += 1;
    }
    return {
      totalUsers: state.aiStats.residentsCount + state.aiStats.ridersCount,
      residents: {
        total: state.aiStats.residentsCount,
        currentZone: state.assignedZoneLabel,
        assignmentMode: state.assignmentMode,
      },
      riders: {
        total: state.aiStats.ridersCount,
        onlineInSimulation: state.online ? 1 : 0,
        activeVehicle: state.assignedVehicleNumber || "Unassigned",
      },
      coverage: {
        activeZones: state.zones.filter((z) => z.active !== false).length,
        streetsCollected: state.riderStreets.filter((s) => s.collected).length,
        streetsTotal: state.riderStreets.length,
      },
      serviceRequests: {
        total: state.serviceRequests.length,
        byStatus,
      },
      alerts: { pushSent: state.notifications, voiceCalls: state.calls },
    };
  }

  throw new Error(`Unsupported tool ${name}`);
}

async function runSimChat({ role, prompt, simState }) {
  if (!["resident", "rider", "admin"].includes(role)) {
    throw Object.assign(new Error("Invalid simulation AI role"), {
      statusCode: 400,
    });
  }
  const cleanPrompt = String(prompt || "").trim();
  if (cleanPrompt.length < 1 || cleanPrompt.length > 1000) {
    throw Object.assign(new Error("Enter a prompt between 1 and 1000 characters"), {
      statusCode: 400,
    });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  const model = String(
    process.env.GEMINI_TEST_MODEL || "gemini-2.5-flash",
  ).replace(/^models\//, "");
  if (!apiKey) {
    throw Object.assign(
      new Error("GEMINI_API_KEY is not configured on the backend"),
      { statusCode: 503 },
    );
  }

  const workingState = normalizeSimState(simState);
  const declarations = declarationsForRole(role);
  const contents = [{ role: "user", parts: [{ text: cleanPrompt }] }];
  const toolCalls = [];
  const mutations = [];

  for (let round = 0; round < 4; round++) {
    let response;
    try {
      response = await fetch(
        `${GEMINI_GENERATE_BASE}/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: instructionForRole(role) }],
            },
            contents,
            tools: [{ functionDeclarations: declarations }],
          }),
          signal: AbortSignal.timeout(30000),
        },
      );
    } catch (error) {
      if (error.name === "TimeoutError" || error.name === "AbortError") {
        throw Object.assign(new Error("Gemini request timed out"), {
          statusCode: 504,
        });
      }
      throw Object.assign(new Error("Could not reach Gemini"), { statusCode: 502 });
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw Object.assign(
        new Error(data.error?.message || `Gemini request failed (${response.status})`),
        { statusCode: [402, 429].includes(response.status) ? response.status : 502 },
      );
    }

    const parts = data.candidates?.[0]?.content?.parts || [];
    const calls = parts.filter((p) => p.functionCall?.name);
    const text = parts
      .filter((p) => typeof p.text === "string")
      .map((p) => p.text)
      .join("\n")
      .trim();

    if (!calls.length) {
      return {
        answer: text || "No response text returned.",
        toolCalls,
        mutations,
      };
    }

    contents.push({ role: "model", parts });
    const responseParts = [];
    for (const part of calls) {
      const name = part.functionCall.name;
      const args = part.functionCall.args || {};
      try {
        const result = executeSimTool(role, name, args, workingState, mutations);
        toolCalls.push({ name, ok: true, result });
        responseParts.push({ functionResponse: { name, response: result } });
      } catch (error) {
        toolCalls.push({ name, ok: false, error: error.message });
        responseParts.push({
          functionResponse: { name, response: { error: error.message } },
        });
      }
    }
    contents.push({ role: "user", parts: responseParts });
  }

  return {
    answer: "Tool-call limit reached. Try a more specific prompt.",
    toolCalls,
    mutations,
  };
}

module.exports = {
  buildSimSetup,
  createSimLiveSession,
  normalizeSimState,
  executeSimTool,
  runSimChat,
};
