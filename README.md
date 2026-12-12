# Chat on Scalev Apps

A real-time chat app built entirely on [Scalev Apps](https://dev.scalev.com). Every room is its own Durable Object, with its own SQLite database and its own live WebSocket connections. The app grows by adding rooms, not by making one server bigger.

**Try it live at [chat-app-example.scalev.app](https://chat-app-example.scalev.app).** Open it in two windows and create a room in one: it appears in the other right away. Anyone with the link can read and post, so keep it to test messages.

![Two people chatting in #product-launch, with an image, a reminder and a second room in the list](docs/screenshot.png)

## What it shows

| Scalev Apps feature | Where to look |
| --- | --- |
| A React app built with Vite, served as static files | `src/`, `index.html` |
| A stateless worker that routes every request (`"handler": "worker"`) | [`worker/index.ts`](worker/index.ts) |
| Your own Durable Object classes, one object per key (`durableObjects`) | [`ChatRoom`](worker/room.ts) per room, [`RateLimiter`](worker/rate-limiter.ts) per visitor |
| The `App` class, which Scalev binds as `env.APP` | [`worker/directory.ts`](worker/directory.ts), the room directory |
| SQLite in every object | All three classes |
| RPC from the worker to objects, and between objects | `env.APP.getByName("main").rooms()`, `env.LIMITS.getByName(ip).take(...)` |
| Hibernated WebSockets, in two classes | Each `ChatRoom` holds its room's browsers. `App` pushes the live room list to every browser ([`src/useDirectory.ts`](src/useDirectory.ts)). |
| Alarms, with one alarm serving several timers | `ChatRoom.alarm`: reminders, held-back directory reports, 30-day cleanup. `RateLimiter.alarm` deletes the object's own data. |
| File storage (`FILES`) with browser and edge caching | [`worker/files.ts`](worker/files.ts) |
| Secrets | `ANTHROPIC_API_KEY`, used by `/ask` |
| Local development, Preview, Production and deploys from GitHub Actions | `scalev dev`, `scalev deploy`, [`.github/workflows`](.github/workflows) |

## How it fits together

```
Browser ── HTTP ──────▶ worker (default export, stateless)
                          ├─ POST /api/rooms/NAME/files   ──RPC──▶ RateLimiter IP, then FILES
                          └─ GET  /api/files/KEY          ───────▶ FILES
Browser ── WebSocket ─▶ worker ──▶ App "main"   (the live room list)
Browser ── WebSocket ─▶ worker ──▶ ChatRoom NAME
                                     ├─ RPC ──▶ App "main"      (when the room opens, on its first message, then at most every 10 seconds)
                                     ├─ RPC ──▶ RateLimiter IP  (for /ask)
                                     └─ HTTPS ─▶ Claude API     (for /ask)
```

- **Rooms are independent.** Each room is one object with its own database of up to 10 GB, so a busy room never slows down another one.
- **The room list is live.** Every browser keeps a hibernated WebSocket open to the directory, which pushes each change as it happens: a room opening, a new preview, an empty room closing. Nobody refreshes the page.
- **The directory stays off the hot path.** One object handles about 1,000 requests a second. A room reports to it when someone opens the room and on its first message, then at most every 10 seconds. The room's alarm sends any report it held back. The open room's newest message shows in the list straight away, because it comes from the room's own socket.
- **Idle rooms cost nothing.** A room hibernates between messages and keeps its WebSockets open, then wakes when the next message arrives.
- **The worker holds no state.** It runs close to each visitor and sends every request to the object that owns the data.

## Chat commands

| Message | What happens |
| --- | --- |
| `/ask QUESTION` | Claude answers, using the room's recent messages as context. It needs the `ANTHROPIC_API_KEY` secret. Each visitor can ask 5 questions a minute. |
| `/remind 10m TEXT` | Posts `TEXT` to the room in 10 minutes. Use `m` for minutes or `h` for hours. |

## Run it on your computer

You need Node.js 22 or newer and the Scalev CLI 0.8.0 or newer.

```sh
git clone https://github.com/scalevcom/chat-app-example.git
cd chat-app-example
npm install --global @scalev/cli@latest
npm install
scalev dev
```

`scalev dev` builds the app and runs the worker, all three Durable Object classes, SQLite and file storage at http://127.0.0.1:8792. It keeps their data in `.scalev/`. Secrets aren't available locally, so `/ask` tells you how to turn Claude on.

Open it in two browser windows with different names. Create a room in one, and it appears in the other window's list straight away.

To reload the page as you edit it, keep `scalev dev` running and start Vite in a second terminal:

```sh
npm run dev
```

Vite sends API calls and WebSockets to `scalev dev`. Restart `scalev dev` after you change code in `worker/`.

## Deploy to Scalev

Scalev Apps needs the Basic plan or higher.

1. Sign in with your Scalev business ID, then create a project for this folder:

   ```sh
   scalev login --business BUSINESS_ID
   scalev link --name "Chat"
   ```

   To use a project you already have, run `scalev link --project PROJECT_ID` instead. Either way, `scalev link` adds the project to `scalev.json`.

2. Deploy a Preview and open it:

   ```sh
   scalev deploy
   scalev preview open
   ```

   Preview is private. `scalev preview open` gives your browser access for an hour. Open the link in two windows to chat with yourself.

3. Optional: turn on `/ask` with an [Anthropic API key](https://platform.claude.com/settings/keys). Secret commands need a sign-in that includes secrets, and they prompt for the value without showing it:

   ```sh
   scalev login --with-secrets --business BUSINESS_ID
   scalev secrets set ANTHROPIC_API_KEY --same
   ```

   You can also add it on the project page under **Settings → Secrets**.

4. Publish the Preview build to Production. Use the `deployment_id` that `scalev deploy --json` printed:

   ```sh
   scalev publish --deployment DEPLOYMENT_ID
   ```

Preview and Production each have their own objects, data and files. Deploying, publishing and rolling back change the code and keep the data.

## Deploy from GitHub

The two workflows in `.github/workflows` run only when you start them from the **Actions** tab, never on push.

1. Run `scalev link` (above) and commit `scalev.json`.
2. In both workflow files, replace `PROJECT_ID` with the `project_id` from `scalev.json`.
3. In Scalev, open **Settings → Developers → API Keys** and create a **Restricted Key** with `hosted_app:read` and `hosted_app:deploy`.
4. On GitHub, save the key as a repository secret named `SCALEV_API_KEY`.
5. Run **Preview on Scalev** to update Preview, or **Update Preview and publish on Scalev** to publish the same build to Production.

## Good to know

- **There's no sign-in.** Anyone with the link can join any room under any name. Add authentication before you use this for anything private.
- **Messages and images last 30 days.** The room's alarm deletes older ones and their files.
- **Uploads are images only** (PNG, JPEG, GIF and WebP, up to 5 MB). Each upload gets a new key, so a cached copy never shows the wrong image.
- **Classes keep their data.** If you remove a class from `durableObjects`, its objects answer HTTP 410 until you add it back, and then its data returns.
- **One directory fits this example.** Every browser connects to the same `App` object. A much larger app would split the list, for example one directory per team, or send each browser only the rooms it has joined.
- **Each request has limits.** A request can use up to 50 ms of CPU time and 50 subrequests, such as `fetch` calls. Calls to your own Durable Objects don't count as subrequests, and waiting on the network doesn't use CPU time.

## Project layout

```
scalev.json          Build settings, worker entry, handler and Durable Object classes
index.html, src/     The React app
src/useDirectory.ts  The live room list, over a WebSocket to the directory
src/useRoom.ts       One live room, over a WebSocket to its ChatRoom
shared/protocol.ts   Message types shared by the browser and the worker
worker/index.ts      The stateless entry: routes requests to objects and files
worker/room.ts       ChatRoom: messages, WebSockets, reminders, cleanup, /ask
worker/directory.ts  App: the room directory, pushed live to every browser
worker/rate-limiter.ts  RateLimiter: per-visitor limits that clean up after themselves
worker/files.ts      Image uploads and cached downloads
worker/assistant.ts  The Claude API call behind /ask
```

## License

MIT
