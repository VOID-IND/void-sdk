import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { validateManifestText } from "@void-platform/manifest";
import { TEMPLATES, checkSlug, scaffold, toSlug } from "../src/index.js";

const root = await mkdtemp(join(tmpdir(), "create-void-"));
afterAll(() => rm(root, { recursive: true, force: true }));

describe("scaffold", () => {
  for (const { id } of TEMPLATES) {
    it(`creates a valid ${id} app with element mappings`, async () => {
      const dir = join(root, id);
      const result = await scaffold({ directory: dir, template: id, namespace: "acme", name: `demo-${id}` });
      expect(result.appId).toBe(`acme.demo-${id}`);
      for (const file of [".gitignore", "package.json", "void.manifest.json", "schemas/task.json", "AGENTS.md", ".github/workflows/void.yml"]) {
        expect(existsSync(join(dir, file)), file).toBe(true);
      }
      const manifest = await readFile(join(dir, "void.manifest.json"), "utf8");
      const validation = validateManifestText(manifest);
      expect(validation.errors).toEqual([]);
      expect(validation.warnings).toEqual([]);
      expect(JSON.parse(manifest).elements).toHaveLength(1);
      expect(await readFile(join(dir, "package.json"), "utf8")).not.toContain("{{");
    });
  }

  it("refuses a non-empty directory", async () => {
    const dir = join(root, "busy");
    await mkdir(dir);
    await writeFile(join(dir, "x"), "");
    await expect(scaffold({ directory: dir, template: "react", namespace: "acme", name: "x" })).rejects.toThrow(/not empty/);
  });

  it("refuses reserved namespaces and bad slugs", async () => {
    await expect(scaffold({ directory: join(root, "r"), template: "react", namespace: "void", name: "x" })).rejects.toThrow(/reserved/);
    expect(checkSlug("Bad_Name", "App name")).not.toBeNull();
  });

  it("turns folder names into slugs", () => {
    expect(toSlug("My Cool App!")).toBe("my-cool-app");
    expect(toSlug("123-start")).toBe("start");
  });
});
