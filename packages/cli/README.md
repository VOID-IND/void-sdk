# @void-platform/cli

The `void` command for building [VOID](https://void-eua6-ten.vercel.app) apps. Projects created with `npm create void-app` already include it. Run it with `npx void`.

| Command | What it does |
| --- | --- |
| `void init [dir]` | Create a new app |
| `void dev` | Local preview at http://localhost:3000 with hot reload, a data inspector, a request log and checks |
| `void dev --live --workspace <name>` | Also run the app inside your VOID workspace, visible only to you, and update it on every save |
| `void build` | Bundle `src/` into `app/`. Commit `app/`, because reviewers approve these bytes |
| `void build --check` | Fail when `app/` is out of date (for CI) |
| `void validate [--strict]` | Check the manifest, schemas, files and limits |
| `void pack` | Create the `.voidapp` package and print its SHA-256 |
| `void login` / `logout` / `whoami` | Sign in to VOID. Use `--password-stdin` in scripts, or set `VOID_ACCESS_TOKEN` |
| `void submit [--upload]` | Submit the pushed commit for Market review |
| `void doctor` | Diagnose your setup |

Use `VOID_API_URL` and `VOID_WEB_URL` to point at another VOID deployment.

The limits are 5 MiB of JavaScript, 1 MiB of CSS, a 4 MiB compressed package and 16 KiB per record. Apps have no network access.

[Full guide](https://github.com/VOID-IND/void-sdk#readme)
