import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadCredentials, DEFAULT_API_URL } from "./core.js";
import { findEntry, findRoot, loadProject, checkProject } from "./project.js";

export interface DoctorLine {
  status: "ok" | "warn" | "fail";
  label: string;
  detail?: string;
}

/** Collects setup problems in one pass so a new developer can fix them all at once. */
export async function doctor(cwd: string, fetcher: typeof fetch = fetch): Promise<DoctorLine[]> {
  const lines: DoctorLine[] = [];
  const major = Number(process.versions.node.split(".")[0]);
  lines.push(major >= 20 ? { status: "ok", label: `Node ${process.versions.node}` } : { status: "fail", label: `Node ${process.versions.node}`, detail: "Node 20 or newer is required." });

  let root: string | null = null;
  try {
    root = findRoot(cwd);
    lines.push({ status: "ok", label: "Found void.manifest.json", detail: root });
  } catch {
    lines.push({ status: "fail", label: "No void.manifest.json here", detail: "Run `void init`, or cd into your app." });
  }

  if (root) {
    try {
      const project = await loadProject(root);
      lines.push({ status: "ok", label: `Manifest valid: ${project.manifest.id}@${project.manifest.version}` });
      const check = await checkProject(project, { requireBuilt: false });
      for (const issue of check.errors) lines.push({ status: "fail", label: issue.message, detail: issue.path });
      for (const issue of check.warnings) lines.push({ status: "warn", label: issue.message, detail: issue.path });
      if (project.manifest.runtime.type === "sandbox") {
        lines.push(findEntry(root) ? { status: "ok", label: "Source entry found" } : { status: "fail", label: "No src/main.* entry" });
        lines.push(existsSync(join(root, "node_modules", "@void-platform", "sdk"))
          ? { status: "ok", label: "@void-platform/sdk installed" }
          : { status: "warn", label: "@void-platform/sdk is not installed", detail: "Run npm install." });
      }
    } catch (error) {
      lines.push({ status: "fail", label: "Manifest is invalid", detail: (error as Error).message });
    }
  }

  const credentials = await loadCredentials();
  lines.push(credentials
    ? { status: "ok", label: `Signed in${credentials.email ? ` as ${credentials.email}` : ""}`, detail: credentials.apiUrl }
    : { status: "warn", label: "Not signed in", detail: "Run `void login` to use --live and submit." });

  const apiUrl = credentials?.apiUrl ?? DEFAULT_API_URL;
  try {
    const health = new URL("/health", apiUrl);
    const response = await fetcher(health, { signal: AbortSignal.timeout(5000) });
    lines.push(response.ok ? { status: "ok", label: "VOID API reachable", detail: health.origin } : { status: "warn", label: `VOID API answered ${response.status}`, detail: health.origin });
  } catch {
    lines.push({ status: "warn", label: "Cannot reach the VOID API", detail: "`void dev` still works offline." });
  }
  return lines;
}
