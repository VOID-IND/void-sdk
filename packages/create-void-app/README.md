# create-void-app

Create an app for [VOID](https://void-eua6-ten.vercel.app).

```sh
npm create void-app@latest my-app
cd my-app
npm install
npm run dev
```

`npm run dev` opens a local preview at http://localhost:3000 with hot reload.

## Options

| Option | Meaning |
| --- | --- |
| `-t, --template <id>` | `react` (default) or `vanilla` TypeScript |
| `-n, --namespace <slug>` | Your publisher namespace. The app id becomes `<namespace>.<app-name>` |
| `-y, --yes` | Accept defaults without prompting |

## What you get

- `void.manifest.json` with a sample collection and an `elements` mapping, so records appear in VOID Lattice
- `schemas/task.json`, `void.seed.json` sample data, and unit tests that use `@void-platform/testing`
- A GitHub Actions workflow that runs `void validate`, `void build --check` and the tests
- `AGENTS.md` with instructions for coding agents

Next steps: [VOID SDK guide](https://github.com/VOID-IND/void-sdk#readme).
