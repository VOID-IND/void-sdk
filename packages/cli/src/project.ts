import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  checkCollectionSchema,
  packagePaths,
  validateManifestText,
  type AppManifest,
  type Issue,
} from "@void-platform/manifest";
import { CliError } from "./log.js";

export const MANIFEST_FILE = "void.manifest.json";
const ENTRY_CANDIDATES = ["src/main.tsx", "src/main.ts", "src/main.jsx", "src/main.js"];

export interface Project {
  root: string;
  manifestText: string;
  manifest: AppManifest;
  warnings: Issue[];
}

/** Walks up from `cwd` to the nearest directory holding a manifest. */
export function findRoot(cwd: string): string {
  let dir = resolve(cwd);
  for (;;) {
    if (existsSync(join(dir, MANIFEST_FILE))) return dir;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new CliError(`No ${MANIFEST_FILE} found in ${resolve(cwd)} or any parent folder.`, "Run `void init` to create an app.");
    }
    dir = parent;
  }
}

export function formatIssues(issues: Issue[]): string {
  return issues.map((i) => `  ${i.path || "/"}  ${i.message}`).join("\n");
}

export async function loadProject(cwd: string, options: { platformApiVersion?: string } = {}): Promise<Project> {
  const root = findRoot(cwd);
  const manifestText = await readFile(join(root, MANIFEST_FILE), "utf8");
  const result = validateManifestText(manifestText, options);
  if (!result.ok || !result.manifest) {
    throw new CliError(`${MANIFEST_FILE} is not valid:\n${formatIssues(result.errors)}`, "Fix the fields above, then run `void validate`.");
  }
  return { root, manifestText, manifest: result.manifest, warnings: result.warnings };
}

export function findEntry(root: string): string | null {
  for (const candidate of ENTRY_CANDIDATES) if (existsSync(join(root, candidate))) return candidate;
  return null;
}

export interface SchemaInfo {
  collection: string;
  path: string;
  schema?: unknown;
  issues: Issue[];
}

export async function loadSchemas(project: Project): Promise<SchemaInfo[]> {
  const out: SchemaInfo[] = [];
  for (const { name, schemaPath } of project.manifest.storage.collections) {
    const file = join(project.root, schemaPath);
    try {
      const schema = JSON.parse(await readFile(file, "utf8")) as unknown;
      out.push({ collection: name, path: schemaPath, schema, issues: checkCollectionSchema(schema, `${schemaPath}`) });
    } catch (error) {
      const message = (error as NodeJS.ErrnoException).code === "ENOENT" ? "File not found." : `Not valid JSON: ${(error as Error).message}`;
      out.push({ collection: name, path: schemaPath, issues: [{ path: schemaPath, message, severity: "error" }] });
    }
  }
  return out;
}

export interface Check {
  errors: Issue[];
  warnings: Issue[];
}

/** Full project check: manifest, schemas, files on disk and the recommended Lattice mapping. */
export async function checkProject(project: Project, options: { requireBuilt: boolean }): Promise<Check> {
  const errors: Issue[] = [];
  const warnings: Issue[] = [...project.warnings];
  for (const info of await loadSchemas(project)) errors.push(...info.issues);

  const sandbox = project.manifest.runtime.type === "sandbox";
  for (const path of packagePaths(project.manifest)) {
    const isBuildOutput = path.startsWith("app/");
    if (isBuildOutput && !options.requireBuilt) continue;
    if (!existsSync(join(project.root, path))) {
      errors.push({
        path,
        message: isBuildOutput ? "Build output is missing. Run `void build`." : "Declared file does not exist.",
        severity: "error",
      });
    }
  }
  if (sandbox && !findEntry(project.root)) {
    errors.push({ path: "src/main.*", message: "No source entry. Create src/main.tsx, src/main.ts, src/main.jsx or src/main.js.", severity: "error" });
  }
  if (!existsSync(join(project.root, ".git"))) {
    warnings.push({ path: "", message: "Not a git repository. Marketplace review pins an exact commit from GitHub.", severity: "warning" });
  }
  return { errors, warnings };
}

export async function listFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { recursive: true })).map(String).sort();
  } catch {
    return [];
  }
}
