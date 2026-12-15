import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { zipSync } from "fflate";
import { packagePaths } from "@void-platform/manifest";
import { MAX_PACKAGE_BYTES } from "./build.js";
import { CliError } from "./log.js";
import type { Project } from "./project.js";

const MEMBER_LIMIT = 256 * 1024;
const EXPANDED_LIMIT = 2 * 1024 * 1024;

export interface Packed {
  artifact: Uint8Array;
  sha256: string;
  fileName: string;
  members: Array<{ path: string; bytes: number }>;
}

/**
 * Creates the `.voidapp` archive. The ZIP is deterministic (fixed timestamp, stored members), so the same
 * source always produces the same SHA-256. Reviewers approve that digest.
 *
 * `overrides` supplies package members from memory instead of disk. `void dev --live` uses it so that a live
 * preview never overwrites the committed `app/` folder.
 */
export async function packProject(project: Project, overrides: Record<string, Uint8Array> = {}): Promise<Packed> {
  const root = await realpath(project.root);
  const entries: Record<string, Uint8Array> = { "manifest.json": Buffer.from(project.manifestText, "utf8") };
  const members = [{ path: "manifest.json", bytes: entries["manifest.json"]!.byteLength }];
  let expanded = members[0]!.bytes;

  for (const path of packagePaths(project.manifest)) {
    const file = resolve(root, path);
    const inMemory = overrides[path];
    if (inMemory) {
      if (inMemory.byteLength === 0 || inMemory.byteLength > MEMBER_LIMIT) throw new CliError(`${path} must be between 1 byte and ${MEMBER_LIMIT / 1024} KiB.`);
      expanded += inMemory.byteLength;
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
    if (info.size === 0 || info.size > MEMBER_LIMIT) throw new CliError(`${path} must be between 1 byte and ${MEMBER_LIMIT / 1024} KiB.`);
    const bytes = await readFile(join(root, path));
    if (path.endsWith(".json")) {
      try { JSON.parse(bytes.toString("utf8")); } catch { throw new CliError(`${path} is not valid JSON.`); }
    }
    expanded += bytes.byteLength;
    if (expanded > EXPANDED_LIMIT) throw new CliError("The package exceeds the 2 MiB expanded size limit.");
    entries[path] = bytes;
    members.push({ path, bytes: bytes.byteLength });
  }

  const artifact = zipSync(entries, { level: 0, mtime: new Date(1980, 0, 1) });
  if (artifact.byteLength > MAX_PACKAGE_BYTES) {
    throw new CliError(`The package is ${(artifact.byteLength / 1024).toFixed(0)} KiB. The limit is ${MAX_PACKAGE_BYTES / 1024} KiB.`);
  }
  return {
    artifact,
    sha256: createHash("sha256").update(artifact).digest("hex"),
    fileName: `${project.manifest.id}-${project.manifest.version}.voidapp`,
    members,
  };
}
