# SafarSaathi — Bengaluru voice-first bus companion (MVP starter)

This starter implements the first clickable prototype: language selection (English/Hindi/Kannada), browser speech input, spoken replies, route search, sample journey progression, and a missed-stop recovery flow.

## Important prototype limitation

The backend currently uses a **small illustrative demo network** so the complete interaction can be tested safely. It does not contain verified BMTC route numbers, fares, schedules, or live arrivals. The interface displays this limitation. Do not use its demo route results to make real journeys.

## Requirements

- Python 3.10+
- Node.js 18+
- Google Chrome recommended for browser speech recognition and speech synthesis

## Run on Windows

1. Extract this folder.
2. Double-click `run_windows.bat`, or open two terminals and follow the commands below.

### Terminal 1 — backend

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload --port 8000
```

### Terminal 2 — frontend

```powershell
cd frontend
npm install
npm run dev
```

Open the Vite URL printed in the terminal (normally http://localhost:5173).

## Try these demo journeys

- Majestic → Electronic City (direct sample network)
- Majestic → Whitefield (direct sample route)
- Majestic → Marathahalli (sample route with a transfer)

Use the **Start demo journey** button, then **Simulate next stop** to test spoken stop guidance. Select **I missed my stop** to try the recovery flow.

## Voice testing

- Allow microphone access when Chrome asks.
- Select the language before speaking.
- Try: “Majestic to Electronic City”.
- You can also use the text fields if the browser does not support speech recognition or the bus environment is too noisy.
- Browser speech recognition availability and voice quality vary by browser, operating system, installed voices, accent, and network connection. Kannada/Hindi voices may not be installed on every machine.

## Next engineering milestones

1. Replace the demo network with a properly attributed, date-checked GTFS dataset.
2. Validate feed quality and add a source timestamp/expiry check.
3. Add a real map and nearest-stop GPS matching with explicit user permission.
4. Integrate a speech service suitable for Indian multilingual and code-switched speech, then test with actual speakers.
5. Add real-time vehicle data only after verifying the feed's uptime, freshness, licence and accuracy.

## Architecture

- `frontend/`: React + TypeScript + Vite; browser speech input/output.
- `backend/`: FastAPI route-search and recovery endpoints.

The routing code is deterministic; speech is used to capture passenger intent, not to invent transport information.
