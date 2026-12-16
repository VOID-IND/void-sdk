import {
  PROTOCOL_VERSION,
  VoidError,
  type Batch, type BatchResult, type Query, type Quota, type Slot, type GraphRequest,
  type AppContext,
  type EventName,
  type HostEvents,
  type HostMethods,
  type InitMessage,
  type JsonObject,
  type MethodName,
  type RecordItem,
  type RecordPage,
  type ResponseMessage,
} from "./protocol.js";

const REQUEST_TIMEOUT_MS = 15_000;

export interface Collection<T extends JsonObject = JsonObject> {
  list(options?: { after?: string; limit?: number }): Promise<RecordPage<T>>;
  get(recordId: string): Promise<RecordItem<T>>;
  create(data: T): Promise<RecordItem<T>>;
  replace(recordId: string, data: T): Promise<RecordItem<T>>;
  remove(recordId: string): Promise<void>;
  /** Iterates every record, page by page. */
  all(): AsyncGenerator<RecordItem<T>, void, undefined>;
}

export interface VoidApp {
  /** Current context. The object is replaced when the host sends a `context` or `theme` event. */
  readonly context: AppContext;
  readonly commands: {
    batch(input:Omit<Batch,"op">): Promise<BatchResult>;
    query(input:Omit<Query,"op">): Promise<RecordPage>;
    quota(): Promise<Quota>;
  };
  readonly prefs: {
    get(slot?:Slot): Promise<JsonObject|null>;
    set(value:JsonObject,slot?:Slot): Promise<void>;
    clear(slot?:Slot): Promise<void>;
  };
  readonly host: {
    download(name:string,bytes:ArrayBuffer): Promise<boolean>;
    confirm(message:string): Promise<boolean>;
    graph(request:GraphRequest): Promise<JsonObject>;
  };
  readonly storage: { collection<T extends JsonObject = JsonObject>(name: string): Collection<T> };
  readonly ui: {
    setTitle(title: string): Promise<void>;
    toast(message: string, tone?: "info" | "success" | "error"): Promise<void>;
  };
  /** Subscribes to a host event. Returns an unsubscribe function. */
  on<N extends EventName>(name: N, listener: (payload: HostEvents[N]) => void): () => void;
  close(): void;
}

export interface ConnectOptions {
  /** How long to wait for the host before failing. Default 10 seconds. */
  timeoutMs?: number;
  /** Set to false to manage `data-theme` yourself. */
  autoTheme?: boolean;
}

function applyTheme(theme: string) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

/** Builds an app from an already transferred port. Most apps call `connect()` instead. Useful in tests. */
export function createApp(port: MessagePort, initial: AppContext, options: { autoTheme?: boolean } = {}): VoidApp {
  let context = initial;
  let nextId = 0;
  let active = 0;
  let closed = false;
  const queue: Array<() => void> = [];
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Map<string, Set<(payload: never) => void>>();
  const autoTheme = options.autoTheme !== false;
  if (autoTheme) applyTheme(context.theme);

  function release() {
    active -= 1;
    queue.shift()?.();
  }

  function send(method: MethodName, params: unknown): Promise<unknown> {
    if (closed) return Promise.reject(new VoidError("unavailable", "The app connection is closed."));
    return new Promise((resolve, reject) => {
      const start = () => {
        active += 1;
        const id = ++nextId;
        const timer = setTimeout(() => {
          if (pending.delete(id)) {
            release();
            reject(new VoidError("timeout", `VOID did not answer ${method} in time.`));
          }
        }, REQUEST_TIMEOUT_MS);
        pending.set(id, {
          resolve: (value) => { clearTimeout(timer); release(); resolve(value); },
          reject: (error) => { clearTimeout(timer); release(); reject(error); },
          timer,
        });
        port.postMessage({ type: "request", id, method, params });
      };
      if (active < context.limits.maxConcurrent) start();
      else queue.push(start);
    });
  }

  function call<M extends MethodName>(method: M, params: HostMethods[M]["params"]): Promise<HostMethods[M]["result"]> {
    return send(method, params) as Promise<HostMethods[M]["result"]>;
  }

  port.onmessage = (event: MessageEvent) => {
    const message = event.data as ResponseMessage | { type: "event"; name: EventName; payload: unknown } | undefined;
    if (!message || typeof message !== "object") return;
    if (message.type === "response") {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.ok) entry.resolve(message.value);
      else entry.reject(new VoidError(message.error.code, message.error.message));
    } else if (message.type === "event") {
      if (message.name === "theme") {
        const payload = message.payload as HostEvents["theme"];
        context = { ...context, theme: payload.theme };
        if (autoTheme) applyTheme(payload.theme);
      } else if (message.name === "context") {
        context = { ...context, ...(message.payload as HostEvents["context"]) };
      }
      for (const listener of listeners.get(message.name) ?? []) (listener as (p: unknown) => void)(message.payload);
    }
  };

  function checkWrite() {
    if (!context.canWrite) throw new VoidError("forbidden", "You do not have permission to change this data.");
  }
  function checkSize(data: JsonObject) {
    const bytes = new TextEncoder().encode(JSON.stringify(data)).byteLength;
    if (bytes > context.limits.maxRecordBytes) {
      throw new VoidError("limit_exceeded", `Record is ${bytes} bytes. The limit is ${context.limits.maxRecordBytes}.`);
    }
  }

  const app: VoidApp = {
    get context() { return context; },
    commands: {
      batch: input => call("storage.command",{...input,op:"batch"}) as Promise<BatchResult>,
      query: input => call("storage.command",{...input,op:"query"}) as Promise<RecordPage>,
      quota: () => call("storage.command",{op:"quota"}) as Promise<Quota>,
    },
    prefs: {
      get: async (slot="preferences") => (await call("host.preferences",{op:"get",slot})).value,
      set: async (value,slot="preferences") => { await call("host.preferences",{op:"set",slot,value}); },
      clear: async (slot="preferences") => { await call("host.preferences",{op:"clear",slot}); },
    },
    host: {
      download: (name,bytes) => call("host.download",{name,bytes}),
      confirm: message => call("host.confirm",{message}),
      graph: request => call("host.graph",request),
    },
    storage: {
      collection<T extends JsonObject = JsonObject>(collection: string): Collection<T> {
        const guard = <R>(fn: () => Promise<R>) => { try { return fn(); } catch (e) { return Promise.reject(e); } };
        const typed = <R>(p: Promise<unknown>) => p as Promise<R>;
        return {
          list: (opts = {}) => guard(() => {
            const limit = opts.limit;
            if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > context.limits.maxListLimit)) {
              throw new VoidError("bad_request", `limit must be between 1 and ${context.limits.maxListLimit}.`);
            }
            return typed<RecordPage<T>>(call("storage.list", { collection, ...opts }));
          }),
          get: (recordId) => guard(() => typed<RecordItem<T>>(call("storage.get", { collection, recordId }))),
          create: (data) => guard(() => { checkWrite(); checkSize(data); return typed<RecordItem<T>>(call("storage.create", { collection, data })); }),
          replace: (recordId, data) => guard(() => { checkWrite(); checkSize(data); return typed<RecordItem<T>>(call("storage.replace", { collection, recordId, data })); }),
          remove: (recordId) => guard(async () => { checkWrite(); await call("storage.remove", { collection, recordId }); }),
          async *all() {
            let after: string | undefined;
            for (;;) {
              const page: RecordPage<T> = await typed<RecordPage<T>>(
                call("storage.list", { collection, limit: context.limits.maxListLimit, ...(after ? { after } : {}) }),
              );
              yield* page.items;
              if (!page.next_cursor) return;
              after = page.next_cursor;
            }
          },
        };
      },
    },
    ui: {
      setTitle: async (title) => { await call("ui.setTitle", { title }); },
      toast: async (message, tone) => { await call("ui.toast", { message, ...(tone ? { tone } : {}) }); },
    },
    on(name, listener) {
      const set = listeners.get(name) ?? new Set();
      set.add(listener as (payload: never) => void);
      listeners.set(name, set);
      return () => { set.delete(listener as (payload: never) => void); };
    },
    close() {
      closed = true;
      for (const [id, entry] of pending) {
        clearTimeout(entry.timer);
        entry.reject(new VoidError("unavailable", "The app connection was closed."));
        pending.delete(id);
      }
      port.close();
    },
  };
  return app;
}

/**
 * Connects to the VOID host. Call once at startup, then render.
 *
 * ```ts
 * const app = await connect();
 * const notes = app.storage.collection<{ title: string }>("notes");
 * ```
 */
export function connect(options: ConnectOptions = {}): Promise<VoidApp> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      removeEventListener("message", onMessage);
      reject(new VoidError("timeout", "No VOID host answered. Run this app inside VOID or with `void dev`."));
    }, timeoutMs);
    function onMessage(event: MessageEvent) {
      const data = event.data as Partial<InitMessage> | undefined;
      if (event.source !== window.parent || data?.type !== "void-init") return;
      if (event.ports.length !== 1 || !data.context) return;
      if (data.protocol !== PROTOCOL_VERSION) {
        clearTimeout(timer);
        removeEventListener("message", onMessage);
        reject(new VoidError("unavailable", `This host speaks protocol ${String(data.protocol)}. Update @void-platform/sdk.`));
        return;
      }
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      resolve(createApp(event.ports[0]!, data.context, { autoTheme: options.autoTheme }));
    }
    addEventListener("message", onMessage);
    // Tell a waiting host that the app is ready for its init message.
    window.parent.postMessage({ type: "void-ready", protocol: PROTOCOL_VERSION }, "*");
  });
}
