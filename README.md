<h1 align="center">
  <img src="docs/logoDrawers.png" alt="drawers" width="480">
</h1>

<p align="center">
  A local-first Markdown notes extension for the browser's side panel, with optional sync to your own server.
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-0.3.0-d4975a" />
  <img alt=".NET" src="https://img.shields.io/badge/.NET-10-512BD4" />
  <img alt="React" src="https://img.shields.io/badge/React-19-61DAFB" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-6.x-3178C6" />
  <img alt="PostgreSQL" src="https://img.shields.io/badge/PostgreSQL-16-336791" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue" />
</p>

Notes stay on your device and work offline, with no account needed. To have them on more than one machine, log in and turn on sync.

<!-- Add screenshots or a short GIF here, for example: ![drawers](docs/screenshots/editor.png) -->

## Features

- **Side panel:** click the toolbar icon to open it next to any page. It reopens on the last screen you used.
- **Markdown editor** with an Edit / Preview toggle, made for a narrow panel. Auto-save after 1 second of inactivity.
- **GitHub-style preview:** tables, fenced code blocks, blockquotes, images, links, heading links (`[go](#my-title)`), and task lists you can toggle with a click, in the editor or in the preview. Raw HTML is sanitized.
- **Notes from the web:** the **+** button creates a note titled after the page in the active tab, and **Save selection as note** (right-click menu) saves the selected text as a quote with a link back to the page. The drawer groups notes by site, with **This site** first.
- **Search and bookmarks:** search titles and content, and filter by star.
- **Trash:** deleted notes go to **Recently deleted** and can be restored.
- **Backup:** save all notes to a JSON file, or import one.
- **Optional sync** with your own server, with conflict resolution.
- **Local first:** everything works offline and without an account.

The project follows GitHub Flavored Markdown. Features without a GitHub equivalent, like Obsidian-style `[[wikilinks]]`, are out of scope.

## Getting started

### Install the extension

1. Download `drawers-vX.Y.Z.zip` from the [Releases](../../releases) page and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the unzipped folder.
3. Click the extension's toolbar icon to open the side panel.

You need Chrome 114+, or another Chromium-based browser with side panel support. Local notes work right away. To sync, run your own server (next section): the extension talks to `https://localhost:7269`.

### Run the sync server (optional)

Requirements: .NET 10 SDK and Docker with Docker Compose (for PostgreSQL).

```bash
git clone https://github.com/henriqt/notes-project.git
cd notes-project
```

**1. Database**

```bash
cp .env.example .env     # then set DB_PASSWORD
docker compose up -d
```

**2. API**

Create `api/appsettings.Development.json` (it is gitignored):

```json
{
  "ConnectionStrings": {
    "DefaultConnection": "Host=127.0.0.1;Port=5432;Database=notes_db;Username=postgres;Password=<DB_PASSWORD from .env>"
  },
  "Jwt": {
    "Key": "<random string with at least 32 characters>"
  }
}
```

You can generate the key with `openssl rand -base64 64`. Then run:

```bash
dotnet dev-certs https --trust   # first time only
cd api
dotnet run --launch-profile https
```

The API runs at `https://localhost:7269` and Swagger at `https://localhost:7269/swagger`. The tables are created automatically on startup, and existing databases get new columns on the next startup, so no manual migration is needed.

### Build the extension from source

Requires Node.js 20.19+ or 22.12+.

```bash
cd client
npm install
npm run build
```

Then load the `client/dist` folder with **Load unpacked**, as above. The API address is set in `client/src/api/client.ts` (`API_BASE`) and in the `host_permissions` of `client/manifest.config.ts`.

**Extension ID and CORS.** The API only accepts requests from one extension ID, set in `Program.cs` (`WithOrigins("chrome-extension://<id>")`). To get a stable ID on your machine:

1. Generate a key: `openssl genrsa -out extension-key.pem 2048` and save it as `client/extension-key.pem` (it is gitignored).
2. Rebuild and reload the extension, then copy its ID from the extensions page.
3. Put that ID in the CORS policy in `Program.cs` and restart the API.

Without the key, Chrome gives the extension a random ID. Local notes still work, but sync is blocked by CORS.

## How it works

### Local first and optional sync

- Notes are stored in `chrome.storage.local`, so the app works offline and without logging in.
- Sync is turned on with the **Keep syncing** toggle in the footer of the notes drawer. It needs a login.
- A full check runs when the toggle is turned on, when the panel opens, and when the connection comes back. After that, local changes are sent automatically after each save.
- Sync compares a content hash of each note against the hash saved at the last sync to tell which side changed, and keeps a tombstone for notes deleted on the device.
- **Conflicts** (both sides changed, or one side deleted while the other edited) open a modal where you pick the local or the server version, one note at a time.
- Deletions are confirmed before they are applied, so a note is never removed by surprise.
- Notes deleted on the device go to the server trash instead of being erased, so they can still be restored.
- If the server is unreachable, sync keeps the toggle on and retries instead of failing.
- Notes from a different account are treated as never synced, so they are uploaded instead of deleted.

### Trash

- Deleting a note moves it to **Recently deleted**, opened from the trash button in the drawer header.
- Notes stay there until you restore them or delete them for good. There is no time limit, and **Empty** clears everything after a confirmation.
- With login and sync on, the trash follows your account: a note deleted on one device shows up in **Recently deleted** on the others after the next full check (when the panel opens, for example). Notes that were never synced stay only on the device.
- Restoring a note whose deletion already reached the server brings back the same note, so it needs a login and a connection.
- **Delete for good** and **Empty** also remove the notes from the server.

### Backup

- The backup button in the drawer header opens a modal to save or import a backup.
- **Save backup** downloads all notes as `notes-backup-YYYY-MM-DD.json`, with title, content, bookmark, dates, and page link. Ids and sync data are left out.
- **Import backup** adds the notes of a file as new local notes, so the next sync uploads them. Exact copies (same title and content) are skipped, and the same title with different content is numbered, like `Title (1)`.
- Files are checked before use: a supported version, up to 20 MB, and the same size limits as the API (200 characters for titles, 200,000 for content). Invalid entries are skipped and counted in the result message.

### Account

- Login and registration live inside the side panel (the **Log in** button in the drawer footer).
- Accounts use a username instead of an email: 3 to 32 characters, with letters, numbers, `_` and `-`. Usernames are trimmed and lowercased, so `Foo` and `foo` are the same account.
- Logout asks whether to also clear the notes and the trash stored on the device, and shows how many notes have unsynced changes.
- When the session expires, sync is turned off and a notice asks you to log in again.

## Permissions and privacy

| Permission | Why it is needed |
|---|---|
| `storage` | Keeps notes, trash, and the last screen on the device. |
| `sidePanel` | Shows the app in the browser's side panel. |
| `tabs` | Reads the URL and title of the active tab, for the **+** button and for grouping notes by site. |
| `contextMenus` | Adds **Save selection as note** to the right-click menu. |
| Host access to your server | Lets sync talk to your API (`https://localhost:7269/*` by default). |

The page URL of a note stays in `chrome.storage.local` and is only used to group the drawer. The quote and the link written inside a note are part of its text, so they are sent to your API when sync is on. Sync sends nothing else about the page.

## Security

- Passwords are hashed with BCrypt (8 to 72 characters). Usernames are normalized and validated on the server.
- Login and register are rate limited to 10 requests per minute per IP.
- JWT tokens last 2 hours and are validated for issuer, audience, lifetime, and signing key. The API refuses to start with a missing or short key.
- Parameterized SQL (Dapper) and a 1 MB request size limit on the notes endpoints.
- Every note query is filtered by the logged-in user, and a note can only be deleted for good after it is in the trash.
- CORS is restricted to a single `chrome-extension://` origin. Secrets stay out of Git (`.env`, `appsettings.Development.json`, `*.pem`).
- Notes are rendered with `marked` and sanitized with `DOMPurify`.
- Backup files are not trusted: every field is checked and size limited before import. A backup holds only notes, never a token or account data.

## Architecture

```text
notes-project/
├── api/                  ASP.NET Core Web API (JWT, Dapper, PostgreSQL)
├── client/               Chrome extension (React + TypeScript + Vite)
├── docs/                 Logo and API reference
├── docker-compose.yml    PostgreSQL for local development
├── CHANGELOG.md          Release notes
└── .env.example          Database credentials template
```

- The extension is the only client. The API is used only for login and sync.
- The API answers only to the extension, through a CORS policy for a single extension ID.
- Chrome extension on Manifest V3, with the side panel as the single screen of the UI.
- A background service worker opens the panel from the toolbar icon and registers the context menu.
- The API uses raw SQL through Dapper. The tables are created at startup from `Database/init.postgres.sql`.

**Built with:** .NET 10 / ASP.NET Core, PostgreSQL 16, Dapper + Npgsql, JWT Bearer, BCrypt.Net, Swagger (development only), React 19, TypeScript, Vite + `@crxjs/vite-plugin`, `marked`, `DOMPurify`, Docker Compose.

## Configuration

| Variable | Description |
|---|---|
| `DB_USERNAME` | PostgreSQL user, read by Docker Compose from `.env`. Defaults to `postgres`. |
| `DB_PASSWORD` | PostgreSQL password, read by Docker Compose from `.env`. Required. |
| `ConnectionStrings:DefaultConnection` | Connection string used by the API, set in `api/appsettings.Development.json`. |
| `Jwt:Key` | Secret key used to sign and validate JWT tokens, with at least 32 characters. The API refuses to start without it. |
| `Jwt:Issuer` / `Jwt:Audience` | Token issuer and audience. Both default to `NotesProjectAPI` in `appsettings.json`. |

## API

The API handles login and sync. Endpoints, request and response examples, and status codes are in [docs/API.md](docs/API.md).

## Development

```bash
cd client
npm run lint
npm run build

cd ../api
dotnet build
```

## Roadmap

- Docker setup for the full app (API and database with a single `docker compose up`)
- A setting for the sync server address (today it is set in code)
- More GitHub Markdown in the preview: alerts, footnotes, emoji shortcodes, syntax highlighting, math, and diagrams
- Related notes when you return to a page
- Runnable HTTP blocks and smart paste formatting for developer notes
- AI-assisted note formatting
- Personal integrations (for example Spotify and Steam)
- Line-by-line diff in the sync conflict screen

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License

Distributed under the MIT license. See `LICENSE` for more information.