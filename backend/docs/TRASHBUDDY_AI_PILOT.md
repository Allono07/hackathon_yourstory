# TrashBuddy AI backend pilot

## What is implemented

- Admin API and page to assign one rider to a resident, maintain active streets for each rider, and review/update resident service requests.
- Authenticated resident endpoints for assigned vehicle status and own service requests.
- Authenticated rider endpoints for assigned streets and pending requests. Rider identity comes from `requireRider`, never a model-supplied ID.
- Prepare/confirm workflow for resident missed-collection reports and rider street-completion updates. Prepared actions expire after five minutes, are tied to the authenticated account, and are claimed once before execution.
- Gemini Live session provisioning with a short-lived, single-use token and role-limited function declarations using the documented `v1beta` REST token setup. The permanent Gemini API key stays on the server.
- Admin **AI test** page for text prompts using a selected resident/rider, role-limited Groq function calling, real read-only data, and dry-run write previews. It does not create requests or collection events.
- Admin **AI test → Live voice test** streams microphone audio to Gemini Live over an ephemeral-token WebSocket. It supports spoken Kannada, Hindi, English, and code-switching; the page shows transcripts, tool calls, and approximate first-audio latency. Browser echo cancellation/noise suppression is requested. The admin test can create a real missed-collection request or collection event, but only after the assistant reads back the exact action and a fresh spoken affirmative is received. Pending confirmations expire after five minutes and are bound to the admin session, role, and selected account.
- The admin text test provider is selected internally with `AI_TEXT_PROVIDER` (`groq` or `gemini`); live audio session provisioning continues to use Gemini Live.

## Required setup

1. Review and apply `supabase/trashbuddy_ai_pilot.sql` in the Supabase SQL editor. It has not been run by this project.
2. Set backend environment variables:
   - `AI_TEXT_PROVIDER`: `groq` (default) or `gemini` for the admin text AI test.
   - `GROQ_API_KEY`: Groq API key for the admin text AI test, server-side only.
   - `GROQ_TEST_MODEL`: optional Groq model ID. Defaults to `openai/gpt-oss-20b`.
   - `GEMINI_API_KEY`: Google AI Studio API key for live voice sessions and, when `AI_TEXT_PROVIDER=gemini`, the admin text AI test. Keep it server-side only.
   - `GEMINI_LIVE_MODEL`: a Live API model enabled for your Google project.
   - `GEMINI_TEST_MODEL`: optional text/function-calling model for the admin test; if omitted, the backend uses `GEMINI_LIVE_MODEL`.
3. Deploy/restart the backend, then open `/admin`. Use **AI operations** to set up assignments and **AI test** to use either the text test or **Live voice test**. The browser must be on HTTPS (or `localhost`) and have microphone permission. Select a resident/rider before starting the Live test; the selection is locked during the session.

Set `AI_TEXT_PROVIDER=gemini` to route the admin text test through Gemini, or `AI_TEXT_PROVIDER=groq` to route it through Groq. The default is Groq. The resident/rider live voice session endpoints still require Gemini Live credentials. Provider API keys are used only by the backend and are never sent to the browser or mobile app. Gemini 402/429 and Groq 429 responses are surfaced as billing/rate-limit errors.

## Local checks

Start the backend with `npm start`. Sign into `/admin`, assign a resident to a rider, and add one or more streets to that rider. The AI operations view also lists service requests created by resident clients.

Mobile APIs are under `/api/ai` and require the same bearer session as the existing app APIs:

- `POST /api/ai/session/resident`
- `POST /api/ai/session/rider`
- `POST /api/ai/resident/tools/getVehicleStatus`
- `POST /api/ai/resident/tools/prepareMissedCollectionReport` with `{"arguments":{"description":"Collection was missed today"}}`
- `POST /api/ai/rider/tools/getAssignedRoute`
- `POST /api/ai/rider/tools/getPendingRequests`
- `POST /api/ai/rider/tools/prepareCollectionStatusUpdate` with `{"arguments":{"streetId":"<assigned street UUID>"}}`
- `POST /api/ai/resident/confirm/<confirmation UUID>` or `POST /api/ai/rider/confirm/<confirmation UUID>` after explicit user confirmation.
- `DELETE /api/ai/confirm/<confirmation UUID>` to cancel a pending action.

Read responses are real backend data. A prepare response contains a confirmation ID and summary; it does not write the requested service action. Only the matching signed-in account can confirm it.

The admin text test uses `POST /api/admin/ai/test` and requires admin login, a selected resident/rider ID, and a prompt. It runs model-requested reads as that selected account. Write-style tool calls return a `dryRun` preview only; this text test never creates requests or collection events.

The admin Live test uses `POST /api/admin/ai/live-session` to issue a short-lived one-use Gemini token and `POST /api/admin/ai/live-tool` for role-limited tool execution. Read calls use real data. Prepare calls do not write; after spoken confirmation the server creates the service request or collection event in Supabase. Only use a test resident/rider and test street if you do not want the demo to change operational records. These admin-test confirmations are kept in process memory and expire after five minutes.

## Scope and limitations

Rider GPS continues to store the latest location only in `app_rider_locations`; this migration does not add GPS history. A request can be created without a resident assignment, but it will be marked unassigned for admin handling. Street collection confirmations are operational records, not proof from GPS. Push notification delivery for request state changes and app-side audio streaming/tool-call handling are handled in the app integration phase.
