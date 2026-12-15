import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "../src/index.js";

const schema = {
  type: "object",
  required: ["title"],
  properties: { title: { type: "string", minLength: 1, maxLength: 20 } },
  additionalProperties: false,
};

let current: TestApp | undefined;
afterEach(() => { current?.dispose(); current = undefined; });

function start(extra = {}) {
  current = createTestApp({ collections: [{ name: "notes", schema }], ...extra });
  return current;
}

describe("mock host", () => {
  it("stores records and applies Core's schema rules", async () => {
    const { app } = start();
    const notes = app.storage.collection<{ title: string }>("notes");
    const row = await notes.create({ title: "Hello" });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    await expect(notes.create({ title: "" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(notes.create({ title: "ok", extra: true } as never)).rejects.toMatchObject({ code: "bad_request" });
  });

  it("rejects collections the manifest does not declare", async () => {
    const { app } = start();
    await expect(app.storage.collection("other").list()).rejects.toMatchObject({ code: "forbidden" });
  });

  it("seeds empty collections once and resets", async () => {
    const { app, host } = start({ seed: { notes: [{ title: "Seeded" }] } });
    expect(host.records("notes")).toHaveLength(1);
    await app.storage.collection("notes").create({ title: "Mine" });
    host.reset();
    expect(host.records("notes").map((r) => r.data.title)).toEqual(["Seeded"]);
  });

  it("enforces read-only mode", async () => {
    const { app, host } = start();
    host.setCanWrite(false);
    await expect(app.storage.collection("notes").create({ title: "x" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("lets tests observe titles and toasts", async () => {
    const titles: string[] = [];
    const { app } = start({ onTitle: (t: string) => titles.push(t) });
    await app.ui.setTitle("Inbox");
    expect(titles).toEqual(["Inbox"]);
  });
});
