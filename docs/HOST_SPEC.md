# VOID host contract for sandbox apps (platform API 1.1)

This document is the contract between `@void-platform/sdk` and any VOID host. VOID Core must implement it before
sandbox apps can be installed or tested live. The local `void dev` harness implements the same contract and is the
reference implementation (`packages/cli/src/dev.ts`, `packages/cli/src/harness/main.ts`, `packages/sdk/src/host.ts`).

Status: **SDK side implemented. Core side not yet implemented.**

## 1. Manifest changes

Core's manifest validator (`apps/api/src/schemas/extension_manifest.py`) must accept a second runtime:

```json
"runtime": { "type": "sandbox", "entry": "app/main.js", "styles": "app/main.css" }
```

- `entry` is required and matches `^app/(segment/)*segment\.js$`. `styles` is optional and matches the same with `.css`.
- For sandbox apps, `modules[]` items have no `entry`. Every module renders the same bundle, and the app reads
  `context.module.id` to decide what to show.
- `platformApi.minimum` must be at least `1.1.0`. Core advertises host version `1.1.0` once this ships.
- Every other rule is unchanged: scopes, collections, `elements`, tools and knowledge providers.
- `@void-platform/manifest` already enforces these rules, and its tests include Core's existing manifests.

## 2. Artifact changes

`apps/api/src/services/app_artifact.py` must accept the `app/*.js` and `app/*.css` members a sandbox manifest
declares. The existing limits stay the same: 256 KiB per member, 512 KiB per archive, 2 MiB expanded, 33 members.
The CLI enforces the same limits. JS and CSS members must be UTF-8 text, and Core must not parse them as JSON.

## 3. Frame

Core mounts each sandbox module in its own iframe:

```html
<iframe sandbox="allow-scripts allow-forms" srcdoc="..."></iframe>
```

- Do **not** add `allow-same-origin`. The frame must have an opaque origin (`self.origin === "null"`).
- `allow-forms` is required. Without it, Chrome never fires `submit` events. `form-action 'none'` keeps forms local.
- Serve the document with this CSP. Use a meta tag when using `srcdoc`, or a header when serving from a URL:

```
default-src 'none'; script-src 'nonce-<random>'; style-src 'unsafe-inline'; img-src data: blob:;
font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'
```

- Document layout: Core's theme CSS (`THEME_CSS` exported by `@void-platform/sdk/host`), the app's stylesheet,
  `<div id="root"></div>`, then the app bundle as one `<script type="module" nonce>`. Escape `</script` and `<!--` in
  inline content (see `frameDocument` in `packages/cli/src/dev.ts`).
- The bundle comes from the verified, unrevoked artifact pinned by the installation. Never load it from the
  publisher's servers.

## 4. Bridge protocol v1

Types live in `packages/sdk/src/protocol.ts`. Core should import `hostApp` / `serveHost` from
`@void-platform/sdk/host` rather than reimplement them.

1. The app posts `{type:"void-ready", protocol:1}` to its parent.
2. The host checks that `event.source` is that frame's `contentWindow`, then posts
   `{type:"void-init", protocol:1, context}` with one transferred `MessagePort`. After that, all traffic uses the port.
3. The app sends `{type:"request", id, method, params}`. The host replies with
   `{type:"response", id, ok:true, value}` or `{type:"response", id, ok:false, error:{code, message}}`.
4. The host pushes `{type:"event", name, payload}` for `theme`, `context`, `records-changed` and `visibility`.

The methods are `storage.list|get|create|replace|remove` (each takes `collection`), `ui.setTitle` and `ui.toast`.

Context fields are `app`, `module`, `workspaceId`, `projectId`, `canWrite`, `theme`, `locale`, `dev` and `limits`
(`maxRecordBytes` 16384, `maxListLimit` 10, `maxConcurrent` 4).

### Host obligations

- The **API** must recheck every storage call: CapBAC on the workspace or project, an active installation, consented
  scopes, the pinned artifact, a matching installation revision, and that the collection is declared in the
  manifest. The frame's checks are a convenience, not security.
- Storage partition: `ui:<module-id>` for workspace pages and `ui:<module-id>:project:<uuid>` for project tabs, so
  element mappings resolve per module.
- Never forward the user's access token into the frame. Error messages sent to the app must not include
  server internals. `serveHost` already maps unknown errors to `internal`.
- On revocation, disable or a revision change, dispose the port and unmount the frame.
- Emit `records-changed` when the same collection changes in another tab or in Lattice.
- Hidden dashboard tabs keep their frames mounted. Emit `visibility` when a tab is shown or hidden.

## 5. Dev sessions (live testing before review)

`void dev --live` and `void submit` call these endpoints with the developer's normal bearer token. They are
implemented client-side in `packages/cli/src/live.ts` and `submit.ts`.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| POST | `/api/v1/dev-sessions` | `{workspace_id, manifest}` | `{id, revision, path}` |
| PUT | `/api/v1/dev-sessions/{id}/bundle` | `.voidapp` ZIP, header `X-Artifact-SHA256` | `{revision}` |
| DELETE | `/api/v1/dev-sessions/{id}` | none | 204 |

Rules for Core:

- Gate the endpoints behind a `DEV_SESSIONS_ENABLED` setting. Return 404 when it is disabled; the CLI prints a clear
  message.
- The caller must be a verified developer (developer opt-in) and a member of the workspace. A session is visible
  **only to its creator**. No other member sees it in navigation, Lattice, Intelligence, tools or Market.
- The manifest goes through the same validator. The bundle goes through the same artifact verification, and its
  SHA-256 must match the header.
- The first open in the web app shows the normal consent screen with a "Development build, not reviewed" label.
  Consent is stored per session. A bundle that requests new scopes requires consent again.
- Each PUT increments `revision` and emits an event so the open frame reloads. The CLI sends at most one upload at
  a time.
- Sessions use their own storage partition, which is deleted with the session. They expire after 24 hours without
  an upload. Limit each developer to 3 active sessions and 120 uploads per hour.
- `path` is the web route that opens the session, for example `/dashboard/apps/dev/{id}`.
- Record element mappings so the developer can check Lattice integration. Show dev records in the developer's own
  Lattice view only, marked as development records.

## 6. Submission

`void submit` uses the existing Developer Portal routes:

- `GET /app-registry/publishers`
- `GET /developer-portal/publishers/{id}/repositories`
- `POST .../repositories/{link}/builds` (the default)
- `POST .../repositories/{link}/submissions` (with `--upload`)

The Core build worker currently runs the old VDK packer. For sandbox apps it must package the committed `app/`
output byte-for-byte, the same way `void pack` does, so the reviewed digest matches the developer's local
`void pack` output. `void build --check` in the template's CI keeps `app/` current.
