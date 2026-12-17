import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { zipSync } from "fflate";
import { packagePaths } from "@void-platform/manifest";
import { MAX_BUNDLE_BYTES, MAX_PACKAGE_BYTES, MAX_STYLE_BYTES } from "./build.js";
import { CliError } from "./log.js";
import type { Project } from "./project.js";

const JSON_LIMIT = 256 * 1024;
const DECLARATIVE_PACKAGE = 512 * 1024;
const DECLARATIVE_EXPANDED = 2 * 1024 * 1024;
const APP_EXPANDED = 8 * 1024 * 1024;

function memberLimit(path: string): number {
  if (path === "app/tools.js") return 1048576;
  if (path.startsWith("app/") && path.endsWith(".js")) return MAX_BUNDLE_BYTES;
  if (path.startsWith("app/") && path.endsWith(".css")) return MAX_STYLE_BYTES;
  return JSON_LIMIT;
}

const kib = (n: number) => `${Math.round(n / 1024)} KiB`;

export interface Packed {
  artifact: Uint8Array;
  sha256: string;
  fileName: string;
  members: Array<{ path: string; bytes: number }>;
}

/**
 * Creates the `.voidapp` archive. The ZIP is deterministic (manifest first, sorted members, fixed timestamp, pinned
 * compressor), so the same source always produces the same SHA-256, locally and on VOID's build worker. Reviewers
 * approve that digest. Code apps are deflated; declarative packages stay stored so their digests never change.
 *
 * `overrides` supplies package members from memory instead of disk. `void dev --live` uses it so that a live
 * preview never overwrites the committed `app/` folder.
 */
export async function packProject(project: Project, overrides: Record<string, Uint8Array> = {}): Promise<Packed> {
  const root = await realpath(project.root);
  const sandbox = project.manifest.runtime.type === "sandbox";
  const expandedLimit = sandbox ? APP_EXPANDED : DECLARATIVE_EXPANDED;
  const packageLimit = sandbox ? MAX_PACKAGE_BYTES : DECLARATIVE_PACKAGE;
  const entries: Record<string, Uint8Array> = { "manifest.json": Buffer.from(project.manifestText, "utf8") };
  const members = [{ path: "manifest.json", bytes: entries["manifest.json"]!.byteLength }];
  let expanded = members[0]!.bytes;

  for (const path of packagePaths(project.manifest)) {
    const file = resolve(root, path);
    const inMemory = overrides[path];
    if (inMemory) {
      if (inMemory.byteLength === 0 || inMemory.byteLength > memberLimit(path)) throw new CliError(`${path} must be between 1 byte and ${kib(memberLimit(path))}.`);
      expanded += inMemory.byteLength;
      if (expanded > expandedLimit) throw new CliError(`The package exceeds the ${kib(expandedLimit)} expanded size limit.`);
      entries[path] = inMemory;
      members.push({ path, bytes: inMemory.byteLength });
      continue;
    }
    let info;
    try {
      info = await lstat(file);
    } catch {
      throw new CliError(`Missing package file: ${path}`, path.startsWith("app/") ? "Run `void build` first." : undefined);
    }
    if (info.isSymbolicLink() || (await realpath(file)) !== file) throw new CliError(`Symlinks are not allowed in a package: ${path}`);
    if (!info.isFile()) throw new CliError(`Not a file: ${path}`);
    if (info.size === 0 || info.size > memberLimit(path)) throw new CliError(`${path} must be between 1 byte and ${kib(memberLimit(path))}.`);
    const bytes = await readFile(join(root, path));
    if (path.endsWith(".json")) {
      try { JSON.parse(bytes.toString("utf8")); } catch { throw new CliError(`${path} is not valid JSON.`); }
    }
    expanded += bytes.byteLength;
    if (expanded > expandedLimit) throw new CliError(`The package exceeds the ${kib(expandedLimit)} expanded size limit.`);
    entries[path] = bytes;
    members.push({ path, bytes: bytes.byteLength });
  }

  const artifact = zipSync(entries, { level: sandbox ? 9 : 0, mtime: new Date(1980, 0, 1) });
  if (artifact.byteLength > packageLimit) {
    throw new CliError(`The package is ${kib(artifact.byteLength)} compressed. The limit is ${kib(packageLimit)}.`);
  }
  return {
    artifact,
    sha256: createHash("sha256").update(artifact).digest("hex"),
    fileName: `${project.manifest.id}-${project.manifest.version}.voidapp`,
    members,
  };
}
