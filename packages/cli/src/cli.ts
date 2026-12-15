#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { cac } from "cac";
import { TEMPLATES, checkSlug, scaffold, toSlug, type TemplateId } from "create-void-app";
import pkg from "../package.json" with { type: "json" };
import { buildBundle, bundleIsCurrent, writeBundle } from "./build.js";
import { DEFAULT_API_URL, DEFAULT_WEB_URL, CoreClient, clearCredentials, loadCredentials, passwordLogin, requireCredentials, saveCredentials } from "./core.js";
import { startDevServer } from "./dev.js";
import { doctor } from "./doctor.js";
import { LiveSession, pickWorkspace } from "./live.js";
import { CliError, c, log } from "./log.js";
import { packProject } from "./pack.js";
import { ask, askHidden, canPrompt } from "./prompt.js";
import { checkProject, formatIssues, loadProject } from "./project.js";
import { submit } from "./submit.js";

const cli = cac("void");

function kib(bytes: number) {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

cli
  .command("init [directory]", "Create a new VOID app")
  .option("-t, --template <id>", `Template: ${TEMPLATES.map((t) => t.id).join(", ")}`)
  .option("-n, --namespace <slug>", "Publisher namespace")
  .option("-y, --yes", "Accept defaults without prompting")
  .action(async (directory: string | undefined, flags: { template?: string; namespace?: string; yes?: boolean }) => {
    const interactive = canPrompt() && !flags.yes;
    const dir = directory ?? (interactive ? await ask("Project folder", "my-void-app") : "my-void-app");
    const defaultName = toSlug(basename(resolve(dir))) || "my-app";
    const name = interactive ? toSlug(await ask("App name", defaultName)) || defaultName : defaultName;
    const namespace = flags.namespace ?? (interactive ? await ask("Publisher namespace", toSlug(process.env.USER ?? "") || "acme") : toSlug(process.env.USER ?? "") || "acme");
    const template = (flags.template ?? "react") as TemplateId;
    for (const [value, label] of [[name, "App name"], [namespace, "Namespace"]] as const) {
      const problem = checkSlug(value, label);
      if (problem) throw new CliError(problem);
    }
    let result;
    try {
      result = await scaffold({ directory: dir, template, namespace, name });
    } catch (error) {
      throw new CliError((error as Error).message);
    }
    const cd = relative(process.cwd(), result.directory) || ".";
    log.ok(`Created ${c.bold(result.appId)} in ${cd}`);
    log.info(`\n  cd ${cd}\n  npm install\n  npm run dev\n`);
  });

cli
  .command("dev", "Preview your app locally with hot reload, optionally inside your VOID workspace")
  .option("-p, --port <port>", "Port for the local preview", { default: 3000 })
  .option("--strict-port", "Fail if the port is taken instead of trying the next one")
  .option("--host <host>", "Interface to bind", { default: "127.0.0.1" })
  .option("--live", "Also install the app into your VOID workspace and update it on every save")
  .option("--workspace <idOrName>", "Workspace for --live")
  .option("--open", "Open the preview in your browser")
  .action(async (flags: { port: number; strictPort?: boolean; host: string; live?: boolean; workspace?: string; open?: boolean }) => {
    const cwd = process.cwd();
    // Fail on bad credentials before starting watchers.
    const client = flags.live ? new CoreClient(await requireCredentials()) : null;
    const server = await startDevServer({ cwd, port: Number(flags.port), strictPort: Boolean(flags.strictPort), host: flags.host });
    log.ok(`Local preview  ${c.bold(server.url)}`);

    let live: LiveSession | null = null;
    if (client) {
      const workspace = await pickWorkspace(client, flags.workspace);
      live = new LiveSession(client, workspace);
      log.step(`Live in workspace ${c.bold(workspace.name)}`);
    }

    let started = false;
    server.onChange(async ({ result, project }) => {
      if (result.errors.length > 0) {
        log.error(`Build failed\n${result.errors.map((e) => `  ${e}`).join("\n")}`);
        return;
      }
      for (const warning of result.warnings) log.warn(warning.message);
      log.ok(`Built ${result.bundle ? kib(result.bundle.js.byteLength) : ""}`);
      if (!live || !project) return;
      try {
        // Live uploads use the production build: it is the same bytes a reviewer would approve.
        const production = await buildBundle(project, "production");
        if (!production.bundle) return log.error(`Live build failed\n${production.errors.join("\n")}`);
        if (!started) {
          await live.start(project, production.bundle);
          started = true;
          log.ok(`Live  ${c.bold(live.url ?? "")}`);
          log.info(c.dim("  Open it, approve the permissions once, and saves will appear there."));
        } else {
          const revision = await live.push(project, production.bundle);
          log.ok(`Pushed live revision ${revision}`);
        }
      } catch (error) {
        log.error((error as Error).message);
        if (!started) await shutdown(1);
      }
    });

    if (flags.open) {
      const { spawn } = await import("node:child_process");
      const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
      spawn(opener, [server.url], { stdio: "ignore", detached: true, shell: process.platform === "win32" }).unref();
    }

    async function shutdown(code = 0) {
      await live?.stop();
      await server.close();
      process.exit(code);
    }
    process.on("SIGINT", () => void shutdown());
    process.on("SIGTERM", () => void shutdown());
    log.info(c.dim("Press Ctrl+C to stop."));
  });

cli
  .command("build", "Bundle your app into app/ (commit the result)")
  .option("--check", "Verify app/ is up to date without writing. Use in CI")
  .action(async (flags: { check?: boolean }) => {
    const project = await loadProject(process.cwd());
    const result = await buildBundle(project, "production");
    for (const warning of result.warnings) log.warn(warning.message);
    if (!result.bundle) throw new CliError(`Build failed\n${result.errors.map((e) => `  ${e}`).join("\n")}`);
    if (flags.check) {
      if (!(await bundleIsCurrent(project, result.bundle))) {
        throw new CliError("app/ is out of date.", "Run `void build` and commit the result.");
      }
      return log.ok("app/ is up to date.");
    }
    const files = await writeBundle(project, result.bundle);
    log.ok(`Built ${files.map((f) => relative(project.root, f)).join(", ")} (${kib(result.bundle.js.byteLength)} of JavaScript)`);
  });

cli
  .command("validate", "Check the manifest, schemas and package files")
  .option("--platform-api <version>", "Also check compatibility with this platform API version")
  .option("--strict", "Treat warnings as errors")
  .option("--json", "Print machine-readable output")
  .action(async (flags: { platformApi?: string; strict?: boolean; json?: boolean }) => {
    const project = await loadProject(process.cwd(), { platformApiVersion: flags.platformApi });
    const check = await checkProject(project, { requireBuilt: true });
    const failed = check.errors.length > 0 || (flags.strict && check.warnings.length > 0);
    if (flags.json) {
      console.log(JSON.stringify({ ok: !failed, id: project.manifest.id, version: project.manifest.version, ...check }, null, 2));
    } else {
      if (check.warnings.length) log.warn(`Warnings\n${formatIssues(check.warnings)}`);
      if (check.errors.length) log.error(`Errors\n${formatIssues(check.errors)}`);
      if (!failed) log.ok(`${project.manifest.id}@${project.manifest.version} is valid.`);
    }
    if (failed) process.exitCode = 1;
  });

cli
  .command("pack", "Create the .voidapp archive reviewers will approve")
  .option("-o, --out <file>", "Output file")
  .action(async (flags: { out?: string }) => {
    const project = await loadProject(process.cwd());
    const check = await checkProject(project, { requireBuilt: true });
    if (check.errors.length) throw new CliError(`Cannot pack:\n${formatIssues(check.errors)}`);
    if (project.manifest.runtime.type === "sandbox") {
      const fresh = await buildBundle(project, "production");
      if (fresh.bundle && !(await bundleIsCurrent(project, fresh.bundle))) {
        throw new CliError("app/ is out of date.", "Run `void build` first so the package matches your source.");
      }
    }
    const packed = await packProject(project);
    const target = resolve(flags.out ?? packed.fileName);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, packed.artifact);
    log.ok(`Packed ${relative(process.cwd(), target) || target} (${kib(packed.artifact.byteLength)})`);
    log.info(`  sha256 ${packed.sha256}`);
    for (const member of packed.members) log.info(c.dim(`  ${member.path}  ${kib(member.bytes)}`));
  });

cli
  .command("login", "Sign in to VOID")
  .option("--api <url>", "VOID API URL", { default: DEFAULT_API_URL })
  .option("--web <url>", "VOID web URL", { default: DEFAULT_WEB_URL })
  .option("--email <email>", "Account email")
  .option("--password-stdin", "Read the password from standard input (for scripts and CI)")
  .action(async (flags: { api: string; web: string; email?: string; passwordStdin?: boolean }) => {
    const email = flags.email ?? (await ask("Email"));
    let password: string;
    if (flags.passwordStdin) {
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
      password = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
    } else {
      password = await askHidden("Password");
    }
    const credentials = await passwordLogin(flags.api, flags.web, email, password);
    await saveCredentials(credentials);
    log.ok(`Signed in as ${email}`);
  });

cli.command("logout", "Forget saved credentials").action(async () => {
  log.ok((await clearCredentials()) ? "Signed out." : "You were not signed in.");
});

cli.command("whoami", "Show the signed-in account").action(async () => {
  const credentials = await loadCredentials();
  if (!credentials) throw new CliError("You are not signed in.", "Run `void login`.");
  const me = await new CoreClient(credentials).json<{ email: string }>("/auth/me", "GET");
  log.info(`${me.email}  ${c.dim(credentials.apiUrl)}`);
});

cli
  .command("submit", "Submit the pushed commit for marketplace review")
  .option("--workspace <idOrName>", "Workspace that receives the submission")
  .option("--commit <sha>", "Full commit SHA. Defaults to HEAD")
  .option("--upload", "Upload the packed archive instead of letting VOID build the commit")
  .action(async (flags: { workspace?: string; commit?: string; upload?: boolean }) => {
    const project = await loadProject(process.cwd());
    const check = await checkProject(project, { requireBuilt: true });
    if (check.errors.length) throw new CliError(`Fix these first:\n${formatIssues(check.errors)}`);
    const { summary } = await submit(new CoreClient(await requireCredentials()), project, flags);
    log.ok(summary);
  });

cli.command("doctor", "Diagnose your setup").action(async () => {
  const lines = await doctor(process.cwd());
  for (const line of lines) {
    const mark = line.status === "ok" ? c.green("✓") : line.status === "warn" ? c.yellow("!") : c.red("✗");
    console.log(`${mark} ${line.label}${line.detail ? c.dim(`  ${line.detail}`) : ""}`);
  }
  if (lines.some((l) => l.status === "fail")) process.exitCode = 1;
});

cli.help();
cli.version(pkg.version);

async function main() {
  cli.parse(process.argv, { run: false });
  if (!cli.matchedCommand && !cli.options.help && !cli.options.version) {
    cli.outputHelp();
    return;
  }
  await cli.runMatchedCommand();
}

main().catch((error: unknown) => {
  if (error instanceof CliError) {
    log.error(error.message);
    if (error.hint) console.error(c.dim(`  ${error.hint}`));
  } else {
    log.error((error as Error).message ?? String(error));
    if (process.env.VOID_DEBUG) console.error(error);
  }
  process.exit(1);
});
