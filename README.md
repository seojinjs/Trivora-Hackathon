# Project Echo

Project Echo is a React workspace for organizational memory. Create an organization and sign in, then upload reports and notes. Staff share that organization's knowledge. Adaption AI extracts decisions, answers questions with citations, and checks whether new issues relate to older knowledge.

## Requirements

- Node.js 20 or newer
- An Adaption API key with available credits

## Set up on Windows PowerShell

Run these commands from `D:\Hackathon`:

```powershell
npm.cmd install
Copy-Item .env.example .env.local
notepad .env.local
npm.cmd run dev
```

In `.env.local`, replace the empty `ADAPTION_API_KEY` value with your key. Keep the key on your computer and out of Git or chat. Open `http://127.0.0.1:5173` after the server starts. If your key does not have access to the default model, set `ADAPTION_MODEL` to a model enabled for your account.

On first launch, choose **Create workspace**. The creator is the admin. Open **Workspace & staff** to add staff accounts; each person signs in with their own email and initial password, then can change it in that page. Sources, questions, decisions, and Radar results are shared within the organization and separated from other organizations. Existing local sources, if present before this upgrade, move to the first organization created. This is a local demo server; deploy behind HTTPS and add account recovery and audit logging before using it for a real organization.

## Google Meet auto reports

1. In Google Cloud, enable the **Google Meet REST API** and **Google Drive API**, configure an OAuth consent screen, and create an **OAuth web application** client.
2. Add `http://127.0.0.1:5173/api/google/callback` as an authorized redirect URI. Put the client ID and secret in `.env.local` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. Set `GOOGLE_TOKEN_SECRET` to a long random value. For a local demo, run `[guid]::NewGuid().ToString('N')` in PowerShell and paste the output into `.env.local`. Keep it stable: changing it makes saved Google connections unreadable. Restart Echo.
4. Each staff member opens **Integrations → Connect Google Meet** once and approves access for their own Google account. Existing connections made before the Drive fallback was added must use **Reconnect Google** to grant the additional `drive.meet.readonly` scope. Echo checks every connected account every five minutes; **Sync now** is available when you want an immediate check. Nobody uploads a file to Drive for Echo.

If Google lists a Meet document but rejects its export with “the user has not granted the app read access,” use **Grant full Drive read access** in Integrations and approve the new Google consent screen. This requests `drive.readonly`, which permits the app to read **all** Drive files. Echo keeps the earlier Meet-only grant to discover Meet files, then uses full Drive access to export those files. If the earlier grant is unavailable, it uses document IDs returned by the Meet API (transcripts and smart notes). It does not index unrelated Drive files. Google has an [open issue](https://issuetracker.google.com/issues/524759046) where Meet-only Drive permission can list generated Docs but fail to export them. The broader grant is optional and can be revoked in your Google account permissions or by disconnecting Echo.

Meet must have transcription enabled for a meeting to produce a transcript. Echo automatically fetches completed conference transcript entries and accessible Google-generated Meet transcript or notes documents as **Meeting notes**, then Adaption generates a short report, explicit decisions, and action items where the text states them. It does not join meetings or record audio. The Meet API lists conferences organized by each connected account; the Drive fallback finds eligible shared Meet documents. If sync imports zero, the screen shows counts for organizer meetings, Meet API transcripts, and Drive Meet documents. Check that the connected account can access the output and that the Google Drive API is enabled. Google conference transcript entries expire after 30 days, though Drive documents follow Drive retention. Each imported document is stored once; disconnecting stops future imports for that staff account and keeps already imported sources. Refresh tokens are encrypted in local storage. Google connection setup requires a Google account and project credentials; the automated test uses a mock Google API, not a live Google account. [Meet conference access](https://developers.google.com/workspace/meet/api/guides/conferences), [Meet transcript help](https://support.google.com/meet/answer/12849897?hl=en), [Drive Meet scope](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list).

## Demo walkthrough

1. Open **Sources → Add knowledge → Upload files**.
2. Drag all nine numbered Markdown files from [`demo-data`](demo-data) into the upload dialog, or use **Browse files**. Their frontmatter provides title, project, document date, and type. Echo imports them in date order.
3. Wait for each source to show **AI ready**. Adaption extracts summaries and explicit decisions. Uploads are processed in a queue.
4. Ask: **“Why did Atlas choose session caching, and what should Orion test before adopting it?”** Open the cited sources in the answer. See [`demo-data/README.md`](demo-data/README.md) for two more scenarios and the evaluation reference.
5. Open **Memory Radar**. The later Orion issue is checked against older Atlas and Vega records. Radar only creates a card if Adaption judges a concrete connection useful.
6. Open **Decision timeline** to review extracted decisions and their original sources.

You can also upload TXT, Markdown, CSV, JSON, and text-based PDF files, or paste text. Scanned PDFs need OCR and are not supported. Google Drive is used only to fetch Google-generated Meet transcripts and notes; there is no standalone Drive import.

## Commands

```powershell
npm.cmd run dev      # React app and local API, with live reload
npm.cmd run check    # Syntax checks for the server
npm.cmd run test     # API flow against a local mock of Adaption
npm.cmd run build    # Build the React app
$env:NODE_ENV='production'; npm.cmd run start  # Serve the built app and API
```

The production command requires `npm.cmd run build` first. The local server listens on `127.0.0.1:5173` by default. Uploaded records are saved in `storage/memory.json` and persist across restarts. Delete that file only if you want to reset your local workspace.

## Run on a Linux VPS

From the project directory:

```bash
npm ci
npm run build
HOST=0.0.0.0 PORT=5173 NODE_ENV=production npm run start
```

Open `http://YOUR_VPS_IP:5173`. `HOST=0.0.0.0` makes Echo listen on the VPS network interface; the default `127.0.0.1` accepts only connections from the VPS itself. Keep the terminal running or use your process manager to keep Echo running. Set `HOST` and `PORT` in `.env.local` if you prefer; environment variables in the command take priority.

If the page does not open, check each step on the VPS:

```bash
curl -I http://127.0.0.1:5173/
ss -ltnp | grep 5173
```

The first command should return HTTP 200, and the second should show `0.0.0.0:5173`. Then allow TCP port 5173 in both the VPS firewall and your hosting provider's firewall/security group. Include `http://` and `:5173` in the browser address. If using Nginx or another reverse proxy, keep `HOST=127.0.0.1` and proxy to that port instead.

For Google Meet sign-in on a VPS, use an HTTPS domain and set `GOOGLE_REDIRECT_URI` to that domain's `/api/google/callback` path. Add the exact same URI to the Google OAuth client's authorized redirect URIs. The local `127.0.0.1` callback in `.env.example` is only for local development.

## Structure

```text
D:\Hackathon\
├── demo-data\        Nine uploadable fictional reports and evaluation scenarios
├── server\
│   ├── adaption.js   Adaption Responses API and prompts
│   ├── auth.js       Organization accounts, password hashes, sessions
│   ├── google-meet.js Google OAuth and transcript sync
│   ├── memory.js     Disk storage, chunking, and retrieval
│   └── index.js      API and web server
├── src\
│   ├── api.js        Client API helper
│   ├── AuthScreen.jsx Sign-in and organization creation
│   ├── IntegrationsView.jsx Active service connections
│   ├── integrations.css Connection screen styles
│   ├── Dialogs.jsx   Upload and confirmation dialogs
│   ├── dialogs.css   Dialog and drop zone styles
│   ├── main.jsx      React interface
│   ├── workspace.css Workspace, staff, and login styles
│   └── styles.css    Responsive design
├── tests\            API integration test with a mock model service
├── storage\          Local memory and account data; ignored by Git
├── .env.example      Server configuration template
└── package.json      Scripts and dependencies
```

## AI flow

An upload is saved and divided into source passages. The server calls Adaption to extract a short summary and decisions explicitly present in the document. For questions, Echo retrieves relevant passages from uploaded sources and sends only those passages to Adaption. The model is instructed to cite source markers; answers without a valid marker are withheld. After a new upload, Echo retrieves older candidate passages and asks Adaption whether a concrete lesson should become a Radar discovery.

The API key is used only by `server/adaption.js`, not sent to the React client. Document text and retrieved passages are sent to Adaption for analysis, so use fictional demo files or material you are allowed to process. The server has organization and staff accounts for the local demo, but still needs HTTPS, account recovery, and audit logging before use as a public service. Live Adaption calls require a real key and were not exercised by the mock integration test.
