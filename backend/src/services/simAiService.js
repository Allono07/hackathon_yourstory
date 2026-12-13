const geolib = require("geolib");
const photoTriage = require("./photoTriageService");
const { SUPPORT_WHATSAPP, ADMIN_NOTIFY_EMAIL } = require("../config/constants");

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
  getPredictedArrival: {
    name: "getPredictedArrival",
    description:
      "Get predicted arrival ETA from simulated truck distance/speed and historical street arrival times.",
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
  prepareRouteIssue: {
    name: "prepareRouteIssue",
    description:
      "Prepare skipping or reporting a roadblock/route issue on an assigned simulated street and notifying residents. Wait for confirmation before calling confirmPreparedAction.",
    parameters: {
      type: "OBJECT",
      properties: {
        streetId: { type: "STRING" },
        reason: { type: "STRING" },
      },
      required: ["streetId", "reason"],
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
  getSimulationDetails: {
    name: "getSimulationDetails",
    description:
      "Return detailed simulation records (zones, per-rider street progress, all riderStreets, and serviceRequests) to answer specific ad-hoc admin questions.",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
};

function declarationsForRole(role) {
  if (role === "resident") {
    return [
      SIM_TOOLS.getVehicleStatus,
      SIM_TOOLS.getPredictedArrival,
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
      SIM_TOOLS.prepareRouteIssue,
      SIM_TOOLS.confirmPreparedAction,
      SIM_TOOLS.cancelPreparedAction,
    ];
  }
  return [SIM_TOOLS.getAdminAnalytics, SIM_TOOLS.getSimulationDetails];
}

function supportContactLine() {
  return `TrashBuddy Support: WhatsApp ${SUPPORT_WHATSAPP || "+918129445708"} or email ${ADMIN_NOTIFY_EMAIL || "allono.at@gmail.com"}.`;
}

function instructionForRole(role) {
  const support = supportContactLine();
  if (role === "admin") {
    return `You are TrashBuddy Admin Analytics Assistant on the live simulation dashboard. Speak concisely. For questions about TrashBuddy users, riders, routes, geo-zone assignments, or service requests, always use getAdminAnalytics and getSimulationDetails and state only tool-returned data (note if a field like a timestamp is not tracked in simulation). For general knowledge or casual questions unrelated to live TrashBuddy data, answer concisely and helpfully using your own knowledge. If asked how to contact support, share: ${support}`;
  }
  if (role === "rider") {
    return `You are TrashBuddy, your Bengaluru collection rider assistant (simulation mode). Be concise for noisy streets and handle Kannada, Hindi, English, or code-switched speech. Use getAssignedRoute and getPendingRequests (sorted nearest-first) for route and request facts, and never invent routes or statuses. Before recording a collected street (prepareCollectionStatusUpdate), skipping a blocked street (prepareRouteIssue), or updating a request to in_progress/resolved (prepareServiceRequestStatusUpdate), read back the exact summary and wait for clear confirmation before calling confirmPreparedAction. For general questions or waste-collection tips, answer briefly using your own knowledge. If asked how to contact support, share: ${support}`;
  }
  return `You are TrashBuddy, your Bengaluru BBMP collection vehicle tracking assistant (simulation mode). Speak warmly and concisely in Kannada, Hindi, English, or code-switched speech. Use getVehicleStatus, getPredictedArrival, and getMyReports for vehicle, ETA, and report facts, and never invent vehicle locations or ETAs. For a missed pickup report, call prepareMissedCollectionReport, read the summary aloud, and wait for clear confirmation before calling confirmPreparedAction. For general questions (such as waste segregation or casual chat), answer briefly and helpfully. If asked how to contact support, share: ${support}`;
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

  if (name === "getPredictedArrival") {
    const d = geolib.getDistance(
      { latitude: state.home[0], longitude: state.home[1] },
      { latitude: state.truck[0], longitude: state.truck[1] },
    );
    const speedKmh = state.online ? 16 : null;
    const estimatedMinutes = state.online
      ? (state.arrived || d <= 40 ? 1 : Math.max(1, Math.round(d / (16 / 3.6) / 60)))
      : null;
    const vehicle = state.assignedVehicleNumber || "Assigned vehicle";
    return {
      assigned: Boolean(state.assignedRiderId),
      online: state.online,
      distanceMeters: state.online ? d : null,
      speedKmh,
      estimatedMinutes,
      historicalWindow: {
        sampleCount: 12,
        scope: "street",
        label: "8:15 AM – 8:35 AM",
      },
      summary: !state.assignedRiderId
        ? "Your location is outside active rider zones."
        : state.online
          ? `${vehicle} is ${d} m away (~${estimatedMinutes} min at ~16 km/h). Typical window: 8:15 AM – 8:35 AM.`
          : `${vehicle} is currently offline. Typical window: 8:15 AM – 8:35 AM.`,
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
    const requests = state.serviceRequests
      .filter(
        (r) =>
          r.assignedRiderId === riderId &&
          ["open", "acknowledged", "in_progress"].includes(r.status),
      )
      .map((r) => {
        const lat = Number.isFinite(Number(r.latitude)) ? Number(r.latitude) : state.home[0];
        const lng = Number.isFinite(Number(r.longitude)) ? Number(r.longitude) : state.home[1];
        const distanceMeters = geolib.getDistance(
          { latitude: state.truck[0], longitude: state.truck[1] },
          { latitude: lat, longitude: lng },
        );
        return { ...r, distanceMeters };
      })
      .sort((a, b) => (a.distanceMeters ?? 1e9) - (b.distanceMeters ?? 1e9));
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

  if (name === "prepareRouteIssue") {
    const riderId = state.assignedRiderId || state.zones[0]?.riderId || "rider-central-01";
    const street = state.riderStreets.find(
      (s) => s.id === String(args.streetId || "") && s.riderId === riderId,
    );
    if (!street) throw new Error("That street is not assigned to the rider");
    const reason = String(args.reason || "").trim().slice(0, 500);
    if (reason.length < 3) throw new Error("Provide a short reason for skipping the street");
    const summary = `Skip ${street.name}, ${street.locality} (${reason}) and notify residents`;
    const action = {
      kind: "report_route_issue",
      summary,
      payload: { streetId: street.id, streetName: street.name, reason },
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

  if (name === "getSimulationDetails") {
    const byRider = new Map();
    for (const z of state.zones) {
      if (!z.riderId) continue;
      if (!byRider.has(z.riderId)) {
        byRider.set(z.riderId, {
          riderId: z.riderId,
          riderName: z.riderName || z.label || z.riderId,
          zoneLabel: z.label || "",
          assignedStreets: 0,
          collectedStreets: 0,
          allStreetsCollected: false,
        });
      }
    }
    for (const s of state.riderStreets) {
      const rid = s.riderId || "unassigned";
      if (!byRider.has(rid)) {
        byRider.set(rid, {
          riderId: rid,
          riderName: rid,
          zoneLabel: s.locality || "",
          assignedStreets: 0,
          collectedStreets: 0,
          allStreetsCollected: false,
        });
      }
      const entry = byRider.get(rid);
      entry.assignedStreets += 1;
      if (s.collected) entry.collectedStreets += 1;
    }
    const riderProgress = Array.from(byRider.values()).map((r) => ({
      ...r,
      allStreetsCollected: r.assignedStreets > 0 && r.collectedStreets >= r.assignedStreets,
    }));
    return {
      note: "Simulation tracks collected status per street without completion date timestamps.",
      ridersCompletedAllStreets: riderProgress.filter((r) => r.allStreetsCollected).length,
      riderProgress,
      zones: state.zones,
      riderStreets: state.riderStreets,
      serviceRequests: state.serviceRequests,
    };
  }

  throw new Error(`Unsupported tool ${name}`);
}

async function callGeminiWithRetry({ apiKey, models, payload }) {
  const transientStatuses = new Set([429, 500, 502, 503, 504]);
  let lastError;

  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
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
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(30000),
          },
        );
      } catch (error) {
        const isTimeout = error.name === "TimeoutError" || error.name === "AbortError";
        lastError = Object.assign(
          new Error(isTimeout ? "Gemini request timed out" : "Could not reach Gemini"),
          {
            statusCode: isTimeout ? 504 : 502,
            publicMessage: isTimeout
              ? "Gemini AI request timed out. Please try again."
              : "Could not reach Gemini AI. Please try again.",
          },
        );
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
        break;
      }

      const data = await response.json().catch(() => ({}));
      if (response.ok) return data;

      const upstreamMessage = data.error?.message || `Gemini request failed (${response.status})`;
      const mappedStatus = [402, 429].includes(response.status) ? response.status : 502;
      const publicMessage =
        response.status === 429 || response.status === 503
          ? "Gemini AI is temporarily busy due to high demand. Please try again in a moment."
          : `Gemini AI error: ${upstreamMessage}`;
      lastError = Object.assign(new Error(upstreamMessage), {
        statusCode: mappedStatus,
        publicMessage,
      });

      if (transientStatuses.has(response.status) && attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (!transientStatuses.has(response.status)) {
        throw lastError;
      }
      break;
    }
  }
  throw lastError;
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
  const primaryModel = String(
    process.env.GEMINI_TEST_MODEL || "gemini-3.8-flash",
  ).replace(/^models\//, "");
  const fallbackModel = String(
    process.env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite",
  ).replace(/^models\//, "");
  const models = Array.from(new Set([primaryModel, fallbackModel].filter(Boolean)));
  if (!apiKey) {
    throw Object.assign(
      new Error("GEMINI_API_KEY is not configured on the backend"),
      { statusCode: 503, publicMessage: "Gemini AI is not configured on the backend." },
    );
  }

  const workingState = normalizeSimState(simState);
  const declarations = declarationsForRole(role);
  const contents = [{ role: "user", parts: [{ text: cleanPrompt }] }];
  const toolCalls = [];
  const mutations = [];

  for (let round = 0; round < 4; round++) {
    const data = await callGeminiWithRetry({
      apiKey,
      models,
      payload: {
        systemInstruction: {
          parts: [{ text: instructionForRole(role) }],
        },
        contents,
        tools: [{ functionDeclarations: declarations }],
      },
    });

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

async function triageSimPhoto({
  imageBase64,
  mimeType = "image/jpeg",
  notes = "",
  simState = {},
  fetchImpl = fetch,
}) {
  const workingState = normalizeSimState(simState);
  const triage = await photoTriage.analyzeIssuePhoto({
    imageBase64,
    mimeType,
    notes,
    streetName: workingState.homeAddress,
    locality: workingState.assignedZoneLabel,
    fetchImpl,
  });

  const duplicates = [];
  for (const req of workingState.serviceRequests) {
    if (!["open", "acknowledged", "in_progress"].includes(req.status)) continue;
    const lat = req.latitude !== undefined && req.latitude !== null ? Number(req.latitude) : workingState.home[0];
    const lng = req.longitude !== undefined && req.longitude !== null ? Number(req.longitude) : workingState.home[1];
    const d = geolib.getDistance(
      { latitude: workingState.home[0], longitude: workingState.home[1] },
      { latitude: lat, longitude: lng },
    );
    if (d <= 100) {
      duplicates.push({
        id: req.id,
        street: req.street,
        status: req.status,
        distanceMeters: d,
      });
    }
  }
  duplicates.sort((a, b) => a.distanceMeters - b.distanceMeters);

  const label = triage.category.toLowerCase().replaceAll("_", " ");
  const description = [
    triage.summary,
    notes ? String(notes).trim() : "",
    triage.landmarkHint ? `Landmark: ${triage.landmarkHint}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const summary = `${label} (${triage.severity}): ${description}`.slice(0, 320);

  return {
    triage,
    duplicates,
    confirmationAction: {
      kind: "create_service_request",
      summary,
      payload: {
        category: triage.category,
        severity: triage.severity,
        description,
        street: workingState.homeAddress,
        locality: workingState.assignedZoneLabel || "Bengaluru",
        duplicateOf: duplicates[0]?.id || null,
        latitude: workingState.home[0],
        longitude: workingState.home[1],
      },
    },
  };
}

module.exports = {
  buildSimSetup,
  createSimLiveSession,
  normalizeSimState,
  executeSimTool,
  runSimChat,
  triageSimPhoto,
};
