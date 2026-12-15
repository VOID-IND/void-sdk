import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scaffold } from "create-void-app";
import { buildBundle, bundleIsCurrent, writeBundle } from "../src/build.js";
import { frameCsp, frameDocument, startDevServer } from "../src/dev.js";
import { networkWarnings } from "../src/build.js";
import { packProject } from "../src/pack.js";
import { checkProject, loadProject } from "../src/project.js";

let dir: string;

beforeAll(async () => {
  dir = join(await mkdtemp(join(tmpdir(), "void-cli-")), "app");
  await scaffold({ directory: dir, template: "vanilla", namespace: "acme", name: "notes" });
  // The vanilla template only needs the SDK. Point it at this workspace's copy.
  await writeFile(join(dir, "src", "main.ts"), 'import { connect } from "@void-platform/sdk";\nimport "./styles.css";\nvoid connect();\n');
  const sdk = join(import.meta.dirname, "..", "..", "sdk");
  await import("node:fs/promises").then((fs) => fs.mkdir(join(dir, "node_modules", "@void-platform"), { recursive: true }));
  await symlink(sdk, join(dir, "node_modules", "@void-platform", "sdk"));
});

afterAll(async () => {
  await rm(join(dir, ".."), { recursive: true, force: true });
});

describe("project loading", () => {
  it("loads the scaffolded manifest with no warnings", async () => {
    const project = await loadProject(dir);
    expect(project.manifest.id).toBe("acme.notes");
    expect(project.warnings).toEqual([]);
  });

  it("finds the manifest from a subfolder", async () => {
    expect((await loadProject(join(dir, "src"))).root).toBe(dir);
  });

  it("reports missing build output before building", async () => {
    const check = await checkProject(await loadProject(dir), { requireBuilt: true });
    expect(check.errors.map((e) => e.path)).toContain("app/main.js");
  });
});

describe("build and pack", () => {
  it("builds, detects staleness and packs deterministically", async () => {
    const project = await loadProject(dir);
    const result = await buildBundle(project, "production");
    expect(result.errors).toEqual([]);
    await writeBundle(project, result.bundle!);
    expect(await bundleIsCurrent(project, result.bundle!)).toBe(true);

    const a = await packProject(project);
    const b = await packProject(project);
    expect(a.sha256).toBe(b.sha256);
    const files = Object.keys(unzipSync(a.artifact)).sort();
    expect(files).toEqual(["app/main.css", "app/main.js", "manifest.json", "schemas/task.json"]);

    await writeFile(join(dir, "src", "main.ts"), 'import { connect } from "@void-platform/sdk";\nimport "./styles.css";\nvoid connect({ timeoutMs: 5 });\n');
    const changed = await buildBundle(project, "production");
    expect(await bundleIsCurrent(project, changed.bundle!)).toBe(false);
  });

  it("packs in-memory overrides without touching app/", async () => {
    const project = await loadProject(dir);
    const before = await readFile(join(dir, "app", "main.js"));
    const packed = await packProject(project, { "app/main.js": new TextEncoder().encode("console.log(1)") });
    expect(new TextDecoder().decode(unzipSync(packed.artifact)["app/main.js"])).toBe("console.log(1)");
    expect(await readFile(join(dir, "app", "main.js"))).toEqual(before);
  });

  it("refuses symlinked package members", async () => {
    const project = await loadProject(dir);
    const schema = join(dir, "schemas", "task.json");
    const real = join(dir, "real.json");
    await writeFile(real, await readFile(schema));
    await rm(schema);
    await symlink(real, schema);
    await expect(packProject(project)).rejects.toThrow(/Symlink/);
    await rm(schema);
    await writeFile(schema, await readFile(real));
  });

  it("reports compile errors with a location", async () => {
    const project = await loadProject(dir);
    const file = join(dir, "src", "main.ts");
    const source = await readFile(file, "utf8");
    await writeFile(file, "const = ;");
    const result = await buildBundle(project, "production");
    await writeFile(file, source);
    expect(result.errors[0]).toMatch(/src\/main\.ts:1:/);
  });

  it("warns about network APIs that will be blocked", () => {
    expect(networkWarnings("fetch('x')")).toHaveLength(1);
    expect(networkWarnings("const a = 1")).toHaveLength(0);
  });
});

describe("dev server", () => {
  it("serves the harness, enforces the frame CSP and rejects foreign hosts", async () => {
    const server = await startDevServer({ cwd: dir, port: 4317, strictPort: false, host: "127.0.0.1" });
    try {
      await new Promise((r) => setTimeout(r, 400));
      const home = await fetch(server.url);
      expect(home.status).toBe(200);
      expect(home.headers.get("x-frame-options")).toBe("DENY");
      const frame = await fetch(`${server.url}/__void/frame`);
      expect(frame.status).toBe(200);
      expect(frame.headers.get("content-security-policy")).toContain("connect-src 'none'");
      const state = (await (await fetch(`${server.url}/__void/state`)).json()) as { manifest: { id: string } };
      expect(state.manifest.id).toBe("acme.notes");
      const port = new URL(server.url).port;
      const { request } = await import("node:http");
      const status = await new Promise<number>((resolve) => {
        request({ host: "127.0.0.1", port, path: "/", headers: { Host: "attacker.example" } }, (res) => resolve(res.statusCode ?? 0)).end();
      });
      expect(status).toBe(403);
    } finally {
      await server.close();
    }
  });

  it("escapes bundle content that could end the script element", () => {
    const html = frameDocument({ js: new TextEncoder().encode('"</script><img src=x>"') }, "n");
    expect(html).not.toContain("</script><img");
    expect(frameCsp("abc")).toContain("script-src 'nonce-abc'");
  });
});

describe("package format", () => {
  it("deflates code app packages so large bundles fit the transfer limit", async () => {
    const project = await loadProject(dir);
    const big = new TextEncoder().encode(`export const x = ${JSON.stringify("a".repeat(3 * 1024 * 1024))};`);
    const packed = await packProject(project, { "app/main.js": big });
    expect(packed.artifact.byteLength).toBeLessThan(200 * 1024);
    expect(new TextDecoder().decode(unzipSync(packed.artifact)["app/main.js"]).length).toBe(big.byteLength);
  });
});
