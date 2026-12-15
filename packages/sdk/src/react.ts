import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { connect, type ConnectOptions, type VoidApp } from "./app.js";
import type { JsonObject, RecordItem } from "./protocol.js";

const AppContext = createContext<VoidApp | null>(null);

export interface VoidProviderProps extends ConnectOptions {
  children: ReactNode;
  loading?: ReactNode;
  /** Rendered when no host answers. Receives the error. */
  fallback?: (error: Error) => ReactNode;
}

/** Connects to VOID and renders children once the host is ready. */
export function VoidProvider({ children, loading = null, fallback, ...options }: VoidProviderProps) {
  const [app, setApp] = useState<VoidApp | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const { timeoutMs, autoTheme } = options;
  useEffect(() => {
    let live = true;
    let connected: VoidApp | null = null;
    connect({ timeoutMs, autoTheme }).then(
      (value) => { connected = value; if (live) setApp(value); else value.close(); },
      (reason: Error) => { if (live) setError(reason); },
    );
    return () => { live = false; connected?.close(); };
  }, [timeoutMs, autoTheme]);
  if (error) return fallback ? createElement("div", null, fallback(error)) : createElement("p", null, error.message);
  if (!app) return createElement("div", null, loading);
  return createElement(AppContext.Provider, { value: app }, children);
}

/** Returns the connected app. Throws outside `VoidProvider`. */
export function useVoid(): VoidApp {
  const app = useContext(AppContext);
  if (!app) throw new Error("useVoid must be used inside <VoidProvider>.");
  return app;
}

export interface CollectionState<T extends JsonObject> {
  items: RecordItem<T>[];
  loading: boolean;
  error: Error | null;
  canWrite: boolean;
  refresh(): Promise<void>;
  create(data: T): Promise<RecordItem<T>>;
  replace(recordId: string, data: T): Promise<RecordItem<T>>;
  remove(recordId: string): Promise<void>;
}

/** Loads every record in a collection and keeps it fresh when the host reports changes. */
export function useCollection<T extends JsonObject = JsonObject>(name: string): CollectionState<T> {
  const app = useVoid();
  const [items, setItems] = useState<RecordItem<T>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [canWrite, setCanWrite] = useState(app.context.canWrite);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const refresh = useCallback(async () => {
    try {
      const all: RecordItem<T>[] = [];
      for await (const item of app.storage.collection<T>(name).all()) all.push(item);
      if (mounted.current) { setItems(all); setError(null); }
    } catch (reason) {
      if (mounted.current) setError(reason as Error);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [app, name]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => app.on("records-changed", (e) => { if (e.collection === name) void refresh(); }), [app, name, refresh]);
  useEffect(() => app.on("context", (e) => setCanWrite(e.canWrite)), [app]);

  const collection = app.storage.collection<T>(name);
  return {
    items, loading, error, canWrite, refresh,
    create: async (data) => { const row = await collection.create(data); await refresh(); return row; },
    replace: async (id, data) => { const row = await collection.replace(id, data); await refresh(); return row; },
    remove: async (id) => { await collection.remove(id); await refresh(); },
  };
}
