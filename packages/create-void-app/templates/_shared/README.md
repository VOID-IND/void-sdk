# {{title}}

{{description}} A [VOID](https://github.com/VOID-IND) app. App id: `{{id}}`.

## Develop

```sh
npm install
npm run dev
```

`void dev` opens a local preview at http://localhost:3000 with hot reload, a request log and a data inspector. Records are validated against `schemas/*.json` exactly as VOID does.

To try the app inside your real VOID workspace before review, sign in and run:

```sh
npx void login
npx void dev --live
```

## Project layout

| Path | Purpose |
| --- | --- |
| `void.manifest.json` | App identity, permissions, storage collections and Lattice `elements` |
| `src/` | Your code. The entry is `src/main.tsx` or `src/main.ts` |
| `schemas/` | One JSON Schema per storage collection |
| `app/` | Build output. Commit it: reviewers approve exactly these bytes |
| `void.seed.json` | Sample records for `void dev` only |

## Before you submit

```sh
npm run check     # validates the manifest and verifies app/ is up to date
npm test
npx void pack     # creates {{id}}-0.1.0.voidapp and prints its SHA-256
```

Then push to GitHub and submit from **Developer** in VOID. See `npx void submit --help`.

## Lattice

`elements` in the manifest tell VOID what your records are, so they appear in Lattice and can be linked to projects and researches. This is optional but recommended. Map every collection users care about.
