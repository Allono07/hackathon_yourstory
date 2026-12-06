# TrashBuddy — Gemini Live Waste Collection Platform

TrashBuddy connects Bengaluru residents, BBMP collection vehicle riders, and city operations in real time with proximity voice alerts and multilingual Gemini Live voice assistants.

## Repository Structure

```text
.
├── backend/    # Node.js / Express + Socket.IO server, Supabase integration, AI Live sessions, & Resident/Admin web apps
├── resident/   # Flutter mobile app for residents (live truck tracking, spoken proximity alerts, Gemini Live AI assistant)
└── rider/      # Flutter mobile app for collection riders (background GPS tracking, AI route & service request assistant)
```

## Key Features

- **Gemini Live Voice Assistant (Multilingual: English, Kannada, Hindi)**
  - **Resident App & Resident Web (`/resident/`)**: Voice check for assigned BBMP vehicle status + live map distance, and confirmation-gated missed-collection reporting (`My reports`).
  - **Rider App**: Voice lookup for assigned streets (`getAssignedRoute`) and open service requests (`getPendingRequests`), plus confirmation-gated collection completion and request status updates.
  - **Barge-In Support**: Real-time PCM audio streaming over ephemeral `BidiGenerateContentConstrained` tokens so users can interrupt mid-response.
- **Spoken Arrival Alerts**: Android foreground full-screen / chime + TTS alerts announcing proximity and vehicle number (`"TrashBuddy is 30 meters away"`).
- **Geo Auto-Assignment**: Polygon/radius zone matching in Supabase (`app_rider_zones`) with automatic resident-to-rider assignment and admin override protection.
- **Interactive Simulation**: Live hosted simulation dashboard at [trashbuddy.in/simulationdashboard](https://www.trashbuddy.in/simulationdashboard/).
- **Resident Login Dashboard**: Login to the resident dashboard at [beta.trashbuddy.in/residents](https://www.beta.trashbuddy.in/residents/).

- **Admin Dashboard**: Admin dashboard at [beta.trashbuddy.in/admin](https://www.beta.trashbuddy.in/admin/) username: admin, password: added in the env.
## Demo Accounts 

Use the credentials below to sign in on the **Resident App**, **Resident Web Dashboard (`/resident/`)**, or **Rider App** without needing an SMS OTP:

| Field | Resident App / Web (`/resident/`) | Rider App |
| --- | --- | --- |
| **Phone Number** | `1234567890` (or `+911234567890`) | `1234567890` (or `+911234567890`) |
| **OTP Code** | `1122` | `1122` |
| **Assigned Rider ID** | `KA123` | `KA123` |
| **Vehicle Number Plate** | `KA123` | `KA123` |
| **Demo Street / Locality** | `2nd Cross, Bharathi Layout, SG Palya` | `2nd Cross, Bharathi Layout, SG Palya` |

*(Backend auto-provisions the Resident profile, Rider `KA123`, assigned streets, and a sample open request on first verification; )*

## Quick Start

### 1. Backend (`backend/`)

# Link to the .env file is added in the ppt submission deck in the last page, as it contains secrets.
```bash
cd backend
cp .env.example .env
# Configure SUPABASE_URL, SUPABASE_SECRET_KEY, GEMINI_API_KEY, GEMINI_LIVE_MODEL, etc.
npm install
npm test
npm start
```

### 2. Resident Flutter App (`resident/`)
```bash
cd resident
# Add your Firebase config (android/app/google-services.json) before building
flutter pub get
flutter test
flutter run
```

### 3. Rider Flutter App (`rider/`)
```bash
cd rider
# Add your Firebase config (android/app/google-services.json) before building
flutter pub get
flutter test
flutter run
```
