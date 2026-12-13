# Meetly - Zoom Clone

A full-stack video meeting application built with Next.js, FastAPI, SQLite, and WebRTC.

## Features

- Professional meeting dashboard
- Create instant meetings
- Join meetings by 10-digit code
- Guest name prompt when opening a clean invite link
- Participant names and host startup context are not placed in generated invite URLs
- Schedule and manage meetings
- Month calendar with scheduled-meeting dots and a selected-day meeting list
- Live start countdowns, switching to a red **Join now** action within 15 minutes of the scheduled start
- Email/password signup and login with account-owned meetings
- Public guest invite joining without an account
- Upcoming and recent meeting views
- Password-protected joining
- Meeting room with WebRTC camera and microphone
- Mute/camera controls
- Screen sharing
- Browser-local WebM recording of this device's camera/microphone
- WebSocket-based signaling
- Host approval queue for guest admission requests
- One-click approval of all pending guests
- Participant panel with live camera-off indicators
- Live group chat over the meeting WebSocket
- Raise/lower hand with a shared raised-hands queue and host hand-lowering control
- Floating 👍, ❤️, 👏, and 😂 reactions broadcast live to meeting attendees
- Host-created multiple-choice polls with backend-persisted votes and live result broadcasts
- Host can end the meeting for all connected participants
- Post-meeting 1–5 star ratings with optional comments, average ratings, and an owner-only feedback viewer
- Unread message and participant activity badges
- Participant disconnect cleanup when a meeting tab closes
- Live participant count refresh on joins and leaves
- Authenticated host actions to mute participants and remove them from the room
- Responsive interface
- SQLite persistence
- FastAPI Swagger documentation

## Technology stack

- Frontend: Next.js, React, TypeScript, Tailwind CSS, Lucide React
- Backend: Python, FastAPI, SQLAlchemy, SQLite
- Realtime: WebSockets and WebRTC

## Project structure

```text
zoom-clone/
  frontend/
    src/app/
    src/lib/
    public/
    package.json
    .env.example
  backend/
    app/
      main.py
      db.py
      models.py
      schemas.py
    requirements.txt
    .env.example
  README.md
  .gitignore
```

## Local installation

Requirements: Node.js 20.9+ and Python 3.10+.

### Backend

```powershell
cd zoom-clone\backend
py -3.12 -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
# Edit .env and set JWT_SECRET_KEY to a long random value
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

Backend: `http://localhost:8000`

Swagger: `http://localhost:8000/docs`

Health check: `http://localhost:8000/health`

### Frontend

In a second terminal:

```powershell
cd zoom-clone\frontend
npm install
copy .env.example .env.local
npm run dev
```

Frontend: `http://localhost:3000`

## Environment variables

Frontend:

- `NEXT_PUBLIC_API_URL`: FastAPI REST URL
- `NEXT_PUBLIC_WS_URL`: FastAPI WebSocket base URL
- `NEXT_PUBLIC_STUN_URL`: STUN server
- `NEXT_PUBLIC_TURN_URL`: Optional TURN server URL
- `NEXT_PUBLIC_TURN_USERNAME`: Optional TURN username
- `NEXT_PUBLIC_TURN_PASSWORD`: Optional TURN credential

Backend:

- `DATABASE_URL`: SQLAlchemy database URL
- `FRONTEND_URL`: Allowed frontend origin
- `CORS_ORIGINS`: Optional comma-separated list of additional allowed browser origins
- `JWT_SECRET_KEY`: Secret used to sign access tokens; set a unique long random value

Generate a secret locally with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

### Accounts and authorization

Create an account or sign in from the dashboard. Passwords are hashed with Argon2; the API issues signed, expiring bearer tokens. Creating, editing, deleting, and ending meetings requires authentication and meeting ownership. Guests can join with the meeting ID or a clean invite link after entering a display name. Meeting lists are scoped to the signed-in account.

The browser stores the access token in local storage. This is a simple assignment implementation; for higher-risk production applications, consider an HttpOnly secure-cookie session, email verification, password reset, rate limiting, and refresh-token rotation.

## API overview

- `GET /health`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`
- `PATCH /api/auth/me`
- `POST /api/meetings`
- `GET /api/meetings`
- `GET /api/meetings/{meeting_code}`
- `PATCH /api/meetings/{meeting_code}`
- `DELETE /api/meetings/{meeting_code}`
- `POST /api/meetings/{meeting_code}/join-requests` (guest request; optional password query)
- `GET /api/meetings/{meeting_code}/join-requests/pending` (meeting owner)
- `POST /api/meetings/{meeting_code}/join-requests/approve-all` (meeting owner, approves all pending guests in one request)
- `GET /api/meetings/{meeting_code}/join-requests/{request_id}` (guest status)
- `DELETE /api/meetings/{meeting_code}/join-requests/{request_id}` (cancel a pending guest request)
- `PATCH /api/meetings/{meeting_code}/join-requests/{request_id}` (meeting owner approves or rejects)
- `POST /api/meetings/{meeting_code}/join` (returns the admitted participant and a short-lived WebSocket signaling token)
- `POST /api/meetings/{meeting_code}/leave/{participant_id}`
- `POST /api/meetings/{meeting_code}/ratings` (submit one post-leave rating using the rating token returned at join)
- `GET /api/meetings/{meeting_code}/ratings` (meeting owner only; view ratings and written comments)
- `POST /api/meetings/{meeting_code}/participants/{participant_id}/remove` (meeting owner)
- `POST /api/meetings/{meeting_code}/end`
- `WS /ws/meetings/{meeting_code}`

Create example:

```json
{
  "title": "Engineering sync",
  "host_name": "Alex",
  "scheduled_at": null,
  "duration_minutes": 40,
  "password": null
}
```

## WebRTC

The meeting room requests browser camera and microphone access. Browser security requires HTTPS or localhost. Public STUN is configurable; for restrictive networks, configure a TURN provider and set the TURN environment variables.

WebSocket signaling exchanges SDP offers, answers, and ICE candidates. NAT traversal beyond the supplied STUN/TURN infrastructure is deployment-dependent.

Remote audio plays through each participant's video tile, including when their camera is off. Some browsers block autoplay with sound; use the **Enable audio** prompt or the speaker control in the meeting toolbar.

Guests submit an admission request before joining. The meeting owner can approve or reject requests in the Participants panel; a guest is added to the participant list and can start WebRTC only after approval. The join endpoint issues a short-lived signaling token only after admission. The WebSocket server registers that connection in the meeting room only after validating the token and active participant, so waiting guests cannot receive room broadcasts. Chat messages and camera/microphone state are broadcast over the meeting WebSocket. Chat is live-only and is not saved to SQLite.

Raised hands and emoji reactions are also broadcast over the meeting WebSocket and are temporary meeting-room state; they are not saved to SQLite. Reactions use `reaction` messages, which the existing signaling handler relays to other meeting attendees. Hosts can view the raised-hands queue and lower hands from the Participants panel.

Hosts can create live multiple-choice polls with 2–6 unique options. Poll questions, options, open/closed state, and one vote per participant are stored in SQLite. The backend tallies and broadcasts results after every vote; participants may change their vote while the poll remains open. Polls are sent to participants who join after a poll has started. The host can close a poll to stop further votes.

The poll WebSocket messages are `host-poll-create` (`question`, `options`), `poll-vote` (`poll_id`, `option_id`), and `host-poll-close` (`poll_id`). The server returns `poll-created`, `poll-state`, and `poll-updated` messages with backend-calculated option counts.

When the host ends a meeting, the backend marks active participants as left, ends outstanding lobby requests, and broadcasts a `meeting-ended` event. Connected clients stop their local media and peer connections, then offer the rating form before returning to the dashboard.

After leaving or when the host ends the meeting, participants can submit one 1–5 star rating and an optional comment (up to 1,000 characters). A separate, meeting- and participant-scoped token is issued on join and is accepted only after the participant has left; it expires after seven days. The dashboard's authenticated, owner-scoped meeting list includes the average and count of ratings for the meeting. Owners can click **View feedback** on a recent meeting card to see each rating, participant name, and optional written comment; the ratings endpoint rejects non-owners.

The dashboard calendar groups meetings by their local scheduled day. It accepts `scheduled_start` when provided and falls back to this backend's `scheduled_at` field. Meeting cards update their countdown every 30 seconds; **Join now** appears within 15 minutes of the scheduled start or while the meeting is in progress.

The host can approve all currently pending guests with one **Admit all** action. This batches lobby approval only; the current peer-to-peer mesh creates a separate connection between participants and is not suitable for 80-90 simultaneous video participants. Supporting calls of that size requires a Selective Forwarding Unit (SFU), such as LiveKit, mediasoup, or Janus.

## Meeting recording

Use the red record control in a meeting to start or stop recording. When stopped, the browser downloads a `.webm` file. This recording uses the local participant's camera and microphone only; it is not a composite of remote participants, is not uploaded to the backend, and is not retained in the dashboard.

If the camera does not start:

1. Open the application on `localhost` or HTTPS.
2. Allow camera and microphone access in the browser's address-bar site settings.
3. Close other applications that may be using the webcam.
4. Use the **Retry** button shown in the meeting room.
5. On Windows, open **Settings > Privacy & security > Camera** and enable camera access for desktop apps and your browser.
6. If the error says the camera is busy, quit other meeting apps and browser tabs using it, then retry.
7. If no browser API or device is available, the meeting still opens and reports the media error instead of waiting indefinitely.

## Database

SQLite is initialized automatically at backend startup. The default database file is `zoom_clone.db`. SQLAlchemy creates the `users`, `meetings`, `participants`, `meeting_ratings`, `join_requests`, `polls`, `poll_options`, and `poll_votes` tables. Startup adds the nullable `meetings.owner_id` column to an older database when needed; new tables, including ratings, are created automatically for existing databases.

For production, use a persistent database or hosted volume. SQLite is not a durable multi-instance database on ephemeral hosting platforms.

Host actions are validated against the signed-in meeting owner before privileged WebSocket messages are broadcast. Host controls only affect clients connected to the same signaling process; multiple backend instances need shared pub/sub signaling.

## Testing

```powershell
cd frontend
npm run lint
npm run build

cd ..\backend
python -m compileall app
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Use Swagger to test REST endpoints and open a meeting from two browser tabs/devices for signaling and media checks.

## GitHub upload

Replace `YOUR_USERNAME` with your GitHub username:

```powershell
cd zoom-clone
git init
git add .
git commit -m "Complete Zoom clone project"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/zoom-clone-project.git
git push -u origin main
```

Create the public repository on GitHub first, or with GitHub CLI:

```powershell
gh repo create YOUR_USERNAME/zoom-clone-project --public --source=. --remote=origin --push
```

Never commit `.env`, `.env.local`, `zoom_clone.db`, virtual environments, or `node_modules`.

Updating later:

```powershell
git add .
git commit -m "Update Zoom clone"
git push
```

## Deploy on Render

This project needs **two Render Web Services**: one for the FastAPI backend and one for the Next.js frontend. Deploy the frontend as a Node.js web service, not a static site. The app uses a running Next.js server, WebSockets, and browser-based WebRTC.

### 1. Push the project to GitHub

Follow the [GitHub upload](#github-upload) steps below. Do not commit `.env`, `.env.local`, database files, or credentials.

### 2. Create the backend service

1. In the Render Dashboard, choose **New + → Web Service** and connect the GitHub repository.
2. Set **Root Directory** to `backend` and choose the Python runtime.
3. Before deploying, add `PYTHON_VERSION` with the value `3.12.15` in the service's **Environment** settings. This project pins Pydantic 2.10.4; Render's Python 3.14 default makes pip try to compile its older `pydantic-core` dependency from source, which fails in the build environment.
4. Use these commands:

   **Build Command**
   ```sh
   pip install -r requirements.txt
   ```

   **Start Command**
   ```sh
   uvicorn app.main:app --host 0.0.0.0 --port $PORT
   ```

5. Set the health check path to `/health`.
6. Add these environment variables in the service's **Environment** settings:

   | Key | Value |
   | --- | --- |
   | `PYTHON_VERSION` | `3.12.15` |
   | `JWT_SECRET_KEY` | A new, long random secret; do not reuse the example value |
   | `FRONTEND_URL` | The frontend service's exact URL, for example `https://zoom-clone-ui.onrender.com` |
   | `CORS_ORIGINS` | Optional comma-separated list of frontend origins; whitespace and trailing slashes are removed |
   | `DATABASE_URL` | `sqlite:////var/data/zoom_clone.db` |

   You can generate the secret locally with the command in [Environment variables](#environment-variables). Set `FRONTEND_URL` after creating the frontend service; then save the setting and redeploy the backend.

7. To keep SQLite data across deploys and restarts, attach a **persistent disk** to the backend service with mount path `/var/data`. The `DATABASE_URL` above stores the database on that disk. Persistent disks require a paid Render web service. Without a disk, the local SQLite database is temporary and can be lost when the service restarts, redeploys, or spins down.
8. Deploy the service and copy its public URL, such as `https://zoom-clone-api.onrender.com`. Verify that `https://YOUR-BACKEND-URL/health` returns `{"status":"ok"}`.

Keep the backend at one instance when using SQLite and the current in-memory WebSocket room manager. A disk is attached to one service instance, and meeting signaling state is not shared across instances.

### 3. Create the frontend service

1. Choose **New + → Web Service** again and connect the same GitHub repository.
2. Set **Root Directory** to `frontend` and choose the Node.js runtime.
3. Set `NODE_VERSION` to `lts` so Render uses a supported Node.js version for this Next.js app.
4. Use these commands:

   **Build Command**
   ```sh
   npm ci && npm run build
   ```

   **Start Command**
   ```sh
   npm run start -- --hostname 0.0.0.0 --port $PORT
   ```

5. Add these environment variables before the first build:

   | Key | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | `https://YOUR-BACKEND-URL` |
   | `NEXT_PUBLIC_WS_URL` | `wss://YOUR-BACKEND-URL` |
   | `NEXT_PUBLIC_STUN_URL` | `stun:stun.l.google.com:19302` |
   | `NEXT_PUBLIC_TURN_URL` | Optional TURN server URL |
   | `NEXT_PUBLIC_TURN_USERNAME` | Optional TURN username |
   | `NEXT_PUBLIC_TURN_PASSWORD` | Optional TURN credential |

   Replace `YOUR-BACKEND-URL` with the backend hostname from step 2, for example `zoom-clone-api.onrender.com`. Keep the `https://` and `wss://` prefixes shown in the table. `NEXT_PUBLIC_*` values are included in browser code, so never put private server secrets in them. TURN credentials should be limited/temporary where your TURN provider supports it.

6. Deploy the frontend and copy its public HTTPS URL. Return to the backend service, set `FRONTEND_URL` to this exact origin (no trailing slash or path), and redeploy the backend.

### 4. Verify the deployment

1. Open the frontend's `https://` URL, create an account, and schedule or start a meeting.
2. Open the meeting link in a second browser or device, enter a display name, and approve the guest from the host's Participants panel.
3. Confirm camera/microphone permissions, chat, participant updates, and meeting controls. For WebSockets, the browser must connect to `wss://YOUR-BACKEND-URL/ws/meetings/MEETING_CODE`.
4. After a meeting ends, submit a rating and check **Recent meetings → View feedback** from the host account.
5. Check backend health at `/health` and API documentation at `/docs`.

Render supports inbound WebSocket connections for Web Services. A deploy or restart can still close live WebSocket connections, so participants may need to rejoin. Camera and microphone access requires HTTPS, which Render provides for its public service URLs.

### Render limitations and persistence

- Render Free Web Services have an ephemeral filesystem and cannot use persistent disks. SQLite data can be lost on restart, deploy, or spin-down; use a paid backend service with a disk for this SQLite setup.
- The disk-backed SQLite database and in-memory signaling manager are single-instance designs. Do not scale the backend horizontally without migrating to shared persistence and shared real-time signaling.
- WebRTC uses a peer-to-peer mesh. The **Admit all** control only approves waiting guests; it does not make the meeting media architecture suitable for very large calls. Large meetings need an SFU and appropriate TURN infrastructure.
- Free Web Services can spin down when idle, which delays the next request and interrupts active meetings. Use an always-on service for reliable calls.

For current platform details, see Render's documentation for [Web Services](https://render.com/docs/web-services), [Python versions](https://render.com/docs/python-version), [Next.js](https://render.com/docs/deploy-nextjs-app), [persistent disks](https://render.com/docs/disks), and [WebSockets](https://render.com/docs/websocket).

