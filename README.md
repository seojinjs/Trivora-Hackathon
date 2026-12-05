# KNOT

KNOT is a React workspace for organizational memory. Create an organization and sign in, then upload reports and notes. Staff share that organization's knowledge. Adaption AI extracts decisions, answers questions with citations, and checks whether new issues relate to older knowledge.

## Requirements

- Node.js 20 or newer
- An Adaption API key with available credits
- A Supabase project for persistent server storage

## Set up on Windows PowerShell

Run these commands from `D:\Hackathon`:

```powershell
npm.cmd install
Copy-Item .env.example .env.local
notepad .env.local
npm.cmd run dev
```

In `.env.local`, replace the empty `ADAPTION_API_KEY` value with your key. Keep keys on your server and out of Git or chat. Set up Supabase below before using the deployed app. Open `http://127.0.0.1:5173` after the server starts. If your key does not have access to the default model, set `ADAPTION_MODEL` to a model enabled for your account.

On first launch, choose **Create workspace**. The creator is the admin. Open **Team & account** to add staff accounts; each person signs in with their own email and initial password, then can change it in that page. Sources, questions, decisions, and related-work results are shared within the organization and separated from other organizations. Existing local sources, if present before this upgrade, move to the first organization created. Deploy behind HTTPS and add account recovery and audit logging before using it for a real organization.

## Supabase storage

KNOT stores organization accounts, sessions, encrypted Google refresh tokens, extracted document text, decisions, and related-work results in Supabase Postgres. The server uses a private `knot_state` table with JSONB `auth` and `memory` records. Writes check a revision number so concurrent requests cannot silently overwrite one another. The React app never receives the Supabase secret key.

1. Create a Supabase project. In **SQL Editor**, run [`supabase/schema.sql`](supabase/schema.sql). This creates the table, enables row-level security, and gives browser roles no table access.
2. In **Project Settings → API Keys**, copy the project URL (`https://PROJECT_REF.supabase.co`) and a server-only `sb_secret_` key. Put them in `.env.local` as `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. `SUPABASE_URL` is the HTTPS API URL, not a Postgres connection string: it must not contain a pooler hostname, port `6543`, or `/postgres`. Never use a `VITE_` prefix or put the secret key in browser code.
3. If this is a fresh workspace, restart KNOT. It will create its Supabase records when you register. When both variables are absent, KNOT uses local JSON files for development and tests. If local data exists while the matching Supabase record is empty, KNOT requires migration before accepting cloud writes. If only one setting is present or Supabase is unavailable, it fails rather than silently writing to local storage.

**Move existing VPS data:** Stop KNOT on the VPS, back up its `storage/auth.json`, `storage/memory.json`, and `.env.local`, then configure Supabase and run `npm run migrate:supabase` from that same VPS project directory. The command imports both JSON files only if the Supabase records are empty. It never overwrites different cloud data and leaves local files in place. Keep the same `GOOGLE_TOKEN_SECRET` value so existing Google connections can still be decrypted. Start KNOT again and sign in with your existing staff account. Run this on the VPS that has your real data, rather than on a local checkout with different accounts.

[Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys) describe why the secret key belongs on the server. KNOT does not use Supabase Auth; existing KNOT staff logins and password hashes remain in the `auth` record.

## Google Drive and Meet

KNOT uses one Google account connection for both features. Each staff member connects their own Google account in **Connected apps**. **Google Drive** shows that account’s My Drive folders and files shared with them. Staff select up to 10 supported files at a time to copy into the team’s shared Documents. Other Drive files are not imported automatically. Google Meet transcripts and notes continue to sync every five minutes.

1. In Google Cloud, enable the **Google Drive API** and **Google Meet REST API**. Create an OAuth web application client and add the exact callback URL to its authorized redirect URIs. For local development, use `http://127.0.0.1:5173/api/google/callback`. For a VPS, use an HTTPS domain and its `/api/google/callback` path.
2. Configure the OAuth consent screen for the Meet read scope, the Meet-created Drive file read scope, and `drive.readonly`. Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and a stable, long random `GOOGLE_TOKEN_SECRET` in `.env.local`. Restart KNOT.
3. Open **Connected apps → Connect Google** and approve the read-only permission. Accounts connected before Drive browsing was added must use **Reconnect Google** once. Open **Google Drive** in the sidebar to browse folders, search the current folder, and select files. Meeting output appears in Documents after automatic or manual sync.

The Drive browser shows Google Docs, Sheets, Slides, PDFs, text, Markdown, CSV, and JSON files. Text-based PDFs work; scanned PDFs need OCR. Google Sheets export their first sheet as CSV. Files that cannot be converted to text are shown but cannot be selected. Each imported file is analyzed by Adaption and linked to its original Drive ID so repeated imports are skipped. Google credentials stay on the server; Google refresh tokens are encrypted before storage in Supabase or local development files.

The `drive.readonly` scope allows KNOT to view and download all files in the connected account. KNOT lists Drive files when staff browse and copies only files they select; the separate Meet sync imports meeting output. Google labels this a restricted scope, so a public production OAuth app may require Google verification and a security assessment. The local test suite uses a mock Google API, not a live Google account. [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth), [Drive downloads and exports](https://developers.google.com/workspace/drive/api/guides/manage-downloads), [Meet conference access](https://developers.google.com/workspace/meet/api/guides/conferences).

## WhatsApp bot

KNOT reads the WhatsApp Business Cloud API **Phone Number ID** and system-user access token from `.env.local`; neither is entered in the browser or stored in the workspace database. The server connects the configured Business number automatically. Each staff member clicks **Link my WhatsApp**, which opens a chat with that number and prefills their unique `LINK CODE` message. They tap **Send** in WhatsApp to complete linking. Codes expire after 10 minutes and work once. Each staff member's personal number links to their own KNOT account. Plain text questions receive document-grounded answers with citations when a source matches. With no matching source, Adaption gives a general answer and does not claim workspace knowledge. Slash commands are `/help`, `/recent` (or `/files`), `/decisions`, `/status`, and `/unlink`.

The Connected apps card hides the Business bot's identity. After linking, it shows only the staff member's WhatsApp profile name, masked personal number, and link date. Existing links made before these fields were tracked can be relinked to populate them. KNOT stores only the masked number and a keyed hash of the full sender ID.

Linked staff can send WhatsApp documents, images, audio, and video up to 10 MB. KNOT stores each file as a private attachment and lists it in Documents with the staff member's name. TXT, Markdown, CSV, JSON, and text-based PDFs are also extracted and analyzed; other formats remain downloadable but are marked **File stored**. With Supabase enabled, binary attachments go into a private `knot-attachments` Storage bucket created by the server on first upload. KNOT serves downloads only through an authenticated, workspace-scoped route. Without Supabase, attachments live under `storage/files`. [Meta's media API](https://www.postman.com/meta/whatsapp-business-platform/request/ptjyi84/retrieve-media-url) requires a separate authenticated download after each media webhook.

Set up the shared Meta app on the VPS:

1. In `.env.local`, set `WHATSAPP_APP_SECRET` from Meta App Settings, a long random `WHATSAPP_VERIFY_TOKEN`, a separate random `WHATSAPP_TOKEN_SECRET` of at least 32 characters, `WHATSAPP_PHONE_NUMBER_ID`, and `WHATSAPP_ACCESS_TOKEN`. Generate the access token in Meta Business Settings → Users → System Users: create or select a system user, assign the WhatsApp Business Account, select **Generate new token**, choose your app, and grant `whatsapp_business_messaging` and `whatsapp_business_management`. Keep these values server-only. If the server hosts multiple KNOT workspaces, set `WHATSAPP_ORGANIZATION_ID` to the intended workspace UUID so another workspace cannot claim the Business number. `WHATSAPP_GRAPH_VERSION` defaults to `v27.0` if omitted. Restart KNOT.
2. In Meta's WhatsApp webhook configuration, use `https://YOUR_DOMAIN/api/whatsapp/webhook` as the callback URL and the same `WHATSAPP_VERIFY_TOKEN` as the Verify Token. Subscribe the WhatsApp Business Account to the `messages` field. All numbers connected in KNOT must be managed through this Meta app and webhook.
3. Open **Connected apps** in KNOT. The Business number is connected automatically after Meta validates it. Each staff member uses **Link my WhatsApp** from their own account. If using a Meta test number, add permitted recipient numbers in Meta first.

The server verifies Meta's `X-Hub-Signature-256` before reading webhook messages. The access token remains in the server environment; personal WhatsApp IDs and processed message IDs are stored as keyed hashes. A Business Phone Number ID cannot be connected to two KNOT organizations. Unlinked senders get no document response. The bot replies only to incoming messages; it sends no broadcasts or proactive notifications. WhatsApp questions and retrieved source passages are sent to Adaption for cited answers. The test suite mocks Meta and Adaption; a live Meta account was not exercised here. Meta's [webhook guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started) describes verification and signatures. Keep this integration focused on organization document access; Meta's [Business Solution Terms](https://www.whatsapp.com/legal/business-solution-terms/) place limits on general-purpose AI assistants.

## Demo walkthrough

1. Open **Documents → Add document → Upload files**.
2. Drag all nine numbered Markdown files from [`demo-data`](demo-data) into the upload dialog, or use **Browse files**. Their frontmatter provides title, project, document date, and type. KNOT imports them in date order.
3. Wait for each source to show **AI ready**. Adaption extracts summaries and explicit decisions. Uploads are processed in a queue.
4. Ask: **“Why did Atlas choose session caching, and what should Orion test before adopting it?”** Open the cited sources in the answer. See [`demo-data/README.md`](demo-data/README.md) for two more scenarios and the evaluation reference.
5. Open **Related past work**. The later Orion issue is checked against older Atlas and Vega records. KNOT only shows a finding if Adaption judges the connection useful.
6. Open **Decisions** to review extracted decisions and their original sources.

You can also upload TXT, Markdown, CSV, JSON, and text-based PDF files, or paste text. Scanned PDFs need OCR and are not supported. Google Drive files can also be browsed and imported by selection from inside KNOT.

## Commands

```powershell
npm.cmd run dev      # React app and local API, with live reload
npm.cmd run check    # Syntax checks for the server
npm.cmd run test     # API flow against a local mock of Adaption
npm.cmd run build    # Build the React app
$env:NODE_ENV='production'; npm.cmd run start  # Serve the built app and API
```

The production command requires `npm.cmd run build` first. The local server listens on `127.0.0.1:5173` by default. With Supabase configured, persistent records are in Supabase. Without Supabase settings, development uses `storage/memory.json` and `storage/auth.json`.

## Run on a Linux VPS

From the project directory:

```bash
npm ci
npm run build
HOST=0.0.0.0 PORT=5173 NODE_ENV=production npm run start
```

Open `http://YOUR_VPS_IP:5173`. `HOST=0.0.0.0` makes KNOT listen on the VPS network interface; the default `127.0.0.1` accepts only connections from the VPS itself. Keep the terminal running or use your process manager to keep KNOT running. Set `HOST` and `PORT` in `.env.local` if you prefer; environment variables in the command take priority.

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
│   ├── whatsapp.js   Meta Cloud API, messages, and media imports
│   ├── file-store.js Private Supabase or local attachment storage
│   ├── memory.js     Document state, chunking, and retrieval
│   ├── state-store.js Supabase and local storage adapter
│   └── index.js      API and web server
├── src\
│   ├── api.js        Client API helper
│   ├── AuthScreen.jsx Sign-in and organization creation
│   ├── IntegrationsView.jsx Active service connections
│   ├── WhatsAppView.jsx WhatsApp connection and staff linking
│   ├── integrations.css Connection screen styles
│   ├── Dialogs.jsx   Upload and confirmation dialogs
│   ├── dialogs.css   Dialog and drop zone styles
│   ├── main.jsx      React interface
│   ├── workspace.css Workspace, staff, and login styles
│   └── styles.css    Responsive design
├── tests\            API integration test with a mock model service
├── supabase\         SQL schema for cloud storage
├── scripts\          One-time local-to-Supabase migration
├── storage\          Local development data and migration backup; ignored by Git
├── .env.example      Server configuration template
└── package.json      Scripts and dependencies
```

## AI flow

An upload is saved and divided into source passages. The server calls Adaption to extract a short summary and decisions explicitly present in the document. For questions, KNOT retrieves relevant passages from uploaded sources and sends only those passages to Adaption. The model is instructed to cite source markers; answers without a valid marker are withheld. After a new upload, KNOT retrieves older candidate passages and asks Adaption whether a concrete lesson should appear in Related past work.

The API key is used only by `server/adaption.js`, not sent to the React client. Document text and retrieved passages are sent to Adaption for analysis, so use fictional demo files or material you are allowed to process. The server has organization and staff accounts for the local demo, but still needs HTTPS, account recovery, and audit logging before use as a public service. Live Adaption calls require a real key and were not exercised by the mock integration test.
