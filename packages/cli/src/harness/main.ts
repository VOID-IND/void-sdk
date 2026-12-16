/* Runs in the browser at http://localhost:<port>. It is a small local VOID host: it embeds the app in the same
 * kind of sandboxed frame VOID uses and answers the app's requests with in-browser storage. */
import type { AppManifest, Issue } from "@void-platform/manifest";
import { THEME_CSS, hostApp, type HostEndpoint } from "@void-platform/sdk/host";
import { createMockHost, type MockHost, type RecordStore } from "@void-platform/testing";

interface DevState {
  revision: number;
  manifest: AppManifest | null;
  schemas: Record<string, unknown>;
  seed: Record<string, Array<Record<string, never>>>;
  issues: Issue[];
  buildErrors: string[];
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const frame = $<HTMLIFrameElement>("frame");
const moduleSelect = $<HTMLSelectElement>("module");
const settings = { theme: "dark" as "dark" | "light", canWrite: true, width: "100%" };
const requests: Array<{ at: string; method: string; detail: string }> = [];
let state: DevState | null = null;
let host: MockHost | null = null;
let endpoint: HostEndpoint | null = null;
let stop: (() => void) | null = null;

document.head.insertAdjacentHTML("beforeend", `<style>${THEME_CSS}</style>`);

function storeFor(appId: string): RecordStore {
  const key = (collection: string) => `void-dev:${appId}:${collection}`;
  return {
    load: (c) => JSON.parse(localStorage.getItem(key(c)) ?? "[]"),
    save: (c, rows) => {
      localStorage.setItem(key(c), JSON.stringify(rows));
      renderData();
    },
  };
}

function renderData() {
  const root = $("data");
  if (!state?.manifest || !host) return void (root.textContent = "No app loaded.");
  root.replaceChildren();
  for (const { name } of state.manifest.storage.collections) {
    const rows = host.records(name);
    const section = document.createElement("section");
    const title = document.createElement("h3");
    title.textContent = `${name} · ${rows.length}`;
    const clear = document.createElement("button");
    clear.textContent = "Clear";
    clear.className = "small";
    clear.onclick = () => {
      storeFor(state!.manifest!.id).save(name, []);
      endpoint?.emit("records-changed", { collection: name });
    };
    title.append(clear);
    const pre = document.createElement("pre");
    pre.textContent = JSON.stringify(rows.map((r) => ({ id: r.id, ...r.data })), null, 2);
    section.append(title, pre);
    root.append(section);
  }
}

function renderRequests() {
  $("requests").textContent = requests.map((r) => `${r.at}  ${r.method}  ${r.detail}`).join("\n") || "No requests yet.";
}

function renderChecks() {
  const list = $("checks");
  list.replaceChildren();
  const items = [...(state?.issues ?? []), ...(state?.buildErrors ?? []).map((m) => ({ path: "build", message: m, severity: "error" as const }))];
  if (items.length === 0) {
    list.textContent = "No problems found.";
    return;
  }
  for (const issue of items) {
    const row = document.createElement("div");
    row.className = `issue ${issue.severity}`;
    row.textContent = `${issue.severity === "error" ? "Error" : "Warning"}  ${issue.path || "/"}  ${issue.message}`;
    list.append(row);
  }
}

function currentModule() {
  const modules = state?.manifest?.modules ?? [];
  return modules.find((m) => m.id === moduleSelect.value) ?? modules[0];
}

function mount() {
  stop?.();
  endpoint = null;
  const manifest = state?.manifest;
  const hasBuildErrors = (state?.buildErrors.length ?? 0) > 0;
  $("overlay").hidden = !hasBuildErrors;
  $("overlay-text").textContent = (state?.buildErrors ?? []).join("\n\n");
  if (!manifest || hasBuildErrors) {
    frame.removeAttribute("src");
    return;
  }
  const mod = currentModule();
  if (!mod) return;
  host = createMockHost({
    ...(manifest.storage.quota ? {quota:manifest.storage.quota} : {}),
    collections: manifest.storage.collections.map((c) => ({ ...c, schema: state!.schemas[c.name] })),
    seed: state!.seed,
    store: storeFor(manifest.id),
    context: {
      ...(manifest.permissions.scopes.includes("user:read")
        ? {user:{id:"11111111-1111-4111-8111-111111111111",displayName:"Local developer"}} : {}),
      app: { id: manifest.id, version: manifest.version },
      module: { id: mod.id, type: mod.type },
      projectId: mod.type === "project.tab" ? "22222222-2222-4222-8222-222222222222" : null,
      canWrite: settings.canWrite && manifest.permissions.scopes.includes("storage:write"),
      theme: settings.theme,
    },
    onTitle: (title) => { document.title = `${title} · VOID dev`; },
    onToast: (message, tone) => toast(message, tone),
    onCall: (method, params) => {
      requests.unshift({ at: new Date().toLocaleTimeString(), method, detail: JSON.stringify(params) });
      requests.length = Math.min(requests.length, 200);
      renderRequests();
    },
  });
  const current = host;
  stop = hostApp(
    frame.contentWindow!,
    () => ({ ...current.context, theme: settings.theme, canWrite: settings.canWrite }),
    current.handlers,
    (e) => { endpoint = e; },
  );
  // sandbox without allow-same-origin gives the app an opaque origin, like production. form-action none keeps forms local.
  frame.src = `/__void/frame?module=${encodeURIComponent(mod.id)}&r=${state!.revision}`;
  renderData();
  renderChecks();
}

function toast(message: string, tone: string) {
  const el = document.createElement("div");
  el.className = `toast ${tone}`;
  el.textContent = message;
  $("toasts").append(el);
  setTimeout(() => el.remove(), 3500);
}

async function refresh() {
  state = (await (await fetch("/__void/state", { cache: "no-store" })).json()) as DevState;
  $("app-name").textContent = state.manifest ? `${state.manifest.name} ${state.manifest.version}` : "Manifest has errors";
  const previous = moduleSelect.value;
  moduleSelect.replaceChildren(
    ...(state.manifest?.modules ?? []).map((m) => new Option(`${m.title} (${m.type === "project.tab" ? "project tab" : "workspace page"})`, m.id)),
  );
  if ([...moduleSelect.options].some((o) => o.value === previous)) moduleSelect.value = previous;
  renderChecks();
  mount();
}

function applySettings() {
  document.documentElement.dataset.theme = settings.theme;
  $("frame-wrap").style.width = settings.width;
  $("theme").textContent = settings.theme === "dark" ? "Dark" : "Light";
  $("write").textContent = settings.canWrite ? "Can edit" : "Read-only";
}

moduleSelect.onchange = mount;
$<HTMLSelectElement>("viewport").onchange = (e) => { settings.width = (e.target as HTMLSelectElement).value; applySettings(); };
$("theme").onclick = () => {
  settings.theme = settings.theme === "dark" ? "light" : "dark";
  applySettings();
  endpoint?.emit("theme", { theme: settings.theme });
};
$("write").onclick = () => {
  settings.canWrite = !settings.canWrite;
  applySettings();
  host?.setCanWrite(settings.canWrite);
  endpoint?.emit("context", { canWrite: settings.canWrite, projectId: host?.context.projectId ?? null });
};
$("reset").onclick = () => {
  host?.reset();
  for (const c of state?.manifest?.storage.collections ?? []) endpoint?.emit("records-changed", { collection: c.name });
  renderData();
};
for (const tab of document.querySelectorAll<HTMLButtonElement>("[data-tab]")) {
  tab.onclick = () => {
    for (const other of document.querySelectorAll<HTMLElement>("[data-tab],[data-panel]")) {
      other.classList.toggle("active", other.dataset.tab === tab.dataset.tab || other.dataset.panel === tab.dataset.tab);
    }
  };
}
document.addEventListener("visibilitychange", () => endpoint?.emit("visibility", { visible: !document.hidden }));

applySettings();
void refresh();
const events = new EventSource("/__void/events");
events.onmessage = () => void refresh();
events.onerror = () => { $("app-name").textContent = "Dev server disconnected"; };
