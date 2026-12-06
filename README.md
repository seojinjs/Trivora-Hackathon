# KNOT

KNOT is a team knowledge workspace. Staff can bring in reports, Google Drive files, Google Meet output, and WhatsApp attachments, then ask workspace questions and open the sources cited in document-grounded answers. Adaption AI extracts summaries and decisions and helps connect new work to relevant past work.

## What is built

- **Shared workspaces:** an organization has staff accounts, shared documents, and separate data from other organizations.
- **Document intake:** drag and drop or paste text; import selected files from Google Drive; sync available Meet transcripts and notes; send attachments from a linked WhatsApp account.
- **Source attribution:** Documents shows who added each item, including web, Drive, Meet, and WhatsApp imports.
- **AI analysis:** Adaption extracts a summary and decisions from indexed text. Questions use retrieved passages and return source citations. Related past work highlights useful connections to earlier sources.
- **Connected apps:** each staff member connects their own Google account and links their personal WhatsApp number to their KNOT login.
- **Storage:** Supabase stores workspace state in production; local JSON files are available for development. WhatsApp attachments use a private Supabase Storage bucket or local files.

The UI is built with React and Vite. A Node.js server handles authentication, imports, retrieval, Adaption calls, and storage. Keys stay on the server.

## Quick start

Requirements: **Node.js 20+** and an Adaption API key with access to the configured model.

```powershell
npm.cmd ci
Copy-Item .env.example .env.local
# Edit .env.local and set ADAPTION_API_KEY
npm.cmd run dev
```

Open `http://127.0.0.1:5173`, create a workspace, and add staff in **Team & account**. For local development, KNOT uses `storage/auth.json` and `storage/memory.json` when both Supabase settings are blank. These local files and `.env.local` are ignored by Git.

The server reads `.env.local` automatically. Environment variables already set in the shell take priority. Use [`.env.example`](.env.example) as the list of supported settings.

## Configuration

| Feature | Settings | Notes |
| --- | --- | --- |
| Adaption AI | `ADAPTION_API_KEY`, optional `ADAPTION_MODEL` | Needed for analysis and answers. The default model is set in `.env.example`. |
| Server | `HOST`, `PORT` | Defaults to `127.0.0.1:5173`. Use `HOST=0.0.0.0` for direct access by VPS IP. |
| Supabase | `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Set both for persistent server storage. `SUPABASE_URL` is the HTTPS project URL, such as `https://project-ref.supabase.co`, not a Postgres pooler URL. |
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_SECRET`, `GOOGLE_REDIRECT_URI` | One OAuth connection per staff member for Drive and Meet. |
| WhatsApp | `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_TOKEN_SECRET`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` | One server-managed Business number; staff link their own numbers. `WHATSAPP_TOKEN_SECRET` must be at least 32 characters. |
| WhatsApp workspace | `WHATSAPP_ORGANIZATION_ID` | Set the intended workspace UUID when one server hosts multiple organizations. |

### Supabase

1. Create a Supabase project. Run [`supabase/schema.sql`](supabase/schema.sql) in its SQL Editor. This creates the private `knot_state` table and grants access to the server role only.
2. Set `SUPABASE_URL` to the project's HTTPS API URL and `SUPABASE_SECRET_KEY` to a server-only secret key. Restart KNOT. Do not use a `VITE_` prefix for secrets.
3. If you already have local data, stop the server and back up `storage/` and `.env.local`. On the machine holding that data, run `npm run migrate:supabase` before restarting. The migration imports local `auth` and `memory` records only when the matching cloud records are empty. Keep `GOOGLE_TOKEN_SECRET` unchanged so existing connections remain readable.

Workspace accounts, sessions, document text, extracted decisions, and encrypted Google refresh tokens are stored in the `auth` and `memory` records. Binary WhatsApp attachments use a private `knot-attachments` bucket that the server creates on first upload. Downloads go through an authenticated, workspace-scoped API route.

### Google Drive and Meet

1. In Google Cloud, enable the **Google Drive API** and **Google Meet REST API**. Create an OAuth web client and register the exact `GOOGLE_REDIRECT_URI`. For local use it is `http://127.0.0.1:5173/api/google/callback`; on a deployed site use its HTTPS domain.
2. Configure consent for the Meet read scope, Meet-created Drive file read scope, and `drive.readonly`. Set the four Google variables in `.env.local` and restart.
3. Each staff member opens **Connected apps** and connects Google. **Google Drive** lets them browse and select supported files to import. KNOT does not bulk import their Drive. Meet transcripts and notes are checked about every five minutes and can also be checked manually.

Drive supports Google Docs, Sheets, Slides, text files, Markdown, CSV, JSON, and text-based PDFs. Scanned PDFs need OCR, which is not included. A Meet transcript or note must exist in the connected account before KNOT can sync it. If a Google account was connected before Drive browsing was added, reconnect once to grant the additional read-only scope.

### WhatsApp

1. In Meta, configure a WhatsApp Business Cloud API number and a system-user access token for the app. Put the WhatsApp variables in the server's `.env.local`. `WHATSAPP_GRAPH_VERSION` defaults to `v27.0` and can be set explicitly.
2. Set the webhook callback to `https://YOUR_DOMAIN/api/whatsapp/webhook`, use the same `WHATSAPP_VERIFY_TOKEN`, and subscribe the WhatsApp Business Account to the `messages` field. The server checks Meta's webhook signature.
3. Each staff member clicks **Link my WhatsApp** in **Connected apps**, opens the prepared chat, and sends the link message. Their linked profile name and masked personal number are shown in KNOT. The Business bot account details are hidden in the UI.

Linked staff can ask questions in plain text or use `/help`, `/recent` (also `/files`), `/decisions`, `/status`, and `/unlink`. Files sent to the bot appear in Documents under that staff member's name. TXT, Markdown, CSV, JSON, and text-based PDFs are indexed; other supported media are saved as downloadable attachments. The attachment limit is 10 MB. The bot replies to incoming messages; it does not send broadcasts.

## Demo in under five minutes

1. Create or sign in to a workspace. Open **Documents → Add document → Upload files**.
2. Drag the nine numbered Markdown files from [`demo-data/`](demo-data) into the upload dialog. They are fictional reports with dates and project metadata.
3. Wait for **AI ready**, then ask: **“Why did Atlas choose session caching, and what should Orion test before adopting it?”** Open the cited reports.
4. Show **Decisions** and **Related past work** to explain how KNOT connects the new Orion issue with earlier Atlas and Vega work.
5. If Google or WhatsApp is configured, show a Drive selection or a linked WhatsApp question/file. The core demo works with the included files alone.

[`demo-data/README.md`](demo-data/README.md) includes two more questions and the expected source documents. AI responses depend on the configured model and should be checked against those sources.

## Commands

```text
npm run dev                Start the app and API for local development
npm run check              Check server-side JavaScript syntax
npm run test               Run mock-backed API and integration tests
npm run build              Build the React app into dist/
npm run start              Start the server (set NODE_ENV=production for the built UI)
npm run migrate:supabase   Move existing local JSON state to an empty Supabase state
```

For a Linux VPS using a public IP:

```bash
npm ci
npm run check && npm run test && npm run build
HOST=0.0.0.0 PORT=5173 NODE_ENV=production npm run start
```

Allow the chosen port in the VPS and provider firewalls. For HTTPS, use a reverse proxy and set `GOOGLE_REDIRECT_URI` to the public HTTPS callback. Keep `.env.local` only on the server. If using a reverse proxy, KNOT can listen on `127.0.0.1` instead of a public interface.

## Repository map

```text
src/             React views, navigation, dialogs, themes, and responsive CSS
server/          HTTP API, authentication, AI, imports, retrieval, and storage
supabase/        Database schema
scripts/         Local-to-Supabase migration
demo-data/       Nine fictional uploadable reports and evaluation reference
tests/           Mock-backed API and integration tests
public/          Favicon and static assets
```

## Current limits

- Text extraction supports text-based PDFs; scanned PDFs require OCR.
- Google OAuth and Meta WhatsApp require your own configured accounts and HTTPS callbacks for deployment. Mock tests do not prove those live accounts are configured.
- Before handling real organization data, add account recovery, audit logging, and deployment monitoring. Only upload material your team is permitted to process with Adaption and the connected services.
