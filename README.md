# NammaSafar (ನಮ್ಮಸಫರ್ · नम्मासफ़र) — Bengaluru Voice-First BMTC Companion

**NammaSafar** is an **independent commuter web application** built for Bengaluru's BMTC bus network across **English (`en-IN`)**, **Hindi (`hi-IN`)**, **Kannada (`kn-IN`)**, and mixed Hinglish/Kanglish speech. It pairs a deterministic local SQLite BMTC GTFS transit engine with trilingual voice & Wispr Flow dictation, in-bus GPS stop alerts, a Kannada Conductor Ticket Card, expiring WhatsApp live journey sharing, nearby Bengaluru attraction exploration, and a tool-grounded Gemini AI Co-Pilot.

> **Disclaimer:** NammaSafar uses **community-maintained static Bengaluru BMTC GTFS schedule data** (ODbL). It is **not** affiliated with BMTC and does **not** include live BMTC bus GPS arrival feeds.

---

## Core Features

### 1. Trilingual Voice, Hinglish/Kanglish & Wispr Flow Input
- **Natural Free-Speech & Code-Switched Parsing:** Understands English, Hindi, Kannada, Hinglish (`"Mujhe Majestic se Banashankari jana hai"`), Kanglish (`"Nanage Majestic inda Banashankari ge hogabeku"`), mixed-script queries, attached Kannada case suffixes (`ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ`, `ಬನಶಂಕರಿಗೆ`), and Indian-English prepositions (`"I want to go to basanangudi to kengeri and halt at jayanagar"`).
- **Phonetic & ASR Typo Tolerance:** Automatically normalizes common Bengaluru ASR/spelling variations (e.g., `basanangudi` → `Basavanagudi`, `indranagar` → `Indiranagar`, `koramangla` → `Koramangala`, `banashankri` → `Banashankari`, `electronicity` → `Electronic City`) on both frontend search and backend GTFS stop resolution.
- **Wispr Flow & External Dictation Ready:** Dedicated dictation input inside the Acoustic Command Deck plus smart sentence interception on the **Starting Point** and **Destination** fields when dictating multi-place sentences via Wispr Flow, Gboard Voice Typing, Apple Dictation, or Windows Voice Access.
- **Post-Speech Safety Confirmation:** Inline `From → [Via] → To` confirmation strip with **`Correct · Find Bus`** and 1-tap **`Repeat Again`** (clears filled stops and restarts listening/dictation immediately).
- **Platform Disambiguation (`409 AMBIGUOUS_STOP`):** Interactive platform/bay selector showing bus hints, headsigns, stop codes, coordinates, and direct-route badges when multiple stops share a name (e.g., `Majestic` or `Central Silk Board`).

### 2. Indian-Accent Neural TTS & Zero-Drift Audio-Word Sync
- **Realistic Indian Voices (`POST /api/tts`):** Uses `edge-tts` neural voices across all three locales with pronunciation normalization for Bengaluru names and a `128`-entry server LRU cache:
  - `en-IN`: `en-IN-NeerjaNeural` (default), `en-IN-NeerjaExpressiveNeural`, `en-IN-PrabhatNeural`
  - `hi-IN`: `hi-IN-SwaraNeural` (default), `hi-IN-MadhurNeural`
  - `kn-IN`: `kn-IN-SapnaNeural` (default), `kn-IN-GaganNeural` (also via backward-compatible `POST /api/tts/kn`)
- **Automatic Offline Fallback:** Seamlessly falls back to browser `window.speechSynthesis` preferring local `en-IN` / `hi-IN` / `kn-IN` voices if cloud synthesis is unavailable.
- **Exact Word Highlight Synchronization:** Uses a single-playback lock, pre-computed character-weighted word boundaries (`requestAnimationFrame` locked to `audio.currentTime / audio.duration` on `<audio>.onplaying` for neural audio, and `utterance.onboundary` with a `350ms` fallback timer for browser speech).

### 3. Deterministic BMTC GTFS Routing, Transfers & Multi-Stop (`Via`) Journeys
- **Direct, 1-Transfer & 2-Transfer Routing (`POST /api/plan`):** Searches active calendars (`calendar.txt` / `calendar_dates.txt` in `Asia/Kolkata`), `transfers.txt`, and `stop_times.txt` across `5,359` routes, `10,165` stops, `76,675` trips, and `2,273,542` stop-times. Ranks options by earliest arrival, wait/transfer feasibility, and verified nearby/opposite-platform walkable alternatives.
- **Stage Fare Breakdown:** Prices legs from BMTC GTFS `fare_attributes.txt` & `fare_rules.txt` (`4.07M` fare rules), clearly distinguishing single tickets, separate transfer tickets, and routes without tariff coverage (`Fare unavailable`).
- **Multi-Stop / Via-Stop Journeys with Stay Time (`POST /api/plan-multi`):** Add **1 to 3 intermediate stops** manually, by voice (`"via"`, `"halt at"`, `"रुककर"`, `"ಮೂಲಕ"`), or via dedicated per-stop voice mic with configurable stay duration (`15m`, `30m`, `1h`, `2h`, or custom minutes). Chains subsequent bus departures sequentially, shows stopover dividers on the timeline/map, and triggers **`last_bus_warning`** with a clickable **latest safe leave-by** suggestion if a stay would miss the last bus.

### 4. Live Device GPS Tracking, 200m Destination Pop-Up & Missed-Stop Recovery
- **Tracking Mode Switch (`Simulated` vs. `Live GPS`):** Toggle between step-by-step simulated walkthrough (great for demos) and live phone/laptop geolocation (`navigator.geolocation.watchPosition`) with `enableHighAccuracy: true`, `Screen Wake Lock` support, and a live user location marker on the Leaflet map.
- **Anti-Jitter Polyline Snapping:** `snapGpsToTimeline` projects coordinates onto cumulative GTFS road shape meters, discards low-accuracy fixes (`>80m`), clamps backward jitter monotonically, and requires `2` consecutive fixes inside a `75m` geofence to advance stops.
- **2-Stage Pre-Arrival Alerts + Automatic 200m Pop-Up:**
  - Calm **Stage 1** TTS + vibration at **2 stops or ~600m** before transfer/destination.
  - Urgent **Stage 2** TTS + vibration at **1 stop or ~250m** before transfer/destination.
  - **Automatic 200m Approach Modal:** Once within `<= 200m` of destination (GPS or simulated), automatically triggers strong phone vibration (`[500, 200, 500, 200, 800]`), localized audio alert, and a high-contrast **`DestinationApproachModal`** with **`Got It · Ready to Alight`** and **`Missed Stop? Recover`**.
- **Missed-Stop & Off-Route Auto-Recovery (`POST /api/recover`):** Detects destination/transfer overshoot (`>200m`) or off-route drift (`>350m` perpendicular distance), prompts by voice, and provides a 1-tap reroute from the current stop.

### 5. Conductor-Ready Kannada Ticket & Stop Alert Card
- Dedicated **`ConductorTicketModal`** and prominent in-card **`Conductor Ticket & Stop Alert Card`** banner on multi-leg and direct journeys:
  - Oversized Kannada destination script (`kannada_name`) + English subtitle + route badge + boarding stop.
  - Ticket quantity stepper (`1`–`6`) calculating live multiplied stage fare (`₹38 × 2 = ₹76`).
  - One-tap **`Speak in Kannada (ಕನ್ನಡ)`** button synthesizing polite conductor audio via neural Kannada TTS.

### 6. Live WhatsApp Journey Sharing with Expiring Links (`?share=`)
- **Isolated Runtime Storage:** Creates unguessable tokens in `backend/data/runtime.sqlite` (`backend/app/share_store.py`) so the core GTFS database (`bmtc.sqlite`) stays strictly read-only.
- **Expiring Share Windows:** Choose **`15 min`**, **`30 min`**, **`1 hour`**, or **`2 hours`**, share formatted trip links via **WhatsApp (`wa.me`)** or **Copy Link**, and automatically push throttled position/stop updates every ~8s or on stop transitions (`POST /api/share/create`, `POST /api/share/{token}/update`).
- **Public Global Viewer (`GET /api/share/{token}`):** Opening `/?share=<token>` displays a standalone mobile-friendly live tracking map, remaining expiry countdown, current stop, and remaining stops—automatically expiring to HTTP `410` (`"This live journey link has expired"`) once past validity.

### 7. Explore Nearby Bengaluru & Grounded Gemini Tier-2 AI Co-Pilot
- **Explore Nearby Attractions (`GET /api/attractions/nearby`):** Finds nearby Bengaluru landmarks around boarding/destination stops with straight-line radius metadata, **Show on Map**, trilingual **Hear** audio summary, and **Preview Add Stopover** integration.
- **Grounded Gemini AI Co-Pilot (`POST /api/assistant`):** Docked animated **`GeminiChatbotDrawer`** supporting text + voice/Wispr Flow prompts in EN/HI/KN. Uses `google-genai` function calling strictly wired to local Python BMTC GTFS & attraction tools—never inventing routes—with BMTC/NammaSafar scope guardrails (politely refusing off-topic questions), **Show on Map** one-click action cards, and deterministic offline/fallback responses when no API key is set or Gemini times out.

### 8. Mobile-First Responsive Layout (`<= 767px`)
- Native thumb-dock mobile layout (`MobileCommuterView.tsx`) featuring `100vw` overflow protection, `min-height: 44px` touch targets, `240px` mobile route map preview, safe-area bottom spacing, and coordinated non-overlapping placement for the AI Chatbot pill, navigation tabs, share popover, and modals down to `360px` viewports.

---

## Requirements

- **Python** `3.10+` (verified on Python `3.12` / `3.13`)
- **Node.js** `18+` & `npm`
- **Google Chrome / Microsoft Edge** recommended for browser `SpeechRecognition` and Geolocation APIs
- **Optional:** Google Gemini API key (`GEMINI_API_KEY`) for LLM phrasing inside the Tier-2 Co-Pilot (the full app runs without any API key using deterministic GTFS routing + fallback assistant answers)

---

## Quick Start

### Option A: One-Command Docker Compose

```bash
docker compose up --build
```

Open **http://localhost:3000** in your browser. On first start with an empty volume (`namma_gtfs_data`), the backend automatically downloads and builds `bmtc.sqlite` in the background while keeping the UI online. To enable live Gemini responses in Docker, pass `GEMINI_API_KEY` via `.env` (see [`.env.example`](.env.example)).

### Option B: Windows Quick Launch (`run_windows.bat`)

1. Set up Python environment and import BMTC GTFS once (see **Local Setup** steps 1–2 below).
2. Double-click [`run_windows.bat`](run_windows.bat) — starts FastAPI on `:8000` and Vite on `:5173`.
3. Open **http://127.0.0.1:5173** (or **http://localhost:5173**).

---

## Local Setup & GTFS Import (Step-by-Step)

### 1. Install Backend Dependencies

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

*(On macOS/Linux: `python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements.txt`)*

### 2. Import the Bengaluru BMTC GTFS Dataset (Required Once)

From the repository root:

```powershell
backend\.venv\Scripts\python.exe backend\app\gtfs_importer.py
```

If you already placed `bus.zip` inside `backend\data\gtfs\`:

```powershell
backend\.venv\Scripts\python.exe backend\app\gtfs_importer.py --skip-download
```

This verifies ZIP integrity/SHA-256 and atomically builds `backend\data\gtfs\bmtc.sqlite` with indexed stops, shapes, patterns, calendars, and fare rules.

### 3. Optional Environment Variables (`backend/.env` or root `.env`)

Copy [`.env.example`](.env.example) only if you want to customize settings or enable Gemini:

```ini
# Optional: enables live Gemini function-calling inside the AI Co-Pilot
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-2.5-flash
GEMINI_FALLBACK_MODEL=gemini-2.5-flash-lite

# Optional voice/database overrides
DEFAULT_KN_TTS_VOICE=kn-IN-SapnaNeural
SAFARSAATHI_ATTRACTIONS_RADIUS_M=2000
CORS_ALLOWED_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173
```

> Never commit `.env` files — `.env` and `.env.*` (except `.env.example`) are excluded in [`.gitignore`](.gitignore).

### 4. Install Frontend Dependencies & Start Dev Servers

**Terminal 1 — Backend API (`http://127.0.0.1:8000`)**

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

*(Add `--reload` during active backend development.)*

**Terminal 2 — Frontend UI (`http://127.0.0.1:5173`)**

```powershell
cd frontend
npm install
npm run dev
```

Vite proxies `/api/*` requests directly to `http://127.0.0.1:8000` (configured in [`frontend/vite.config.ts`](frontend/vite.config.ts)). Live GPS (`navigator.geolocation`) requires `localhost` / `127.0.0.1` or HTTPS.

---

## Verification & Automated Tests

All tests run cleanly offline using synthetic temporary SQLite fixtures and mocked external services—production `backend/data/gtfs/bmtc.sqlite` is never modified:

**Backend Integration Tests (22 tests — GTFS planning, multi-stop, fares, TTS, Gemini guardrails, Live Share expiry):**

```powershell
backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
```

**Frontend Unit Tests (11 test suites), TypeScript Check & Production Build:**

```powershell
cd frontend
npm test
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
npm run build
```

---

## API Reference

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | `GET` | GTFS/fare/shape readiness, counts, service date window, SHA-256 & ODbL attribution |
| `/api/stops/search` | `GET` | Phonetic/trilingual stop autocomplete (`q`, `limit`) with Kannada names & route hints |
| `/api/locations` | `GET` | Sorted list of boardable BMTC stop names |
| `/api/plan` | `POST` | Direct, 1-transfer, & 2-transfer scheduled BMTC routes + fares + nearby walkable options |
| `/api/plan-multi` | `POST` | Sequential 1–3 `via_stops` chaining with stay duration, `409` disambiguation & `last_bus_warning` |
| `/api/recover` | `POST` | Missed-stop / off-route recovery planning from `current_stop` to `destination` |
| `/api/route-geometry` | `POST` | Per-leg polylines, cumulative arc meters & fallback stop geometry |
| `/api/attractions/nearby` | `GET` | Nearby Bengaluru cultural/park attractions around a coordinate or `stop_id` |
| `/api/tts` | `POST` | Unified Indian-accent neural speech synthesis (`en-IN`, `hi-IN`, `kn-IN`) with LRU MP3 cache |
| `/api/tts/kn` | `POST` | Backward-compatible Kannada neural TTS alias |
| `/api/assistant` | `POST` | Grounded Tier-2 Gemini BMTC Co-Pilot with local tool calls & deterministic fallback |
| `/api/share/create` | `POST` | Create expiring (`15`, `30`, `60`, or `120` min) live share token in `runtime.sqlite` |
| `/api/share/{token}/update` | `POST` | Push live coordinates, arc distance, current stop & remaining stops (`410` if expired) |
| `/api/share/{token}` | `GET` | Public read-only live journey state for `?share=<token>` (`410 { expired: true }` after expiry) |

---

## Project Structure

```text
NammaSafar/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI endpoints, TTS synthesis, Share & Assistant routes
│   │   ├── gtfs_planner.py      # Direct/1-transfer/2-transfer/multi-stop GTFS router & fare engine
│   │   ├── gtfs_common.py       # Shared normalization, Indic/ASR phonetic aliases & tariff helpers
│   │   ├── gtfs_geometry.py     # Shape-distance & fallback route geometry builder
│   │   ├── gtfs_importer.py     # Atomic BMTC GTFS ZIP downloader & SQLite builder
│   │   ├── assistant.py         # Tool-grounded Gemini Co-Pilot + BMTC guardrails + fallback
│   │   ├── attractions.py       # Verified Bengaluru nearby attractions lookup
│   │   └── share_store.py       # Isolated runtime.sqlite expiring live-share store
│   ├── data/
│   │   ├── gtfs/                # bmtc.sqlite & bus.zip (gitignored), plus ATTRIBUTION.md
│   │   └── attractions/         # Verified Bengaluru attraction dataset
│   ├── tests/
│   │   └── test_gtfs_integration.py
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.tsx              # Core state, audio-clock TTS sync, GPS & share lifecycle
│   │   ├── components/
│   │   │   ├── AcousticCommandDeck.tsx      # Mic + Wispr Flow dictation + confirmation strip
│   │   │   ├── JourneySchematicCard.tsx     # Desktop itinerary, fare card, Conductor & Share controls
│   │   │   ├── MobileCommuterView.tsx       # Responsive (<768px) thumb-dock commuter UI
│   │   │   ├── RouteJourneyMap.tsx          # Interactive Leaflet map + live GPS/walk/bus pins
│   │   │   ├── ConductorTicketModal.tsx     # High-contrast Kannada ticket & audio modal
│   │   │   ├── DestinationApproachModal.tsx # Automatic 200m vibration + approach alert modal
│   │   │   ├── ShareJourneyControl.tsx      # Duration picker + WhatsApp / Copy Link popover
│   │   │   ├── SharedJourneyViewer.tsx      # Public global ?share= live route tracker
│   │   │   ├── GeminiChatbotDrawer.tsx      # Animated AI Co-Pilot drawer with voice & text
│   │   │   └── ExploreNearbyPanel.tsx       # Nearby Bengaluru landmarks & stopover preview
│   │   ├── services/
│   │   │   ├── speechEngine.ts  # Trilingual/Hinglish NL parser, weighted word sync & WhatsApp helper
│   │   │   └── transitApi.ts    # Typed REST API client
│   │   ├── utils/
│   │   │   ├── journeySimulation.ts # RouteTimeline builder, GPS polyline snapper & 200m detector
│   │   │   └── routeAdapter.ts      # Time, fare & stop metadata formatting
│   │   ├── types/transit.ts
│   │   └── styles.css
│   ├── tests/speechAndRoute.test.ts
│   ├── Dockerfile
│   ├── package.json
│   └── vercel.json
├── docker-compose.yml
├── .env.example
├── .gitignore
└── run_windows.bat
```

---

## Dataset Source, Attribution & Licence

- **Feed:** Bengaluru (BMTC) static GTFS (`karnataka/bengaluru/bus.zip`)
- **Distribution repository:** [`reclaimchennai/India_GTFS`](https://github.com/reclaimchennai/India_GTFS/blob/main/karnataka/README.md)
- **Upstream producer:** [`Vonter/bmtc-gtfs`](https://github.com/Vonter/bmtc-gtfs)
- **Transit operator / authority:** Bengaluru Metropolitan Transport Corporation (BMTC), `https://mybmtc.karnataka.gov.in/english`
- **Licence:** Open Database License (**ODbL**) — full attribution metadata is stored in [`backend/data/gtfs/ATTRIBUTION.md`](backend/data/gtfs/ATTRIBUTION.md) and embedded inside `bmtc.sqlite` (`attributions`, `feed_info`, `metadata`).

---

## Sample Journeys for Testing

- **Direct:** `Kempegowda Bus Station(Majestic/KBS)` → `Electronic City`
- **Multi-Stop (`Via`) Voice Query:** `"I want to go to basanangudi to kengeri and in between I have to halt at jayanagar"`
- **Mixed-Script / Kanglish Voice:** `"मुझे Majestic से Banashankari जाना है"` or `"ಮೆಜೆಸ್ಟಿಕ್ನಿಂದ ಬನಶಂಕರಿಗೆ"`
- **One Transfer:** `Yeshwanthapura Bus Station` → `White field Bus Stand` via `Mekhri Circle`
- **Missed-Stop Recovery:** Start a journey, open **I missed my stop** (or trigger overshoot recovery), choose a stop such as `Central Silk Board`, and run **Find recovery route**.
