import { validateRecord } from "@void-platform/manifest";
import {
  DEFAULT_LIMITS,
  VoidError,
  createApp,
  type AppContext,
  type BatchResult,
  type GraphRequest,
  type JsonObject,
  type RecordItem,
  type VoidApp,
} from "@void-platform/sdk";
import { serveHost, type HostEndpoint, type HostHandlers } from "@void-platform/sdk/host";

export interface CollectionDefinition {
  name: string;
  /** Collection schema. Records are validated against it exactly like Core does. */
  schema?: unknown;
  indexes?: string[];
}

/** Where records live. The default is memory. `void dev` plugs in browser storage. */
export interface RecordStore {
  load(collection: string): RecordItem[];
  save(collection: string, rows: RecordItem[]): void;
}

export function memoryStore(): RecordStore {
  const data = new Map<string, RecordItem[]>();
  return {
    load: (c) => structuredClone(data.get(c) ?? []),
    save: (c, rows) => {
      data.set(c, structuredClone(rows));
    },
  };
}

export interface MockHostOptions {
  collections: CollectionDefinition[];
  context?: Partial<AppContext>;
  store?: RecordStore;
  quota?: { bytes: number; records: number };
  confirm?: (message: string) => boolean;
  download?: (name: string, bytes: ArrayBuffer) => boolean;
  graph?: (request: GraphRequest) => JsonObject;
  /** Records to start with, keyed by collection. Applied only to empty collections. */
  seed?: Record<string, JsonObject[]>;
  onTitle?: (title: string) => void;
  onToast?: (message: string, tone: "info" | "success" | "error") => void;
  /** Called after every storage operation. `void dev` uses it to show a request log. */
  onCall?: (method: string, params: unknown) => void;
}

export interface MockHost {
  context: AppContext;
  handlers: HostHandlers;
  /** Current records in a collection. */
  records(collection: string): RecordItem[];
  /** Replaces the permission flag the app sees. Call `endpoint.emit("context", ...)` to notify it. */
  setCanWrite(value: boolean): void;
  reset(): void;
}

const defaultContext: AppContext = {
  protocol: 1,
  capabilitiesVersion: 2,
  app: { id: "local.app", version: "0.0.0" },
  module: { id: "main", type: "workspace.page" },
  workspaceId: "00000000-0000-4000-8000-000000000000",
  projectId: null,
  canWrite: true,
  theme: "dark",
  locale: "en",
  dev: true,
  limits: DEFAULT_LIMITS,
};

function uuid(): string {
  return globalThis.crypto.randomUUID();
}

export function createMockHost(options: MockHostOptions): MockHost {
  const store = options.store ?? memoryStore();
  const defs = new Map(options.collections.map((c) => [c.name, c]));
  const context: AppContext = {
    ...defaultContext,
    ...options.context,
    limits: { ...DEFAULT_LIMITS, ...options.context?.limits },
  };

  const seed = () => {
    for (const [name, rows] of Object.entries(options.seed ?? {})) {
      if (store.load(name).length > 0 || !defs.has(name)) continue;
      const now = new Date().toISOString();
      store.save(
        name,
        rows.map((data) => ({ id: uuid(), revision: 1, schema_version: 1, data, created_at: now, updated_at: now }))
      );
    }
  };
  seed();

  const collection = (name: string) => {
    if (!defs.has(name)) throw new VoidError("forbidden", `Collection "${name}" is not declared in the manifest.`);
    return defs.get(name)!;
  };
  const write = () => {
    if (!context.canWrite)
      throw new VoidError("forbidden", "This extension does not have storage write permission.");
  };
  const valid = (name: string, data: unknown) => {
    const problems = validateRecord(collection(name).schema, data);
    if (problems.length > 0)
      throw new VoidError("bad_request", `Record violates the collection schema. ${problems[0]}`);
  };
  const log = (method: string, params: unknown) => options.onCall?.(method, params);

  const slots = new Map<string, JsonObject>();
  const ledger = new Map<string, { input: string; result: BatchResult }>();
  const limits = options.quota ?? { records: 1000, bytes: 4194304 };
  function usage() {
    const rows = [...defs.keys()].flatMap((name) => store.load(name));
    const bytes = rows.reduce(
      (n, row) => n + JSON.stringify(row.data).replace(/[^\x20-\x7e]/g, "......").length,
      0
    );
    return { used: { records: rows.length, bytes }, limits };
  }
  const handlers: HostHandlers = {
    "host.confirm": ({ message }) => options.confirm?.(message) ?? false,
    "host.download": ({ name, bytes }) => options.download?.(name, bytes) ?? false,
    "host.graph": (request) => {
      if (!options.graph) throw new VoidError("unavailable", "Configure a graph fixture.");
      return options.graph(request);
    },
    "host.preferences": (request) => {
      if (request.op === "set") {
        if (
          new TextEncoder().encode(JSON.stringify(request.value)).length >
          (request.slot === "preferences" ? 16384 : 131072)
        )
          throw new VoidError("bad_request", "Slot full.");
        slots.set(request.slot, request.value);
      }
      if (request.op === "clear") slots.delete(request.slot);
      return { value: slots.get(request.slot) ?? null };
    },
    "storage.command": (cmd) => {
      if (cmd.op === "quota") return usage();
      if (cmd.op === "query") {
        const def = collection(cmd.collection),
          limit = cmd.limit ?? 20;
        const fields = Object.entries(cmd.where ?? {});
        if (fields.some(([key]) => !def.indexes?.includes(key)) || limit < 1 || limit > 50)
          throw new VoidError("bad_request", "Invalid query.");
        const rows = store.load(cmd.collection).filter((r) => fields.every(([k, v]) => r.data[k] === v));
        rows.sort(
          (a, b) =>
            (cmd.sort?.endsWith("updated") ? a.updated_at.localeCompare(b.updated_at) : 0) ||
            a.id.localeCompare(b.id)
        );
        if (cmd.sort?.startsWith("-")) rows.reverse();
        const start = cmd.after ? rows.findIndex((r) => r.id === cmd.after) + 1 : 0;
        if (cmd.after && !start) throw new VoidError("conflict", "Cursor unavailable.");
        const items = rows.slice(start, start + limit);
        return { items, next_cursor: start + limit < rows.length ? items.at(-1)!.id : null };
      }
      write();
      if (!/^[a-zA-Z0-9_-]{8,96}$/.test(cmd.key) || !cmd.changes.length || cmd.changes.length > 32)
        throw new VoidError("bad_request", "Invalid batch.");
      const input = JSON.stringify(cmd),
        prior = ledger.get(cmd.key);
      if (prior && !cmd.dryRun) {
        if (prior.input !== input) throw new VoidError("conflict", "Key already used.");
        return prior.result;
      }
      const before = [...defs.keys()].map((name) => ({ name, rows: structuredClone(store.load(name)) }));
      let commit = false;
      try {
        const result: BatchResult = { dryRun: cmd.dryRun ?? false, changes: [] };
        for (const step of cmd.changes) {
          const name = step.collection;
          collection(name);
          const rows = store.load(name);
          if (step.op === "create") {
            valid(name, step.data);
            const id = uuid(),
              now = new Date().toISOString();
            rows.push({ id, revision: 1, schema_version: 1, created_at: now, updated_at: now, data: step.data });
            result.changes.push({ id, revision: 1 });
          } else {
            const index = rows.findIndex((r) => r.id === step.id);
            const row = rows[index];
            if (!row) throw new VoidError("not_found", "Missing record.");
            if ((row.revision ?? 1) !== step.revision) throw new VoidError("conflict", "Stale revision.");
            if (step.op === "remove") {
              rows.splice(index, 1);
              result.changes.push({ id: step.id, removed: true });
            } else {
              valid(name, step.data);
              rows[index] = {
                ...row,
                data: step.data,
                revision: step.revision + 1,
                updated_at: new Date().toISOString(),
              };
              result.changes.push({ id: step.id, revision: step.revision + 1 });
            }
          }
          store.save(name, rows);
          const { used } = usage();
          if (used.records > limits.records || used.bytes > limits.bytes)
            throw new VoidError("conflict", "Quota exceeded.");
        }
        commit = !cmd.dryRun;
        if (commit) ledger.set(cmd.key, { result, input });
        return result;
      } finally {
        if (!commit) for (const { name, rows } of before) store.save(name, rows);
      }
    },

    "storage.list": ({ collection: name, after, limit = context.limits.maxListLimit }) => {
      collection(name);
      log("storage.list", { collection: name, after, limit });
      // Insertion order, like Core's cursor pagination.
      const rows = store.load(name);
      const start = after ? rows.findIndex((r) => r.id === after) + 1 : 0;
      const items = rows.slice(start, start + limit);
      return { items, next_cursor: start + limit < rows.length ? items.at(-1)!.id : null };
    },
    "storage.get": ({ collection: name, recordId }) => {
      collection(name);
      log("storage.get", { collection: name, recordId });
      const found = store.load(name).find((r) => r.id === recordId);
      if (!found) throw new VoidError("not_found", "Record not found.");
      return found;
    },
    "storage.create": ({ collection: name, data }) => {
      write();
      valid(name, data);
      log("storage.create", { collection: name });
      const now = new Date().toISOString();
      const row: RecordItem = {
        id: uuid(),
        revision: 1,
        schema_version: 1,
        data,
        created_at: now,
        updated_at: now,
      };
      store.save(name, [...store.load(name), row]);
      return row;
    },
    "storage.replace": ({ collection: name, recordId, data }) => {
      write();
      valid(name, data);
      log("storage.replace", { collection: name, recordId });
      const rows = store.load(name);
      const index = rows.findIndex((r) => r.id === recordId);
      if (index < 0) throw new VoidError("not_found", "Record not found.");
      const row = {
        ...rows[index]!,
        revision: (rows[index]!.revision ?? 1) + 1,
        data,
        updated_at: new Date().toISOString(),
      };
      rows[index] = row;
      store.save(name, rows);
      return row;
    },
    "storage.remove": ({ collection: name, recordId }) => {
      write();
      collection(name);
      log("storage.remove", { collection: name, recordId });
      const rows = store.load(name);
      if (!rows.some((r) => r.id === recordId)) throw new VoidError("not_found", "Record not found.");
      store.save(
        name,
        rows.filter((r) => r.id !== recordId)
      );
      return null;
    },
    "ui.setTitle": ({ title }) => {
      options.onTitle?.(title);
      return null;
    },
    "ui.toast": ({ message, tone = "info" }) => {
      options.onToast?.(message, tone);
      return null;
    },
  };

  return {
    context,
    handlers,
    records: (name) => store.load(name),
    setCanWrite(value) {
      context.canWrite = value;
    },
    reset() {
      for (const name of defs.keys()) store.save(name, []);
      seed();
    },
  };
}

export interface TestApp {
  app: VoidApp;
  host: MockHost;
  endpoint: HostEndpoint;
  /** Closes the bridge. Call in `afterEach`. */
  dispose(): void;
}

/**
 * Connects an app client to a mock host in the same process, for unit tests.
 *
 * ```ts
 * const { app, dispose } = createTestApp({ collections: [{ name: "notes", schema }] });
 * ```
 */
export function createTestApp(options: MockHostOptions): TestApp {
  const host = createMockHost(options);
  const channel = new MessageChannel();
  const endpoint = serveHost(channel.port1, host.context, host.handlers);
  const app = createApp(channel.port2, host.context, { autoTheme: false });
  return {
    app,
    host,
    endpoint,
    dispose() {
      app.close();
      endpoint.dispose();
    },
  };
}

/** Validate a fixture for a trusted local unit test. Does not execute a bundle or grant storage access. */
export function checkPlannerFixture(
  definition: {inputSchema:object;outputSchema:object;collections:string[];allow:string[]},
  input: JsonObject,
  result: import("@void-platform/sdk").PlannerResult,
): void {
  if (validateRecord(definition.inputSchema,input).length) throw Error("Invalid planner input");
  if ("conflict" in result) return;
  const reading = "reads" in result;
  const steps = reading ? result.reads : result.changes;
  if (steps.length > (reading ? 16 : 32)) throw Error("Planner step limit exceeded");
  for (const step of steps) {
    if (!definition.collections.includes(step.collection) || !definition.allow.includes(step.op))
      throw Error("Undeclared planner operation");
  }
  if (!reading && validateRecord(definition.outputSchema,result.output).length) throw Error("Invalid planner output");
}
