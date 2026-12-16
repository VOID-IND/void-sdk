import { expect, it } from "vitest";
import { createTestApp } from "../src/index.js";

it("runs conditional batches over the real message port", async () => {
  const { app, dispose } = createTestApp({ collections: [{ name: "docs", indexes: ["active"] }] });
  try {
    const step = { op: "create" as const, collection: "docs", data: { active: true } };
    const cmd = { key: "sample-key", changes: [step] };
    await app.commands.batch({ ...cmd, dryRun: true });
    expect((await app.commands.quota()).used.records).toBe(0);
    const result = await app.commands.batch(cmd);
    expect(await app.commands.batch(cmd)).toEqual(result);
    const { id } = result.changes[0]!;
    await expect(
      app.commands.batch({
        key: "other-key",
        changes: [step, { op: "remove", collection: "docs", id, revision: 2 }],
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect((await app.commands.query({ collection: "docs", where: { active: true } })).items).toHaveLength(1);
    await app.prefs.set({ zoom: 2 });
    expect(await app.prefs.get()).toEqual({ zoom: 2 });
    expect(await app.host.download("notes.txt", new ArrayBuffer(2))).toBe(false);
  } finally {
    dispose();
  }
});
