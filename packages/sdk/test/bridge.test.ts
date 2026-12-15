import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, VoidError, createApp, type AppContext, type RecordItem, type VoidApp } from "../src/index.js";
import { serveHost, type HostEndpoint, type HostHandlers } from "../src/host.js";

const baseContext: AppContext = {
  protocol: 1,
  app: { id: "acme.tasks", version: "0.1.0" },
  module: { id: "main", type: "workspace.page" },
  workspaceId: "11111111-1111-4111-8111-111111111111",
  projectId: null,
  canWrite: true,
  theme: "dark",
  locale: "en",
  dev: true,
  limits: DEFAULT_LIMITS,
};

function memoryHandlers(): { handlers: HostHandlers; rows: Map<string, RecordItem> } {
  const rows = new Map<string, RecordItem>();
  let n = 0;
  const row = (data: Record<string, never>, id: string): RecordItem => ({
    id, schema_version: 1, data, created_at: "t", updated_at: "t",
  });
  return {
    rows,
    handlers: {
      "storage.list": ({ limit = 10, after }) => {
        const all = [...rows.values()];
        const start = after ? all.findIndex((r) => r.id === after) + 1 : 0;
        const items = all.slice(start, start + limit);
        return { items, next_cursor: start + limit < all.length ? items.at(-1)!.id : null };
      },
      "storage.get": ({ recordId }) => {
        const found = rows.get(recordId);
        if (!found) throw new VoidError("not_found", "No such record.");
        return found;
      },
      "storage.create": ({ data }) => { const id = `r${++n}`; const r = row(data as never, id); rows.set(id, r); return r; },
      "storage.replace": ({ recordId, data }) => { const r = row(data as never, recordId); rows.set(recordId, r); return r; },
      "storage.remove": ({ recordId }) => { rows.delete(recordId); return null; },
    },
  };
}

const open: Array<{ app: VoidApp; host: HostEndpoint }> = [];
function setup(context: Partial<AppContext> = {}, handlers?: HostHandlers) {
  const channel = new MessageChannel();
  const mem = memoryHandlers();
  const ctx = { ...baseContext, ...context };
  const host = serveHost(channel.port1, ctx, handlers ?? mem.handlers);
  const app = createApp(channel.port2, ctx);
  open.push({ app, host });
  return { app, host, rows: mem.rows };
}

afterEach(() => {
  for (const { app, host } of open.splice(0)) { app.close(); host.dispose(); }
});

describe("storage over the bridge", () => {
  it("creates, reads, replaces and removes records", async () => {
    const { app } = setup();
    const tasks = app.storage.collection<{ title: string }>("tasks");
    const created = await tasks.create({ title: "One" });
    expect((await tasks.get(created.id)).data.title).toBe("One");
    await tasks.replace(created.id, { title: "Two" });
    expect((await tasks.get(created.id)).data.title).toBe("Two");
    await tasks.remove(created.id);
    await expect(tasks.get(created.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("iterates all pages", async () => {
    const { app } = setup();
    const tasks = app.storage.collection<{ n: number }>("tasks");
    for (let n = 0; n < 25; n += 1) await tasks.create({ n });
    const seen: number[] = [];
    for await (const item of tasks.all()) seen.push(item.data.n);
    expect(seen).toHaveLength(25);
    expect(seen[24]).toBe(24);
  });

  it("queues more calls than the host allows at once", async () => {
    let active = 0;
    let peak = 0;
    const { app } = setup({}, {
      "storage.get": async () => {
        active += 1; peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active -= 1;
        return { id: "x", schema_version: 1, data: {}, created_at: "t", updated_at: "t" };
      },
    });
    const tasks = app.storage.collection("tasks");
    await Promise.all(Array.from({ length: 20 }, () => tasks.get("x")));
    expect(peak).toBeLessThanOrEqual(DEFAULT_LIMITS.maxConcurrent);
  });
});

describe("client-side guards", () => {
  it("blocks writes without permission before calling the host", async () => {
    let called = false;
    const { app } = setup({ canWrite: false }, { "storage.create": () => { called = true; return {} as RecordItem; } });
    await expect(app.storage.collection("tasks").create({ a: 1 })).rejects.toMatchObject({ code: "forbidden" });
    expect(called).toBe(false);
  });

  it("rejects oversized records and bad list limits", async () => {
    const { app } = setup();
    const tasks = app.storage.collection("tasks");
    await expect(tasks.create({ body: "x".repeat(17 * 1024) })).rejects.toMatchObject({ code: "limit_exceeded" });
    await expect(tasks.list({ limit: 51 })).rejects.toMatchObject({ code: "bad_request" });
    await expect(tasks.list({ limit: 0 })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("host behavior", () => {
  it("reports unavailable methods and hides internal errors", async () => {
    const { app } = setup({}, { "storage.get": () => { throw new Error("db password is hunter2"); } });
    await expect(app.ui.setTitle("x")).rejects.toMatchObject({ code: "unavailable" });
    const error = await app.storage.collection("t").get("x").catch((e: Error) => e);
    expect(error).toBeInstanceOf(VoidError);
    expect((error as VoidError).code).toBe("internal");
    expect((error as VoidError).message).not.toContain("hunter2");
  });

  it("delivers events and updates context", async () => {
    const { app, host } = setup();
    const seen = new Promise<unknown>((resolve) => app.on("context", resolve));
    host.emit("context", { canWrite: false, projectId: null });
    expect(await seen).toEqual({ canWrite: false, projectId: null });
    expect(app.context.canWrite).toBe(false);
  });

  it("rejects pending calls when closed", async () => {
    const { app } = setup({}, { "storage.get": () => new Promise(() => {}) });
    const pending = app.storage.collection("t").get("x");
    app.close();
    await expect(pending).rejects.toMatchObject({ code: "unavailable" });
  });
});
