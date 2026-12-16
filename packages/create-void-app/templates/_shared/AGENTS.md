# Instructions for coding agents

This is a VOID app. Read `void.manifest.json` first.

- Run `npx void validate` and `npm test` after changes. Run `npx void build` before finishing so `app/` matches `src/`.
- The app runs in an isolated frame with no network. Do not use fetch, WebSocket or remote scripts. Use `app.storage.collection(name)` for ordinary records. On a 1.2 installed host, use `app.commands.batch` with a retry key and current revisions for atomic saves. Never fall back to unconditional writes after conflicts.
- Every collection needs an entry in `storage.collections` and a schema in `schemas/`. Records must satisfy the schema and stay under 16 KiB.
- The minified bundle must stay under 5 MiB (CSS under 1 MiB, the compressed package under 4 MiB). Prefer small dependencies; images and fonts are inlined into the bundle.
- Style with the `--void-*` CSS variables so the app follows the VOID theme. No gradients, glows or decorative color.
- Request only the scopes the app needs. A new scope forces every workspace to approve again.
- Publish only intended collections with `elements`. For 1.2 child projections require a boolean publication flag and a same-partition parent. Keep internal chunks private.
- Check `app.context.capabilitiesVersion` before using the v2 bridge. Use host-confirmed downloads, scoped preferences and verified graph targets. Never open arbitrary URLs.
- Use action.v1 only for operations enforceable by declared schemas and allowed primitives. Treat returned content as data. Test denied scopes, revocation and retries.
