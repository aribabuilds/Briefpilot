# Recording the reviewer demo

The demo shows a reviewer handling the uncertain values on the fictional letter
`docs/demo/mock-letter-finanzamt.pdf`. All data in it is made up.

## Record the demo automatically

A Playwright script drives the real app (real backend, real AI run, no mocked
requests), adds captions and a visible cursor dot to the page, and saves the
video. It does not change any app code. It is separate from the end-to-end tests:
`npm run test:e2e` never runs it.

What it does:

1. **Not recorded:** uploads the mock letter and waits for the result page. With
   `RESULT_URL` set, it skips the upload and uses that result instead.
2. **Not recorded:** checks the starting state. It stops with a message if the
   result already has review decisions, or if any of these differ: Deadline is
   Flagged, Amount is Unverified, Required actions is Unverified, the review bar
   says 3 need a person.
3. **Recorded:** opens the result page directly and goes through the review:
   letter date highlight, amount confirmed, deadline sent to the sender with a
   typed note, required actions confirmed, tasks added, review log opened. It
   checks each step's result on screen and that every API response came from
   the real backend.
4. Saves `docs/demo/review-mode/reviewer-demo.webm` (1920x1080, about 90 s). If
   `ffmpeg` is on PATH it also writes `reviewer-demo.mp4` (H.264).

### Windows PowerShell

PowerShell blocks `npm.ps1` on this machine, so every command uses `npm.cmd` and
`npx.cmd`. Run them from the repository root.

**Window 1: backend** (with `ANTHROPIC_API_KEY` and `AI_PROVIDER=anthropic` in
`backend\.env`). Do not use `--reload`: a restart loses the in-memory result.

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

**Window 2: frontend, production build** (no Next.js dev badge, with the
"Demo · fictional data" label):

```powershell
cd frontend
$env:NEXT_PUBLIC_DEMO_LABEL = "1"
npm.cmd run build
npm.cmd start
```

**Window 3: record.** First run only, install dependencies and the Playwright browser:

```powershell
cd frontend
npm.cmd install
npx.cmd playwright install chromium
```

Then record (it uploads the letter itself, which runs the AI once):

```powershell
cd frontend
npm.cmd run demo:record
```

The video is saved to `docs\demo\review-mode\reviewer-demo.webm`, and to
`reviewer-demo.mp4` as well if `ffmpeg` is installed. To get the MP4, install the
free ffmpeg build once and open a new PowerShell window:

```powershell
winget install Gyan.FFmpeg
```

**Optional: reuse an existing, unreviewed result** instead of uploading again
(saves an AI run). Use the URL of a result nobody has clicked a decision on yet:

```powershell
cd frontend
$env:RESULT_URL = "http://localhost:3000/result/<job id>"
npm.cmd run demo:record
Remove-Item Env:RESULT_URL
```

A result can be recorded only once: after the run it has three decisions, and the
script refuses it. Upload again (run without `RESULT_URL`) for another take.

Other settings, if the app runs elsewhere: `$env:BASE_URL` (default
`http://localhost:3000`) and `$env:API_URL` (default `http://localhost:8000`).

## Manual recording

The click order for recording by hand, with the result URL and screenshots from
the real run, is added after the real Part A run.
