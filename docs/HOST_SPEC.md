# VOID host contract for code apps (platform API 1.1)

This document is the contract between `@void-platform/sdk` and every VOID host. It has two reference implementations:

- the local `void dev` harness: `packages/cli/src/dev.ts`, `packages/cli/src/harness/main.ts` and `packages/sdk/src/host.ts`
- VOID Core: `apps/api/src/api/v1/app_runtime.py`, `apps/api/src/api/v1/dev_sessions.py`,
  `apps/web/src/components/extensions/app-frame.tsx` and `app-bridge.ts`

Status: **implemented in VOID Core behind `APP_RUNTIME_ENABLED` and `DEV_SESSIONS_ENABLED`** (Core ADR 0030).

## 1. Manifest

A code app uses manifest v1 with a second runtime type:

```json
"platformApi": { "minimum": "1.1.0", "maximumExclusive": "2.0.0" },
"runtime": { "type": "sandbox", "entry": "app/main.js", "styles": "app/main.css" }
```

- `entry` is required and matches `^app/(segment/)*segment\.js$`. `styles` is optional and matches the same pattern with `.css`.
- Modules of a code app have no `entry`. Every module renders the same bundle, and the app reads `context.module` to
  choose a view. Declarative modules still require `entry`.
- `platformApi.minimum` must be at least `1.1.0`, so hosts older than 1.1.0 reject code apps through the normal
  compatibility check.
- All other rules are unchanged, and `@void-platform/manifest` enforces the same ones as Core:
  - Scopes and declarations must match in both directions.
  - Each module may have one element mapping, and each storage partition may have one.
  - Reserved namespaces are refused.
  - The manifest is at most 64 KiB, with no duplicate keys and no unknown fields.

## 2. Package (`.voidapp`)

| Limit | Value |
| --- | --- |
| `app/*.js` | 5 MiB uncompressed |
| `app/*.css` | 1 MiB uncompressed |
| JSON members (schemas) | 256 KiB each |
| Compressed package | 4 MiB, which keeps transfers under the 4.5 MB serverless body limit |
| Expanded package | 8 MiB |

- The members are exactly `manifest.json`, the declared schemas, and the runtime entry and styles. Nothing else may
  be included.
- The ZIP is deterministic. It has `manifest.json` first, then the other members sorted, a fixed 1980-01-01
  timestamp, and deflate level 9 from `fflate@0.8.3`.
- `void pack` and Core's GitHub build worker produce byte-identical archives, so the SHA-256 printed locally is the
  one a reviewer approves. Core's test `test_server_build_matches_void_pack_byte_for_byte` checks this.
- Declarative packages stay stored without compression, which keeps their existing digests unchanged.
- JS and CSS members must be non-empty UTF-8 text without NUL characters.

## 3. Frame

Core and `void dev` mount each module in its own frame:

```html
<iframe sandbox="allow-scripts allow-forms" srcdoc="…"></iframe>
```

- Never add `allow-same-origin`. The frame must have an opaque origin (`self.origin === "null"`).
- `allow-forms` is required, because Chrome never fires `submit` events without it. The CSP's `form-action 'none'`
  keeps forms local.
- The CSP is delivered as a `<meta>` tag in `srcdoc`, or as a header by `void dev`:
  ```
  default-src 'none'; script-src 'nonce-…'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;
  connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'
  ```
- The document contains, in order:
  - `THEME_CSS`;
  - the app stylesheet;
  - `<div id="root"></div>`;
  - the bundle, as one nonced `<script type="module">`.

  `</script` and `<!--` are escaped.
- Before running anything, Core downloads the exact package and checks its SHA-256 against the reviewed digest. It
  then unzips the package in the browser and reads `runtime.entry` from the verified manifest inside it.

## 4. Bridge protocol v1

The types are in `packages/sdk/src/protocol.ts`.

1. The app posts `{type:"void-ready", protocol:1}` to its parent.
2. The host checks that `event.source` is that frame. It then posts `{type:"void-init", protocol:1, context}` with
   one transferred `MessagePort`. All later traffic uses that port.
3. The app sends requests of the form `{type:"request", id, method, params}`. The host answers with
   `{type:"response", id, ok, value | error:{code, message}}`.
4. The host pushes `{type:"event", name, payload}` for `theme`, `context`, `records-changed` and `visibility`.

The methods are:

- `storage.list`, `storage.get`, `storage.create`, `storage.replace` and `storage.remove`, each with a `collection`;
- `ui.setTitle`;
- `ui.toast`.

The context fields are `app`, `module`, `workspaceId`, `projectId`, `canWrite`, `theme`, `locale`, `dev` and `limits`
(`maxRecordBytes` 16384, `maxListLimit` 50, `maxConcurrent` 4).

Core keeps a vendored copy of the host side in `apps/web/src/components/extensions/app-bridge.ts`.
`apps/web/scripts/test-app-bridge.mjs` fails when that copy drifts from this repository.

## 5. Storage and Lattice

- Code apps store records in the installation's extension storage. They use the same partitions as Core-hosted
  boards: `workspace` for `workspace.page` modules and `project:<uuid>` for `project.tab` modules.
- Lattice, Intelligence retrieval, tools and quotas therefore treat code apps exactly like declarative apps. An
  `elements` entry is all it takes for records to appear in Lattice.
- Every call is pinned to the installation revision. The API rechecks the following on every call:
  - CapBAC on the surface. Workspace pages need workspace settings, and project tabs need project read, or project
    update for writes.
  - The installation is active.
  - The consented scopes cover the call.
  - The artifact is unrevoked.
  - The collection is declared.
  - The record satisfies the collection schema.
- The frame probes `HEAD …/app` every 5 seconds and unmounts on 404 or 409, which happens after revocation, disable
  or an update.

Routes, under `/api/v1/extension-host/workspaces/{ws}/modules/{installation}/{module}/app`, all take `?revision=` and
an optional `&project_id=`:

| Method | Path | Purpose |
| --- | --- | --- |
| HEAD | `` | Liveness probe |
| GET | `/package` | Exact package bytes, with `ETag` and `X-Artifact-SHA256` |
| GET, POST | `/collections/{c}/records` | List (`after`, `limit` ≤ 50) and create |
| GET, PUT, DELETE | `/collections/{c}/records/{id}` | Read, replace and delete |

## 6. Dev sessions (`void dev --live`)

A dev session runs an unreviewed build in one workspace, for its creator only. It never becomes an installation. It
is absent from Market, My Apps, Lattice, Intelligence, tools and other members' views, and its records live in a
separate table.

| Method | Path | Body | Result |
| --- | --- | --- | --- |
| POST | `/api/v1/dev-sessions` | `{workspace_id, manifest}` | `{id, revision, path}`. Re-running reuses the session |
| PUT | `/api/v1/dev-sessions/{id}/bundle` | `.voidapp`, header `X-Artifact-SHA256` | `{revision, artifact_digest}` |
| GET | `/api/v1/dev-sessions[/{id}]` | none | Session view, including `needs_consent` |
| POST | `/api/v1/dev-sessions/{id}/consent` | `{approved_scopes}` | Must equal the current build's scopes |
| GET | `/api/v1/dev-sessions/{id}/package` | none | Bytes of the current build |
| * | `/api/v1/dev-sessions/{id}/modules/{m}/collections/{c}/records[/{rid}]` | JSON | Dev-only records |
| DELETE | `/api/v1/dev-sessions/{id}` | none | 204 |

Rules:

- **Who:** a verified standard account with developer access (when central marketplace review is on) and workspace
  settings capability.
- **Verification:** the same package verification as a release.
- **Consent:** the developer approves the scopes in VOID. If a later build asks for new scopes, data access pauses
  until they approve again.
- **Limits:** 3 active sessions per developer, 120 uploads per hour, 1000 records, and a 24-hour expiry that each
  upload refreshes.
- **Updates:** the web page polls every 2 seconds and remounts the frame on a new revision.

## 7. Publishing and updates

`void submit` uses the existing Developer Portal. By default, VOID builds the pushed commit; `--upload` uploads the
local `.voidapp` instead. The flow is:

1. VOID Control reviews and publishes the exact digest.
2. Workspaces install it with the normal consent screen.
3. A new release follows the normal update flow. Records carry over. Scope escalation requires fresh approval, and
   the old revision stops working at once.

## Additive capabilities version 2

[API 1.2 migration and usage](PLATFORM_API_1_2.md). The handshake remains protocol 1. Installed hosts advertise capabilitiesVersion 2. Optional methods are storage.command, host.graph, host.preferences, host.confirm and host.download. See the HostMethods types for each payload. Return unavailable for unsupported capabilities and conflict for a stale batch. Never downgrade a conditional mutation to legacy PUT.
