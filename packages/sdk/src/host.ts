import {
  DEFAULT_LIMITS,
  PROTOCOL_VERSION,
  VoidError,
  type AppContext,
  type ErrorCode,
  type EventName,
  type HostEvents,
  type HostMethods,
  type MethodName,
  type RequestMessage,
} from "./protocol.js";

export type HostHandlers = {
  [M in MethodName]?: (params: HostMethods[M]["params"]) => HostMethods[M]["result"] | Promise<HostMethods[M]["result"]>;
};

export interface HostEndpoint {
  emit<N extends EventName>(name: N, payload: HostEvents[N]): void;
  dispose(): void;
}

const METHODS = new Set<string>([
  "storage.command", "host.graph", "host.preferences", "host.download", "host.confirm",
  "storage.list", "storage.get", "storage.create", "storage.replace", "storage.remove", "ui.setTitle", "ui.toast",
]);

function toError(error: unknown): { code: ErrorCode; message: string } {
  if (error instanceof VoidError) return { code: error.code, message: error.message };
  return { code: "internal", message: "The host could not complete the request." };
}

/**
 * Serves the host side of the bridge on one port. Core's frame and the local `void dev` harness both use it,
 * so apps behave the same in both places.
 */
export function serveHost(port: MessagePort, context: AppContext, handlers: HostHandlers): HostEndpoint {
  const limits = context.limits ?? DEFAULT_LIMITS;
  let inflight = 0;
  port.onmessage = async (event: MessageEvent) => {
    const message = event.data as Partial<RequestMessage> | undefined;
    if (!message || message.type !== "request" || typeof message.id !== "number") return;
    const id = message.id;
    const reply = (body: { ok: true; value: unknown } | { ok: false; error: { code: ErrorCode; message: string } }) =>
      port.postMessage({ type: "response", id, ...body });
    if (typeof message.method !== "string" || !METHODS.has(message.method)) {
      return reply({ ok: false, error: { code: "bad_request", message: "Unknown method." } });
    }
    const handler = handlers[message.method as MethodName] as ((params: unknown) => unknown) | undefined;
    if (!handler) return reply({ ok: false, error: { code: "unavailable", message: `${message.method} is not available here.` } });
    if (inflight >= limits.maxConcurrent) {
      return reply({ ok: false, error: { code: "limit_exceeded", message: "Too many outstanding requests." } });
    }
    inflight += 1;
    try {
      reply({ ok: true, value: (await handler(message.params)) ?? null });
    } catch (error) {
      reply({ ok: false, error: toError(error) });
    } finally {
      inflight -= 1;
    }
  };
  return {
    emit(name, payload) {
      port.postMessage({ type: "event", name, payload });
    },
    dispose() {
      port.onmessage = null;
      port.close();
    },
  };
}

/** Sends the init message to an app frame and serves its requests. The app must be listening (see `connect`). */
export function mountApp(frame: Window, context: AppContext, handlers: HostHandlers): HostEndpoint {
  const channel = new MessageChannel();
  const endpoint = serveHost(channel.port1, context, handlers);
  // An opaque-origin frame has no origin to target, so "*" is required. The transferred port is the only channel.
  frame.postMessage({ type: "void-init", protocol: PROTOCOL_VERSION, context }, "*", [channel.port2]);
  return endpoint;
}

/**
 * Waits for the app inside `frame` to announce itself, then mounts it. This avoids the race where the init
 * message arrives before the app's script has attached its listener. Returns a function that stops everything.
 */
export function hostApp(frame: Window, getContext: () => AppContext, handlers: HostHandlers, onMount?: (endpoint: HostEndpoint) => void): () => void {
  let endpoint: HostEndpoint | null = null;
  const listener = (event: MessageEvent) => {
    if (event.source !== frame || (event.data as { type?: string } | null)?.type !== "void-ready") return;
    endpoint?.dispose();
    endpoint = mountApp(frame, getContext(), handlers);
    onMount?.(endpoint);
  };
  window.addEventListener("message", listener);
  return () => {
    window.removeEventListener("message", listener);
    endpoint?.dispose();
  };
}

/**
 * Design tokens every host injects into an app frame, so apps look native in VOID and in `void dev`.
 * The frame also provides `<div id="root">`, a zero body margin and `data-theme` on `<html>`.
 */
export const THEME_CSS = `
:root{--void-bg:#080809;--void-panel:#101011;--void-elevated:#171718;--void-border:#272729;--void-text:#ededee;--void-muted:#8a8a8f;--void-accent:#ededee;--void-accent-text:#080809;--void-ok:#3fa77a;--void-warn:#c49a3a;--void-danger:#c4585f;--void-radius:6px;--void-font:Geist,Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--void-mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace}
:root[data-theme=light]{--void-bg:#ffffff;--void-panel:#f7f7f8;--void-elevated:#efeff1;--void-border:#dcdce0;--void-text:#111113;--void-muted:#6b6b72;--void-accent:#111113;--void-accent-text:#ffffff}
*{box-sizing:border-box}html,body{margin:0;background:var(--void-bg);color:var(--void-text);font:14px/1.5 var(--void-font);font-variant-numeric:tabular-nums}
button,input,select,textarea{font:inherit;color:inherit}
`.trim();

export { DEFAULT_LIMITS, PROTOCOL_VERSION };
