import { validateRecord } from "@void-platform/manifest";
import {
  DEFAULT_LIMITS,
  VoidError,
  createApp,
  type AppContext,
  type JsonObject,
  type RecordItem,
  type VoidApp,
} from "@void-platform/sdk";
import { serveHost, type HostEndpoint, type HostHandlers } from "@void-platform/sdk/host";

export interface CollectionDefinition {
  name: string;
  /** Collection schema. Records are validated against it exactly like Core does. */
  schema?: unknown;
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
    save: (c, rows) => { data.set(c, structuredClone(rows)); },
  };
}

export interface MockHostOptions {
  collections: CollectionDefinition[];
  context?: Partial<AppContext>;
  store?: RecordStore;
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
  const context: AppContext = { ...defaultContext, ...options.context, limits: { ...DEFAULT_LIMITS, ...options.context?.limits } };

  const seed = () => {
    for (const [name, rows] of Object.entries(options.seed ?? {})) {
      if (store.load(name).length > 0 || !defs.has(name)) continue;
      const now = new Date().toISOString();
      store.save(name, rows.map((data) => ({ id: uuid(), schema_version: 1, data, created_at: now, updated_at: now })));
    }
  };
  seed();

  const collection = (name: string) => {
    if (!defs.has(name)) throw new VoidError("forbidden", `Collection "${name}" is not declared in the manifest.`);
    return defs.get(name)!;
  };
  const write = () => {
    if (!context.canWrite) throw new VoidError("forbidden", "This extension does not have storage write permission.");
  };
  const valid = (name: string, data: unknown) => {
    const problems = validateRecord(collection(name).schema, data);
    if (problems.length > 0) throw new VoidError("bad_request", `Record violates the collection schema. ${problems[0]}`);
  };
  const log = (method: string, params: unknown) => options.onCall?.(method, params);

  const handlers: HostHandlers = {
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
      write(); valid(name, data); log("storage.create", { collection: name });
      const now = new Date().toISOString();
      const row: RecordItem = { id: uuid(), schema_version: 1, data, created_at: now, updated_at: now };
      store.save(name, [...store.load(name), row]);
      return row;
    },
    "storage.replace": ({ collection: name, recordId, data }) => {
      write(); valid(name, data); log("storage.replace", { collection: name, recordId });
      const rows = store.load(name);
      const index = rows.findIndex((r) => r.id === recordId);
      if (index < 0) throw new VoidError("not_found", "Record not found.");
      const row = { ...rows[index]!, data, updated_at: new Date().toISOString() };
      rows[index] = row;
      store.save(name, rows);
      return row;
    },
    "storage.remove": ({ collection: name, recordId }) => {
      write(); collection(name); log("storage.remove", { collection: name, recordId });
      const rows = store.load(name);
      if (!rows.some((r) => r.id === recordId)) throw new VoidError("not_found", "Record not found.");
      store.save(name, rows.filter((r) => r.id !== recordId));
      return null;
    },
    "ui.setTitle": ({ title }) => { options.onTitle?.(title); return null; },
    "ui.toast": ({ message, tone = "info" }) => { options.onToast?.(message, tone); return null; },
  };

  return {
    context,
    handlers,
    records: (name) => store.load(name),
    setCanWrite(value) { context.canWrite = value; },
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
  return { app, host, endpoint, dispose() { app.close(); endpoint.dispose(); } };
}
