# VOID SDK

[![npm](https://img.shields.io/npm/v/create-void-app?label=create-void-app)](https://www.npmjs.com/package/create-void-app) [![npm](https://img.shields.io/npm/v/@void-platform/cli?label=%40void-platform%2Fcli)](https://www.npmjs.com/package/@void-platform/cli)

Build apps that run inside [VOID](https://void-eua6-ten.vercel.app). Write them in React, Vue, Svelte or plain
TypeScript, preview them locally with hot reload, test them in your real workspace, and submit them to Market.

```sh
npm create void-app@latest my-app
cd my-app
npm install
npm run dev
```

`npm run dev` opens http://localhost:3000. The preview hosts your app in the same sandboxed frame VOID uses. It
stores records in your browser and validates them against your schemas the way VOID does.

## Packages

| Package | Purpose |
| --- | --- |
| [`create-void-app`](packages/create-void-app) | Project scaffolder with React and vanilla TypeScript templates |
| [`@void-platform/cli`](packages/cli) | The `void` command: `init`, `dev`, `build`, `validate`, `pack`, `login`, `submit`, `doctor` |
| [`@void-platform/sdk`](packages/sdk) | Runtime client: `connect()`, storage, UI and events, plus React hooks in `/react` |
| [`@void-platform/manifest`](packages/manifest) | Manifest types, JSON Schema, validator and collection schema rules |
| [`@void-platform/testing`](packages/testing) | In-memory VOID host for unit tests |

## How an app works

An app is a bundle of browser code plus a `void.manifest.json`. VOID loads the bundle into an isolated frame with
no network access and no access to VOID's cookies or tokens. The app talks to VOID only through the SDK:

```ts
import { connect } from "@void-platform/sdk";

const app = await connect();
const notes = app.storage.collection<{ title: string; body: string }>("notes");
await notes.create({ title: "Hello", body: "" });
for await (const note of notes.all()) console.log(note.data.title);
```

With React:

```tsx
import { VoidProvider, useCollection } from "@void-platform/sdk/react";

function Notes() {
  const { items, create } = useCollection<{ title: string }>("notes");
  return <button onClick={() => create({ title: "New" })}>{items.length} notes</button>;
}

<VoidProvider><Notes /></VoidProvider>;
```

Every collection is declared in the manifest with a JSON Schema in `schemas/`. VOID stores records per
installation, checks permissions on every call, and validates each record against its schema.

## Lattice and elements (recommended)

Add an `elements` entry for each collection users care about. VOID then understands your records: they appear in
Lattice, can be linked to projects and researches, and show up in search and Intelligence when the workspace allows
it.

```json
"elements": [
  { "version": 1, "moduleId": "main", "collection": "notes", "type": "note", "primitive": "document", "titleField": "title" }
]
```

Primitives are `entity`, `document`, `visual` and `dataset`. Elements require the `lattice:read` scope.
`void validate` warns when a collection has no mapping.

## Commands

```sh
void dev                  # local preview with hot reload, data inspector and request log
void dev --live           # also run the app inside your VOID workspace, visible only to you
void build                # bundle src/ into app/ (commit app/)
void build --check        # CI: fail if app/ is stale
void validate             # manifest, schemas, files and limits
void pack                 # create the .voidapp and print its SHA-256
void login                # sign in (`--password-stdin` for CI, or set VOID_ACCESS_TOKEN)
void submit               # submit the pushed commit for review
void doctor               # diagnose your setup
```

## From idea to Market

1. `npm create void-app` and `npm run dev`. Iterate locally.
2. `void login`, then `void dev --live`. Approve the permissions once in VOID, and every save updates the app there.
3. Push to GitHub. Link the repository under **Developer → GitHub repositories** in VOID.
4. `void submit`. VOID builds the exact commit, and VOID Control reviews the exact digest.
5. Once approved, the app appears in every workspace's Market. Each workspace approves its permissions separately.

## Limits

| Limit | Value |
| --- | --- |
| JavaScript bundle | 5 MiB minified |
| CSS | 1 MiB |
| Package (compressed `.voidapp`) | 4 MiB |
| Record | 16 KiB |
| Collections, modules, tools | 16 each |
| Element mappings | 8 |
| Network | none (`connect-src 'none'`) |

## Develop this repository

```sh
pnpm install
pnpm check      # typecheck, build and test every package
```

Releases use [Changesets](https://github.com/changesets/changesets): run `pnpm changeset`, merge, then the release
workflow publishes to npm with provenance.

The host contract that VOID Core implements is in [docs/HOST_SPEC.md](docs/HOST_SPEC.md). Release steps for
maintainers are in [docs/PUBLISHING.md](docs/PUBLISHING.md).

## License

MIT

[Authoring isolated MCP tools with VDK 0.3.0](docs/PLANNERS.md)
