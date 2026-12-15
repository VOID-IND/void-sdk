import { randomBytes } from "node:crypto";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { THEME_CSS } from "@void-platform/sdk/host";
import type { AppManifest, Issue } from "@void-platform/manifest";
import { watchBundle, type Bundle, type BuildResult } from "./build.js";
import { HARNESS_HTML } from "./harness/page.js";
import { CliError } from "./log.js";
import { loadProject, loadSchemas, MANIFEST_FILE, type Project } from "./project.js";

export interface DevOptions {
  cwd: string;
  port: number;
  /** Fail instead of trying the next port when `port` is taken. */
  strictPort: boolean;
  host: string;
}

export interface DevServer {
  url: string;
  project: () => Project | null;
  /** Latest successful bundle, if any. */
  bundle: () => Bundle | null;
  /** Called after every rebuild, successful or not. */
  onChange(listener: (event: { result: BuildResult; project: Project | null }) => void): void;
  close(): Promise<void>;
}

const HARNESS_PATHS = [
  join(dirname(fileURLToPath(import.meta.url)), "harness.js"),
  join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "harness.js"),
];

async function readHarness(): Promise<string> {
  for (const path of HARNESS_PATHS) if (existsSync(path)) return readFile(path, "utf8");
  throw new CliError("The dev harness is missing from this install.", "Reinstall @void-platform/cli.");
}

/** Escapes script content so it cannot close its own tag. */
function inlineScript(source: string): string {
  return source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

export function frameDocument(bundle: Bundle, nonce: string): string {
  const css = bundle.css ? new TextDecoder().decode(bundle.css).replace(/<\/(style)/gi, "<\\/$1") : "";
  const js = inlineScript(new TextDecoder().decode(bundle.js));
  return `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${THEME_CSS}</style><style>${css}</style></head><body><div id="root"></div><script type="module" nonce="${nonce}">${js}</script></body></html>`;
}

/** Mirrors the restrictions of a VOID app frame: no network, no embedding, no forms to other sites. */
export function frameCsp(nonce: string): string {
  return [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}

export async function startDevServer(options: DevOptions): Promise<DevServer> {
  let project: Project | null = null;
  let manifestIssues: Issue[] = [];
  let latest: BuildResult = { errors: [], warnings: [] };
  let bundle: Bundle | null = null;
  let revision = 0;
  const clients = new Set<ServerResponse>();
  const listeners: Array<(event: { result: BuildResult; project: Project | null }) => void> = [];
  const harness = await readHarness();

  const first = await loadProject(options.cwd);
  if (first.manifest.runtime.type !== "sandbox") {
    throw new CliError("`void dev` previews sandbox apps.", 'Set "runtime": {"type": "sandbox", "entry": "app/main.js"} in the manifest.');
  }
  project = first;
  const notify = () => {
    revision += 1;
    for (const client of clients) client.write(`data: ${revision}\n\n`);
    for (const listener of listeners) listener({ result: latest, project });
  };

  let watcher = await watchBundle(first, (result) => {
    latest = result;
    if (result.bundle) bundle = result.bundle;
    notify();
  });

  // Manifest, schema and seed edits reload project metadata. Source edits are handled by esbuild.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchers: FSWatcher[] = [];
  const reload = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const next = await loadProject(options.cwd);
        const changedRuntime = JSON.stringify(next.manifest.runtime) !== JSON.stringify(project?.manifest.runtime);
        project = next;
        manifestIssues = [];
        if (changedRuntime) {
          await watcher.dispose();
          watcher = await watchBundle(next, (result) => {
            latest = result;
            if (result.bundle) bundle = result.bundle;
            notify();
          });
        }
      } catch (error) {
        manifestIssues = [{ path: MANIFEST_FILE, message: (error as Error).message, severity: "error" }];
      }
      notify();
    }, 120);
  };
  for (const target of [join(first.root, MANIFEST_FILE), join(first.root, "schemas"), join(first.root, "void.seed.json")]) {
    if (existsSync(target)) watchers.push(watch(target, { recursive: false }, reload));
  }

  async function state() {
    const schemas: Record<string, unknown> = {};
    const infos = project ? await loadSchemas(project) : [];
    for (const info of infos) if (info.schema) schemas[info.collection] = info.schema;
    let seed: unknown = {};
    try {
      seed = JSON.parse(await readFile(join(first.root, "void.seed.json"), "utf8"));
    } catch { /* The seed file is optional. */ }
    const schemaIssues = infos.flatMap((s) => s.issues);
    return {
      revision,
      manifest: (project?.manifest ?? null) as AppManifest | null,
      schemas,
      seed,
      issues: [...manifestIssues, ...schemaIssues, ...(project?.warnings ?? []), ...latest.warnings],
      buildErrors: latest.errors,
    };
  }

  const allowedHosts = new Set<string>();
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    // Only answer requests addressed to this machine. This blocks DNS rebinding from other sites.
    if (!allowedHosts.has((req.headers.host ?? "").toLowerCase())) {
      res.writeHead(403).end("Forbidden host");
      return;
    }
    const url = new URL(req.url ?? "/", "http://local");
    const send = (status: number, type: string, body: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers });
      res.end(body);
    };
    if (url.pathname === "/") return send(200, "text/html; charset=utf-8", HARNESS_HTML, { "X-Frame-Options": "DENY" });
    if (url.pathname === "/favicon.ico") return send(204, "text/plain", "");
    if (url.pathname === "/__void/harness.js") return send(200, "text/javascript; charset=utf-8", harness);
    if (url.pathname === "/__void/state") return send(200, "application/json", JSON.stringify(await state()));
    if (url.pathname === "/__void/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 1000\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (url.pathname === "/__void/frame") {
      if (!bundle) return send(503, "text/plain", "The app has not built yet.");
      const nonce = randomBytes(16).toString("base64");
      return send(200, "text/html; charset=utf-8", frameDocument(bundle, nonce), { "Content-Security-Policy": frameCsp(nonce) });
    }
    send(404, "text/plain", "Not found");
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end("Internal error");
    });
  });

  await listen(server, options);
  const address = server.address() as AddressInfo;
  allowedHosts.add(`localhost:${address.port}`).add(`127.0.0.1:${address.port}`).add(`[::1]:${address.port}`);

  return {
    url: `http://localhost:${address.port}`,
    project: () => project,
    bundle: () => bundle,
    onChange: (listener) => { listeners.push(listener); },
    async close() {
      clearTimeout(timer);
      for (const w of watchers) w.close();
      for (const client of clients) client.end();
      await watcher.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function listen(server: Server, options: DevOptions): Promise<number> {
  return new Promise((resolve, reject) => {
    let port = options.port;
    const attempt = () => {
      server.once("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && !options.strictPort && port < options.port + 20) {
          port += 1;
          attempt();
        } else if (error.code === "EADDRINUSE") {
          reject(new CliError(`Port ${port} is already in use.`, "Pick another with --port."));
        } else reject(error);
      });
      server.listen(port, options.host, () => resolve(port));
    };
    attempt();
  });
}
