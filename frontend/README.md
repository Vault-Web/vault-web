# Frontend

The frontend is an Angular-based application providing the web interface and dashboard for Vault Web.

## Requirements

To develop or run the frontend independently, you will need:

- Node.js 22.12 or later in the Node 22 line used by CI and Deploy
- npm (comes with Node.js)
- Angular CLI 21 (optional; the project includes a local CLI dependency through npm)

The project uses:

- Angular 21
- TypeScript 5.9
- Tailwind CSS 4
- PrimeNG 21

## Dependency checks

Run `npm ci` and `npm audit --omit=dev` to check the production dependency graph.
The frontend is built as a browser application and the deployment serves its static
output. SockJS maps its Node WebSocket transport to the browser's native WebSocket
transport through its `browser` field. The Node transport is absent from the
production browser bundle. The lockfile also resolves the Node driver outside
the reported affected versions.

Tailwind and PostCSS run during the build. Check build-time dependencies separately
with `npm audit`.

## Local Development

The frontend can run against either an HTTP or HTTPS backend. In Bash,
run these commands from the `frontend` directory before starting either mode.

```bash
npm ci
touch public/runtime-config.local.js
```

The page loads this script on every visit. An empty file is enough to run the
portal on its own. `touch` preserves any configuration you already have.

### Default Local Mode (HTTP)

By default, `src/environments/environment.ts` is configured with:

- `useHttps = false`
- Backend base URL: `http://localhost:8080`

To start the development server:

```bash
npm start -- --ssl false
```

Open your browser at:

`http://localhost:4200`

Note: In this project, `npm start` defaults to running with SSL (`ng serve --ssl`). For HTTP development, explicitly pass `--ssl false`.

### HTTPS Dev Mode (Optional)

If your backend is running in HTTPS mode (`-Dspring-boot.run.profiles=dev`), update your environment file:

Set `useHttps = true` in `src/environments/environment.ts`.

Then start the frontend with SSL enabled:

```bash
npm start
```

Open your browser at:

`https://localhost:4200`

## Vault Web Runtime Configuration

### External Links (Navbar Dropdown / Mobile Menu)

To connect a local Vault Habits instance, put the following JavaScript in
`public/runtime-config.local.js` and reload the page. Git ignores this file.

```javascript
window.__VAULT_WEB_EXTERNAL_LINKS__ = [
  {
    name: "Habits",
    url: "http://localhost:9001/vault-web-login",
    forwardVaultWebToken: true,
  },
];
```

Add other links to the same array. Omit `forwardVaultWebToken` for ordinary
links. Set it to `true` only for a trusted service that explicitly supports
receiving the current Vault Web access token in the URL fragment.

## Running Tests

Execute the frontend unit test suite using the Karma test runner:

```bash
npm test
```

Or directly via the Angular CLI:

```bash
ng test
```

### Cloud API generator

With Docker running, use `npm run api:fixture:test` to test generation,
regeneration and stale-file detection against the bundled sample contract.
The test uses temporary directories and needs no running Cloud service.

For the real client, supply a revision-pinned provider export at
`src/app/api/contracts/cloud/openapi.yaml` or set `CLOUD_OPENAPI_SPEC`
to its path inside `frontend`. The sample is only for tests.

`npm run api:generate` replaces its entire output directory. The default is
`src/app/api/generated/cloud`. To override it, set `CLOUD_OPENAPI_OUTPUT`
to a dedicated subdirectory under `frontend`. For an existing nonempty
directory, the generator checks for its own `.openapi-generator/FILES`
inventory. Keep hand-written files outside this directory. Use
`npm run api:check` to compare output without replacing the client.

## Code Quality

Run ESLint checks using:

```bash
npm run lint
```

## Building

Create a production build with:

```bash
npm run build
```

The generated build artifacts are stored in the dist/ directory.

## Folder Structure

```text
frontend
├── public/                 # Public assets and runtime configuration files
│   └── stickers/           # Static sticker assets
│
└── src/
    ├── app/
    │   ├── config/         # Application configuration providers
    │   ├── core/           # Core HTTP interceptors, services, and utilities
    │   ├── models/         # TypeScript models and DTO interfaces
    │   ├── navbar/         # Navigation components and runtime link resolution
    │   ├── pages/          # Route views (dashboard, cloud, login, chat, etc.)
    │   └── services/       # Frontend services and API communication
    │
    ├── environments/       # Environment-specific configuration
    ├── main.ts             # Application entry point
    ├── polyfills.ts        # Browser compatibility setup
    └── styles.scss         # Global styling
```
