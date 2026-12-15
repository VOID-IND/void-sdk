# Instructions for coding agents

This is a VOID app. Read `void.manifest.json` first.

- Run `npx void validate` and `npm test` after changes. Run `npx void build` before finishing so `app/` matches `src/`.
- The app runs in an isolated frame with no network. Do not use fetch, WebSocket or remote scripts. Persist data with `app.storage.collection(name)` only.
- Every collection needs an entry in `storage.collections` and a schema in `schemas/`. Records must satisfy the schema and stay under 16 KiB.
- The final bundle must stay under 256 KiB. Avoid large dependencies.
- Style with the `--void-*` CSS variables so the app follows the VOID theme. No gradients, glows or decorative color.
- Request only the scopes the app needs. A new scope forces every workspace to approve again.
- Keep `elements` in the manifest in sync with collections so records appear in Lattice.
