# Publishing the VOID SDK to npm

These packages are published together under one version:

- `@void-platform/manifest`
- `@void-platform/sdk`
- `@void-platform/testing`
- `@void-platform/cli`
- `create-void-app`

## One-time setup

1. **npm:** in the `void-platform` org on npmjs.com, add the maintainers who may publish. Turn on 2FA for every
   maintainer.
2. **Token:** create a granular access token on npmjs.com (Access Tokens → Generate New Token → Granular) with these
   settings:
   - Packages and scopes: **Read and write**, limited to `@void-platform/*` and `create-void-app`.
   - Organizations: **No access**.
   - Expiration: 90 days or less.

   `create-void-app` is unscoped, so publish it once by hand (see "First release") before a token can be limited to it.
3. **GitHub:** in `VOID-IND/void-sdk` → Settings → Secrets and variables → Actions, add the token as `NPM_TOKEN`.
4. **GitHub Actions:** under Settings → Actions → General → Workflow permissions, allow GitHub Actions to create pull
   requests. The release workflow opens a "Version packages" PR.

## First release (done: 0.1.0 on 15 December 2026)

Kept for reference when bootstrapping a new package or a fresh npm org.

From a clean checkout of `main`:

```sh
pnpm install --frozen-lockfile
pnpm check                         # typecheck, build, test
npm login                          # once, as a member of the void-platform org
for p in manifest sdk testing cli create-void-app; do (cd packages/$p && pnpm publish --dry-run --no-git-checks); done
```

Check that each dry run lists only `dist/` (plus `schema/` or `templates/`), `README.md`, `LICENSE` and
`package.json`. Then publish in dependency order:

```sh
for p in manifest sdk testing create-void-app cli; do (cd packages/$p && pnpm publish --access public --no-git-checks); done
```

`pnpm publish` replaces `workspace:^` with the real version range. The order matters because `cli` depends on
`create-void-app`, and `testing` depends on `manifest` and `sdk`.

Verify from an empty folder:

```sh
npm create void-app@latest smoke -- --yes --namespace acme
cd smoke && npm install && npx void validate && npm test && npx void build
```

## Staging versions

A test publish left a `0.0.0-stage` version on each package. `latest` points at 0.1.0. To hide the stage versions:

```sh
for p in create-void-app @void-platform/manifest @void-platform/sdk @void-platform/testing @void-platform/cli; do
  npm deprecate "$p@0.0.0-stage" "Staging build, use latest"
done
```

## CI workflow

`.github/workflows/ci.yml` runs `pnpm check` on Linux, macOS and Windows with Node 20 and 22. Pushing workflow files requires a GitHub token with the `workflow` scope. Without it, add the file through the GitHub web UI.

## Later releases

1. Make changes. Run `pnpm changeset` and pick patch, minor or major. All packages move together.
2. Merge to `main`. The Release workflow opens a **Version packages** PR that bumps versions and changelogs.
3. Merge that PR. The workflow runs `pnpm check` and publishes with npm provenance.

## Compatibility rules

- Keep `fflate` pinned to the exact version VOID Core's build worker uses (`packages/vdk/package.json` in
  void-core). Any change alters package digests, so update both repositories together.
- Limits and validation rules mirror Core (`apps/api/src/services/app_artifact.py` and
  `apps/api/src/schemas/extension_manifest.py`). Change them in Core first.
- A bridge protocol change means bumping `PROTOCOL_VERSION`, shipping host support in Core first, and then releasing
  the SDK. Core's `apps/web/scripts/test-app-bridge.mjs` catches drift.

## 0.3.0 release

Use the five staged tarballs under .void/release in dependency order (manifest, sdk, testing,
create-void-app, cli). AXIOM 0.5.0 locks the SHA-512 integrities of those exact tarballs.
If rebuilding, compare each digest with the AXIOM lock before publication. After publication,
verify npm ci from a clean AXIOM checkout, run npm run check, then submit the reviewed app bundle.
