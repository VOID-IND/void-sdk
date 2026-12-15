# Instructions for coding agents

This is a VOID app. Read `void.manifest.json` first.

- Run `npx void validate` and `npm test` after changes. Run `npx void build` before finishing so `app/` matches `src/`.
- The app runs in an isolated frame with no network. Do not use fetch, WebSocket or remote scripts. Persist data with `app.storage.collection(name)` only.
- Every collection needs an entry in `storage.collections` and a schema in `schemas/`. Records must satisfy the schema and stay under 16 KiB.
- The minified bundle must stay under 5 MiB (CSS under 1 MiB, the compressed package under 4 MiB). Prefer small dependencies; images and fonts are inlined into the bundle.
- Style with the `--void-*` CSS variables so the app follows the VOID theme. No gradients, glows or decorative color.
- Request only the scopes the app needs. A new scope forces every workspace to approve again.
- Keep `elements` in the manifest in sync with collections so records appear in Lattice.
