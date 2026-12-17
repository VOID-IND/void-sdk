import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { build as esbuild, context as esbuildContext, type BuildOptions, type Message, type Plugin } from "esbuild";
import type { Issue } from "@void-platform/manifest";
import { CliError } from "./log.js";
import { findEntry, type Project } from "./project.js";

/** Limits enforced by VOID Core for code apps. Keep in sync with apps/api/src/services/app_artifact.py. */
export const MAX_BUNDLE_BYTES = 5 * 1024 * 1024;
export const MAX_STYLE_BYTES = 1024 * 1024;
/** Compressed package ceiling. It keeps uploads under the 4.5 MB serverless request limit. */
export const MAX_PACKAGE_BYTES = 4 * 1024 * 1024;

export interface Bundle {
  js: Uint8Array;
  tools?: Uint8Array;
  css?: Uint8Array;
}

export interface BuildResult {
  bundle?: Bundle;
  errors: string[];
  warnings: Issue[];
}

function esbuildOptions(project: Project, mode: "development" | "production"): BuildOptions {
  const entry = findEntry(project.root);
  if (!entry) throw new CliError("No source entry found.", "Create src/main.tsx, src/main.ts, src/main.jsx or src/main.js.");
  return {
    absWorkingDir: project.root,
    entryPoints: [entry],
    bundle: true,
    write: false,
    outdir: "out",
    entryNames: "main",
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: mode === "production",
    sourcemap: mode === "development" ? "inline" : false,
    legalComments: "none",
    jsx: "automatic",
    logLevel: "silent",
    // Assets must travel inside the single bundle: the app frame has no network access.
    loader: { ".png": "dataurl", ".jpg": "dataurl", ".webp": "dataurl", ".svg": "dataurl", ".woff2": "dataurl", ".woff": "dataurl" },
    define: { "process.env.NODE_ENV": JSON.stringify(mode) },
    plugins: [singletons(project.root)],
  };
}

const SINGLETONS = /^(react|react-dom|preact|vue|svelte)(\/.*)?$/;

/**
 * Frameworks break when two copies are bundled, which happens with linked or nested installs. Resolve them
 * from the app's own folder so every import shares one copy.
 */
function singletons(root: string): Plugin {
  return {
    name: "void-singletons",
    setup(build) {
      build.onResolve({ filter: SINGLETONS }, async (args) => {
        if (args.pluginData === "void-singleton") return undefined;
        const result = await build.resolve(args.path, { kind: args.kind, resolveDir: root, pluginData: "void-singleton" });
        return result.errors.length ? undefined : { path: result.path, external: result.external };
      });
    },
  };
}

function formatMessage(message: Message): string {
  const where = message.location ? `${message.location.file}:${message.location.line}:${message.location.column + 1}` : "";
  return `${where ? `${where}  ` : ""}${message.text}`;
}

const NETWORK_PATTERNS: Array<[RegExp, string]> = [
  [/\bfetch\s*\(/, "fetch()"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\bnew\s+WebSocket\b/, "WebSocket"],
  [/\bnew\s+EventSource\b/, "EventSource"],
  [/\bnavigator\.sendBeacon\b/, "sendBeacon"],
];

/** Apps run with no network access. Warn early when the bundle appears to depend on it. */
export function networkWarnings(js: string): Issue[] {
  const hits = NETWORK_PATTERNS.filter(([pattern]) => pattern.test(js)).map(([, label]) => label);
  if (hits.length === 0) return [];
  return [{
    path: "app/main.js",
    severity: "warning",
    message: `The bundle references ${hits.join(", ")}. VOID app frames have no network access (connect-src 'none'). Use app.storage instead. Libraries may include this code without calling it.`,
  }];
}

function toResult(project: Project, outputs: Array<{ path: string; contents: Uint8Array }>, messages: { errors: Message[]; warnings: Message[] }, enforceLimits = true): BuildResult {
  const errors = messages.errors.map(formatMessage);
  const warnings: Issue[] = messages.warnings.filter((m) => m.id !== "ignored-bare-import").map((m) => ({ path: "", message: formatMessage(m), severity: "warning" as const }));
  if (errors.length > 0) return { errors, warnings };
  const js = outputs.find((o) => o.path.endsWith("main.js"));
  const css = outputs.find((o) => o.path.endsWith("main.css"));
  if (!js) return { errors: ["The build produced no JavaScript."], warnings };
  // Development builds are unminified and carry source maps, so only production output is held to the limit.
  if (enforceLimits && js.contents.byteLength > MAX_BUNDLE_BYTES) {
    errors.push(`main.js is ${(js.contents.byteLength / 1048576).toFixed(2)} MiB. The limit is ${MAX_BUNDLE_BYTES / 1048576} MiB. Trim dependencies.`);
  }
  if (enforceLimits && css && css.contents.byteLength > MAX_STYLE_BYTES) errors.push(`main.css exceeds ${MAX_STYLE_BYTES / 1048576} MiB.`);
  const runtime = project.manifest.runtime;
  const declaresStyles = runtime.type === "sandbox" && Boolean(runtime.styles);
  if (css && !declaresStyles) errors.push('Your code imports CSS, but the manifest has no "runtime.styles". Add "styles": "app/main.css".');
  if (!css && declaresStyles) errors.push('The manifest declares "runtime.styles", but no CSS was imported. Import a stylesheet or remove the field.');
  warnings.push(...networkWarnings(new TextDecoder().decode(js.contents)));
  if (errors.length > 0) return { errors, warnings };
  return { errors: [], warnings, bundle: { js: js.contents, ...(css ? { css: css.contents } : {}) } };
}

/** Bundles the app once. Production mode is what gets packed and reviewed. */
export async function buildBundle(project: Project, mode: "development" | "production" = "production"): Promise<BuildResult> {
  if (project.manifest.runtime.type !== "sandbox") {
    throw new CliError('This app uses the "declarative" runtime, which has nothing to bundle.', 'Set "runtime": {"type": "sandbox", "entry": "app/main.js"} to write code.');
  }
  try {
    const result = await esbuild(esbuildOptions(project, mode));
    const built = toResult(project, result.outputFiles ?? [], result, mode === "production");
    if (built.bundle && project.manifest.tools?.some(t => t.operation?.type === "planner.v1")) {
      const plan = await esbuild({
        absWorkingDir: project.root, stdin: { contents: 'export { plan } from "./src/tools.ts";', resolveDir: project.root }, bundle:true, write:false,
        platform:"neutral", mainFields:["module","main"], target:"es2020", format:"iife", globalName:"VoidPlanner",
        define:{"process.env.NODE_ENV":'"production"'}, minify:true, legalComments:"none", logLevel:"silent",
      });
      const bytes = plan.outputFiles[0]?.contents;
      if (!bytes || plan.outputFiles.length !== 1 || bytes.length > 1048576)
        throw new CliError("Expected one planner bundle up to 1 MiB.");
      built.bundle.tools = bytes;
    }
    return built;
  } catch (error) {
    const failure = error as { errors?: Message[]; warnings?: Message[] };
    if (failure.errors) return toResult(project, [], { errors: failure.errors, warnings: failure.warnings ?? [] }, mode === "production");
    throw error;
  }
}

export interface Watcher {
  dispose(): Promise<void>;
}

/** Rebuilds on every source change. `onResult` runs after each build, including failed ones. */
export async function watchBundle(project: Project, onResult: (result: BuildResult) => void): Promise<Watcher> {
  const options = esbuildOptions(project, "development");
  const isolated = project.manifest.tools?.some(t => t.operation?.type === "planner.v1");
  if (isolated) {
    // Watch both entry graphs. Only the separate production IIFE goes to the live packager.
    options.entryPoints = [...options.entryPoints as string[], "src/tools.ts"];
    options.entryNames = "[name]";
  }
  const ctx = await esbuildContext({
    ...options,
    plugins: [...(options.plugins ?? []), {
      name: "void-notify",
      setup(build) {
        build.onEnd(async (result) => {
          if (isolated && !result.errors.length) onResult(await buildBundle(project, "development"));
          else onResult(toResult(project, result.outputFiles ?? [], result, false));
        });
      },
    }],
  });
  await ctx.watch();
  return { dispose: () => ctx.dispose() };
}

function outputPaths(project: Project) {
  const runtime = project.manifest.runtime;
  if (runtime.type !== "sandbox") throw new CliError("Only sandbox apps have build output.");
  return { js: join(project.root, runtime.entry), css: runtime.styles ? join(project.root, runtime.styles) : undefined };
}

export async function writeBundle(project: Project, bundle: Bundle): Promise<string[]> {
  const paths = outputPaths(project);
  const written: string[] = [];
  await mkdir(dirname(paths.js), { recursive: true });
  await writeFile(paths.js, bundle.js);
  written.push(paths.js);
  if (bundle.tools) {
    const path = join(project.root, "app/tools.js");
    await writeFile(path, bundle.tools);
    written.push(path);
  }
  if (paths.css && bundle.css) {
    await mkdir(dirname(paths.css), { recursive: true });
    await writeFile(paths.css, bundle.css);
    written.push(paths.css);
  } else if (paths.css && existsSync(paths.css)) {
    await rm(paths.css);
  }
  return written;
}

/** True when the committed build output matches a fresh production build. */
export async function bundleIsCurrent(project: Project, bundle: Bundle): Promise<boolean> {
  const paths = outputPaths(project);
  const same = async (file: string, expected: Uint8Array | undefined) => {
    if (!expected) return !existsSync(file);
    try {
      return Buffer.compare(await readFile(file), Buffer.from(expected)) === 0;
    } catch {
      return false;
    }
  };
  return (!bundle.tools || await same(join(project.root,"app/tools.js"), bundle.tools)) && (await same(paths.js, bundle.js)) && (paths.css ? await same(paths.css, bundle.css) : true);
}
