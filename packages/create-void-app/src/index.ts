import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TEMPLATES = [
  { id: "react", label: "React + TypeScript", hint: "Task list with hooks from @void-platform/sdk/react" },
  { id: "vanilla", label: "Vanilla TypeScript", hint: "No framework. Plain DOM and the SDK" },
] as const;
export type TemplateId = (typeof TEMPLATES)[number]["id"];

const SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const RESERVED = new Set(["void", "void-core", "system", "internal"]);
/** Versions of the VOID packages that generated apps depend on. */
export const SDK_RANGE = "^0.1.0";

export function toSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^[0-9-]+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

export function titleCase(slug: string): string {
  return slug.split("-").filter(Boolean).map((w) => w[0]!.toUpperCase() + w.slice(1)).join(" ");
}

export function checkSlug(value: string, label: string): string | null {
  if (!SLUG.test(value) || value.length > 40) {
    return `${label} must use lowercase letters, digits and hyphens, start with a letter, and be at most 40 characters.`;
  }
  return null;
}

export interface ScaffoldOptions {
  /** Target directory. Created if missing, must be empty if it exists. */
  directory: string;
  template: TemplateId;
  /** Publisher namespace, for example your company or GitHub name. */
  namespace: string;
  /** App slug, for example `task-list`. The app id becomes `namespace.task-list`. */
  name: string;
  description?: string;
}

export interface ScaffoldResult {
  directory: string;
  appId: string;
  files: string[];
}

const TEMPLATE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "templates");
// npm drops these names from published tarballs, so templates store them with a prefix.
const RENAMES: Record<string, string> = { _gitignore: ".gitignore", _npmrc: ".npmrc" };

async function walk(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, base)));
    else out.push(full.slice(base.length + 1));
  }
  return out.sort();
}

export async function scaffold(options: ScaffoldOptions): Promise<ScaffoldResult> {
  const nsProblem = checkSlug(options.namespace, "Namespace");
  if (nsProblem) throw new Error(nsProblem);
  if (RESERVED.has(options.namespace)) throw new Error(`The namespace "${options.namespace}" is reserved for the platform.`);
  const nameProblem = checkSlug(options.name, "App name");
  if (nameProblem) throw new Error(nameProblem);
  if (!TEMPLATES.some((t) => t.id === options.template)) throw new Error(`Unknown template "${options.template}".`);

  const directory = resolve(options.directory);
  if (existsSync(directory)) {
    const info = await stat(directory);
    if (!info.isDirectory() || (await readdir(directory)).length > 0) throw new Error(`${directory} already exists and is not empty.`);
  }
  const appId = `${options.namespace}.${options.name}`;
  const title = titleCase(options.name);
  const tokens: Record<string, string> = {
    "{{id}}": appId,
    "{{namespace}}": options.namespace,
    "{{slug}}": options.name,
    "{{title}}": title,
    "{{description}}": options.description?.trim() || `${title}, built for VOID.`,
    "{{sdkRange}}": SDK_RANGE,
  };

  const source = join(TEMPLATE_ROOT, options.template);
  const shared = join(TEMPLATE_ROOT, "_shared");
  const written: string[] = [];
  for (const root of [shared, source]) {
    for (const rel of await walk(root)) {
      const name = basename(rel);
      const destRel = join(dirname(rel), RENAMES[name] ?? name);
      const dest = join(directory, destRel);
      await mkdir(dirname(dest), { recursive: true });
      if (/\.(png|jpg|ico|woff2?)$/.test(rel)) {
        await copyFile(join(root, rel), dest);
      } else {
        let text = await readFile(join(root, rel), "utf8");
        for (const [token, value] of Object.entries(tokens)) text = text.split(token).join(value);
        await writeFile(dest, text);
      }
      if (!written.includes(destRel)) written.push(destRel);
    }
  }
  return { directory, appId, files: written.sort() };
}
