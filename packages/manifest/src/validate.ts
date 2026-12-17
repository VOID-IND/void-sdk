import { checkCollectionSchema } from "./schema.js";
import {
  ELEMENT_PRIMITIVES,
  SCOPES,
  type AppManifest,
  type Issue,
  type ValidationResult,
} from "./types.js";

/** The server in Core is authoritative. This validator mirrors its rules so errors appear before you submit. */
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const RESERVED_NAMESPACES = ["void", "void-core", "system", "internal"] as const;
/** First platform API version that can host `runtime.type: "sandbox"` apps. */
export const SANDBOX_MIN_PLATFORM_API = "1.1.0";

const IDENTIFIER = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const APP_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const VERSION = /^(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})\.(?:0|[1-9][0-9]{0,8})$/;
const ARTIFACT_PART = "[a-z0-9]+(?:[-_][a-z0-9]+)*";
const UI_PATH = new RegExp(`^ui/(?:${ARTIFACT_PART}/)*${ARTIFACT_PART}\\.json$`);
const SCHEMA_PATH = new RegExp(`^schemas/(?:${ARTIFACT_PART}/)*${ARTIFACT_PART}\\.json$`);
const APP_JS_PATH = new RegExp(`^app/(?:${ARTIFACT_PART}/)*${ARTIFACT_PART}\\.js$`);
const APP_CSS_PATH = new RegExp(`^app/(?:${ARTIFACT_PART}/)*${ARTIFACT_PART}\\.css$`);
const FIELD = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;

type Obj = Record<string, unknown>;

class Collector {
  readonly errors: Issue[] = [];
  readonly warnings: Issue[] = [];
  error(path: string, message: string) {
    this.errors.push({ path, message, severity: "error" });
  }
  warn(path: string, message: string) {
    this.warnings.push({ path, message, severity: "warning" });
  }
}

function isObject(value: unknown): value is Obj {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

function exactKeys(c: Collector, path: string, value: Obj, required: string[], optional: string[] = []) {
  for (const key of required) if (!(key in value)) c.error(`${path}/${key}`, "Required field is missing.");
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) if (!allowed.has(key)) c.error(`${path}/${key}`, "Unknown field.");
}

function text(c: Collector, path: string, value: unknown, max: number): value is string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max || value.includes("\u0000")) {
    c.error(path, `Expected non-empty text of at most ${max} characters.`);
    return false;
  }
  return true;
}

function identifier(c: Collector, path: string, value: unknown): value is string {
  if (typeof value !== "string" || value.length > 40 || !IDENTIFIER.test(value)) {
    c.error(path, "Use lowercase letters, digits and single hyphens, starting with a letter, up to 40 characters.");
    return false;
  }
  return true;
}

function list(c: Collector, path: string, value: unknown, max: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    c.error(path, "Expected an array.");
    return [];
  }
  if (value.length > max) c.error(path, `At most ${max} entries are allowed.`);
  return value;
}

function unique(c: Collector, path: string, values: string[], label: string) {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) c.error(path, `${label} "${value}" is declared more than once.`);
    seen.add(value);
  }
}

/** Reports the first duplicate object key. JSON.parse silently keeps the last one, but the server rejects them. */
export function findDuplicateKey(source: string): string | null {
  let i = 0;
  let duplicate: string | null = null;
  const ws = () => { while (i < source.length && " \t\n\r".includes(source[i]!)) i += 1; };
  const str = (): string => {
    const start = i;
    i += 1;
    while (i < source.length && source[i] !== '"') i += source[i] === "\\" ? 2 : 1;
    i += 1;
    return JSON.parse(source.slice(start, i)) as string;
  };
  const value = (path: string): void => {
    ws();
    const ch = source[i];
    if (ch === "{") {
      i += 1;
      const keys = new Set<string>();
      ws();
      if (source[i] === "}") { i += 1; return; }
      for (;;) {
        ws();
        const key = str();
        if (keys.has(key) && duplicate === null) duplicate = `${path}/${key}`;
        keys.add(key);
        ws();
        i += 1; // colon
        value(`${path}/${key}`);
        ws();
        if (source[i] === ",") { i += 1; continue; }
        i += 1; // closing brace
        return;
      }
    } else if (ch === "[") {
      i += 1;
      ws();
      if (source[i] === "]") { i += 1; return; }
      let index = 0;
      for (;;) {
        value(`${path}/${index}`);
        index += 1;
        ws();
        if (source[i] === ",") { i += 1; continue; }
        i += 1;
        return;
      }
    } else if (ch === '"') {
      str();
    } else {
      while (i < source.length && !",]} \t\n\r".includes(source[i]!)) i += 1;
    }
  };
  try { value(""); } catch { return null; }
  return duplicate;
}

export function validateManifestText(source: string, options: ValidateOptions = {}): ValidationResult {
  const c = new Collector();
  if (new TextEncoder().encode(source).byteLength > MAX_MANIFEST_BYTES) {
    c.error("", "Manifest exceeds 64 KiB.");
    return { ok: false, errors: c.errors, warnings: c.warnings };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    c.error("", `Manifest is not valid JSON: ${(error as Error).message}`);
    return { ok: false, errors: c.errors, warnings: c.warnings };
  }
  const duplicate = findDuplicateKey(source);
  if (duplicate) c.error(duplicate, "Duplicate keys are not allowed.");
  const result = validateManifest(parsed, options);
  return { ...result, errors: [...c.errors, ...result.errors], ok: c.errors.length === 0 && result.ok };
}

export interface ValidateOptions {
  /** Platform API version of the target host. When set, the manifest's compatibility range must include it. */
  platformApiVersion?: string;
}

export function validateManifest(input: unknown, options: ValidateOptions = {}): ValidationResult {
  const c = new Collector();
  if (!isObject(input)) {
    c.error("", "Manifest must be a JSON object.");
    return { ok: false, errors: c.errors, warnings: c.warnings };
  }
  const m = input;
  exactKeys(
    c, "", m,
    ["manifestVersion", "id", "publisher", "namespace", "name", "description", "version", "platformApi", "modules", "permissions", "storage", "runtime"],
    ["tools", "knowledgeProviders", "elements"],
  );

  if (m.manifestVersion !== 1) c.error("/manifestVersion", "Only manifest version 1 is supported.");
  if (typeof m.id !== "string" || m.id.length > 81 || !APP_ID.test(m.id)) {
    c.error("/id", 'Use "namespace.app-name" with two lowercase slugs of up to 40 characters.');
  }
  identifier(c, "/publisher", m.publisher);
  if (identifier(c, "/namespace", m.namespace)) {
    if ((RESERVED_NAMESPACES as readonly string[]).includes(m.namespace as string)) {
      c.error("/namespace", "This namespace is reserved for the platform.");
    }
    if (typeof m.id === "string" && !m.id.startsWith(`${m.namespace as string}.`)) {
      c.error("/id", "The app id must start with your namespace and a dot.");
    }
  }
  text(c, "/name", m.name, 80);
  text(c, "/description", m.description, 400);
  if (typeof m.version !== "string" || !VERSION.test(m.version)) c.error("/version", "Use numeric major.minor.patch.");

  // Platform compatibility
  let minApi: string | undefined;
  if (!isObject(m.platformApi)) {
    c.error("/platformApi", "Expected minimum and maximumExclusive versions.");
  } else {
    exactKeys(c, "/platformApi", m.platformApi, ["minimum", "maximumExclusive"]);
    const { minimum, maximumExclusive } = m.platformApi;
    if (typeof minimum !== "string" || !VERSION.test(minimum)) c.error("/platformApi/minimum", "Use numeric major.minor.patch.");
    else minApi = minimum;
    if (typeof maximumExclusive !== "string" || !VERSION.test(maximumExclusive)) {
      c.error("/platformApi/maximumExclusive", "Use numeric major.minor.patch.");
    }
    if (typeof minimum === "string" && typeof maximumExclusive === "string" && VERSION.test(minimum) && VERSION.test(maximumExclusive)) {
      if (compareVersions(minimum, maximumExclusive) >= 0) c.error("/platformApi", "minimum must be lower than maximumExclusive.");
      const host = options.platformApiVersion;
      if (host && (compareVersions(host, minimum) < 0 || compareVersions(host, maximumExclusive) >= 0)) {
        c.error("/platformApi", `The target host runs platform API ${host}, outside this range.`);
      }
    }
  }

  // Runtime
  let sandbox = false;
  if (!isObject(m.runtime)) {
    c.error("/runtime", "Expected a runtime object.");
  } else if (m.runtime.type === "declarative") {
    exactKeys(c, "/runtime", m.runtime, ["type"]);
  } else if (m.runtime.type === "sandbox") {
    sandbox = true;
    exactKeys(c, "/runtime", m.runtime, ["type", "entry"], ["styles"]);
    if (typeof m.runtime.entry !== "string" || m.runtime.entry.length > 180 || !APP_JS_PATH.test(m.runtime.entry)) {
      c.error("/runtime/entry", 'Use a lowercase path such as "app/main.js".');
    }
    if (m.runtime.styles !== undefined && (typeof m.runtime.styles !== "string" || m.runtime.styles.length > 180 || !APP_CSS_PATH.test(m.runtime.styles))) {
      c.error("/runtime/styles", 'Use a lowercase path such as "app/main.css".');
    }
    if (minApi && compareVersions(minApi, SANDBOX_MIN_PLATFORM_API) < 0) {
      c.error("/platformApi/minimum", `Sandbox apps require platformApi.minimum of at least ${SANDBOX_MIN_PLATFORM_API}.`);
    }
  } else {
    c.error("/runtime/type", 'Use "declarative" or "sandbox".');
  }

  // Scopes
  const scopes = new Set<string>();
  if (!isObject(m.permissions)) {
    c.error("/permissions", "Expected a permissions object.");
  } else {
    exactKeys(c, "/permissions", m.permissions, ["scopes"]);
    const raw = list(c, "/permissions/scopes", m.permissions.scopes, SCOPES.length);
    raw.forEach((scope, index) => {
      if (typeof scope !== "string" || !(SCOPES as readonly string[]).includes(scope)) {
        c.error(`/permissions/scopes/${index}`, `Unknown scope. Use one of: ${SCOPES.join(", ")}.`);
      } else if (scopes.has(scope)) {
        c.error(`/permissions/scopes/${index}`, `Scope "${scope}" is requested more than once.`);
      } else scopes.add(scope);
    });
  }

  const v2 = !!minApi && compareVersions(minApi,"1.2.0") >= 0;
  if ((scopes.has("user:read") || scopes.has("lattice:inspect")) && !(v2 && sandbox)) c.error("/permissions","Requires a 1.2 sandbox.");
  if (scopes.has("lattice:inspect") && !scopes.has("lattice:read")) c.error("/permissions","Inspection requires lattice:read.");
  if (scopes.has("lattice:write") && !(scopes.has("lattice:inspect") && scopes.has("storage:write"))) c.error("/permissions","Edits require inspection and storage:write.");
  const collections = new Set<string>();
  if (!isObject(m.storage)) {
    c.error("/storage", "Expected a storage object.");
  } else {
    exactKeys(c, "/storage", m.storage, ["collections"], ["quota"]);
    const q = m.storage.quota;
    if (q != null) {
      if (!v2 || !isObject(q) || typeof q.records !== "number" || !Number.isInteger(q.records) || q.records < 1 || q.records > 10000 ||
          typeof q.bytes !== "number" || !Number.isInteger(q.bytes) || q.bytes < 16384 || q.bytes > 67108864) c.error("/storage/quota","Invalid 1.2 quota.");
      else exactKeys(c,"/storage/quota",q,["records","bytes"]);
    }
    const raw = list(c, "/storage/collections", m.storage.collections, 16);
    raw.forEach((item, index) => {
      const p = `/storage/collections/${index}`;
      if (!isObject(item)) return c.error(p, "Expected an object.");
      exactKeys(c, p, item, ["name", "schemaPath", "schemaVersion"], ["indexes"]);
      if (item.indexes != null) {
        const fields = list(c,p+"/indexes",item.indexes,8);
        if (!v2 || !fields.length || fields.some(x => typeof x !== "string" || !FIELD.test(x))) c.error(p,"Invalid 1.2 index.");
        unique(c,p,fields.map(String),"Index");
      }
      if (identifier(c, `${p}/name`, item.name)) collections.add(item.name as string);
      if (typeof item.schemaPath !== "string" || item.schemaPath.length > 180 || !SCHEMA_PATH.test(item.schemaPath)) {
        c.error(`${p}/schemaPath`, 'Use a lowercase path such as "schemas/note.json".');
      }
      if (!Number.isInteger(item.schemaVersion) || (item.schemaVersion as number) < 1 || (item.schemaVersion as number) > 2147483647) {
        c.error(`${p}/schemaVersion`, "Use a positive integer.");
      }
    });
    unique(c, "/storage/collections", raw.filter(isObject).map((x) => String(x.name)), "Collection");
  }
  const wantsStorageScope = scopes.has("storage:read") || scopes.has("storage:write");
  if (collections.size > 0 && !wantsStorageScope) c.error("/permissions/scopes", "Declared collections need the storage:read scope.");
  if (collections.size === 0 && wantsStorageScope) c.error("/storage/collections", "Storage scopes require at least one declared collection.");
  if (scopes.has("storage:write") && !scopes.has("storage:read")) c.warn("/permissions/scopes", "storage:write is normally paired with storage:read.");

  // Modules
  const moduleIds = new Set<string>();
  const moduleTypes = new Map<string, string>();
  const modules = list(c, "/modules", m.modules, 16);
  modules.forEach((item, index) => {
    const p = `/modules/${index}`;
    if (!isObject(item)) return c.error(p, "Expected an object.");
    exactKeys(c, p, item, sandbox ? ["id", "type", "title"] : ["id", "type", "title", "entry"]);
    if (identifier(c, `${p}/id`, item.id)) {
      moduleIds.add(item.id as string);
      moduleTypes.set(item.id as string, String(item.type));
    }
    if (item.type !== "workspace.page" && item.type !== "project.tab") c.error(`${p}/type`, 'Use "workspace.page" or "project.tab".');
    text(c, `${p}/title`, item.title, 80);
    if (!sandbox && (typeof item.entry !== "string" || item.entry.length > 180 || !UI_PATH.test(item.entry))) {
      c.error(`${p}/entry`, 'Use a lowercase path such as "ui/notes.json".');
    }
    if (item.type === "project.tab" && !scopes.has("projects:read")) {
      c.error(`${p}/type`, "Project tabs require the projects:read scope.");
    }
  });
  unique(c, "/modules", modules.filter(isObject).map((x) => String(x.id)), "Module");

  let actions = false;
  // Tools
  const tools = list(c, "/tools", m.tools, 16);
  tools.forEach((item, index) => {
    const p = `/tools/${index}`;
    if (!isObject(item)) return c.error(p, "Expected an object.");
    exactKeys(c, p, item, ["id", "title", "description"], ["operation"]);
    identifier(c, `${p}/id`, item.id);
    text(c, `${p}/title`, item.title, 80);
    text(c, `${p}/description`, item.description, 400);
    if (!scopes.has("tools:discover")) c.error(p, "Tools require the tools:discover scope.");
    if (item.operation != null) {
      if (!isObject(item.operation)) return c.error(`${p}/operation`, "Expected an object.");
      if (item.operation.type === "action.v1" || item.operation.type === "planner.v1") {
        actions = true;
        const op = item.operation;
        const schemas = op.type === "planner.v1" ? ["inputSchema","outputSchema"] : [];
        exactKeys(c,p,op,["type","moduleId","collections","allow",...schemas]);
        for (const field of schemas) {
          const schema = op[field];
          if (!isObject(schema) || schema.additionalProperties !== false || checkCollectionSchema(schema).length)
            c.error(p,"Tool schemas must be closed objects in the supported schema profile.");
        }
        const names = list(c,p,op.collections,8), allow = list(c,p,op.allow,5);
        unique(c,p,names.map(String),"Action collection");
        unique(c,p,allow.map(String),"Action primitive");
        if (!v2 || !sandbox || typeof op.moduleId !== "string" || !moduleIds.has(op.moduleId) ||
            !names.length || !allow.length || names.some(n => typeof n !== "string" || !collections.has(n)) ||
            allow.some(a => typeof a !== "string" || !["get","query","create","replace","remove"].includes(a) ||
              (!["get","query"].includes(a) && !scopes.has("storage:write")))) c.error(p,"Invalid 1.2 action or missing write consent.");
      } else {
      exactKeys(c, `${p}/operation`, item.operation, ["type", "collection"]);
      if (item.operation.type !== "storage.count") c.error(`${p}/operation/type`, 'Only "storage.count" is supported.');
      if (typeof item.operation.collection !== "string" || !collections.has(item.operation.collection)) {
        c.error(`${p}/operation/collection`, "Reference a collection declared in storage.collections.");
      }
      }
      for (const needed of ["tools:invoke", "storage:read"]) {
        if (!scopes.has(needed)) c.error(`${p}/operation`, `Tool operations require the ${needed} scope.`);
      }
    }
  });
  unique(c, "/tools", tools.filter(isObject).map((x) => String(x.id)), "Tool");
  // Core requires scopes and declarations to match in both directions.
  if (tools.length === 0 && scopes.has("tools:discover")) c.error("/permissions/scopes", "tools:discover requires at least one tool.");
  const operations = tools.filter((t) => isObject(t) && t.operation != null).length;
  if (operations === 0 && scopes.has("tools:invoke")) c.error("/permissions/scopes", "tools:invoke requires a tool with an operation.");

  const isolated = tools.some(t => isObject(t) && isObject(t.operation) && t.operation.type === "planner.v1");
  if (isolated !== scopes.has("tools:execute")) c.error("/tools","Isolated tools require matching tools:execute consent.");
  if (isolated && sandbox && isObject(m.runtime) && m.runtime.entry === "app/tools.js") c.error("/runtime", "Planner and UI must be separate.");
  if (actions !== scopes.has("actions:invoke")) c.error("/tools","Actions require matching actions:invoke consent.");
  // Knowledge providers
  const providers = list(c, "/knowledgeProviders", m.knowledgeProviders, 16);
  providers.forEach((item, index) => {
    const p = `/knowledgeProviders/${index}`;
    if (!isObject(item)) return c.error(p, "Expected an object.");
    exactKeys(c, p, item, ["id", "title", "collection"], ["retrieval"]);
    identifier(c, `${p}/id`, item.id);
    text(c, `${p}/title`, item.title, 80);
    if (typeof item.collection !== "string" || !collections.has(item.collection)) {
      c.error(`${p}/collection`, "Reference a collection declared in storage.collections.");
    }
    for (const needed of ["knowledge:read", "storage:read"]) {
      if (!scopes.has(needed)) c.error(p, `Knowledge providers require the ${needed} scope.`);
    }
    if (item.retrieval != null) {
      const r = item.retrieval;
      if (!isObject(r)) return c.error(`${p}/retrieval`, "Expected an object.");
      exactKeys(c, `${p}/retrieval`, r, ["version", "kind", "moduleId", "titleField", "textField"], ["listItemField", "eligibleField"]);
      if (r.version !== 1) c.error(`${p}/retrieval/version`, "Only version 1 is supported.");
      if (r.kind !== "storage.collection") c.error(`${p}/retrieval/kind`, 'Only "storage.collection" is supported.');
      if (typeof r.moduleId !== "string" || !moduleIds.has(r.moduleId)) c.error(`${p}/retrieval/moduleId`, "Reference a declared module.");
      for (const key of ["titleField", "textField", "listItemField", "eligibleField"]) {
        const v = r[key];
        if (v != null && (typeof v !== "string" || !FIELD.test(v))) c.error(`${p}/retrieval/${key}`, "Use a valid record field name.");
      }
      if (!scopes.has("intelligence:read")) c.error(`${p}/retrieval`, "Retrieval requires the intelligence:read scope.");
    }
  });
  unique(c, "/knowledgeProviders", providers.filter(isObject).map((x) => String(x.id)), "Knowledge provider");
  if (providers.length === 0 && scopes.has("knowledge:read")) c.error("/permissions/scopes", "knowledge:read requires a knowledge provider.");
  const retrievals = providers.filter((p) => isObject(p) && p.retrieval != null).length;
  if (retrievals === 0 && scopes.has("intelligence:read")) c.error("/permissions/scopes", "intelligence:read requires a provider with retrieval.");

  // Elements (VEP v1)
  const elements = list(c, "/elements", m.elements, 8);
  elements.forEach((item, index) => {
    const p = `/elements/${index}`;
    if (!isObject(item)) return c.error(p, "Expected an object.");
    exactKeys(c, p, item, ["version", "moduleId", "collection", "type", "primitive", "titleField"],["parentCollection","publishedField","ports"]);
    if ((item.publishedField != null || item.ports != null || item.parentCollection != null) && !(sandbox && v2)) c.error(p,"Requires a 1.2 sandbox.");
    if (item.publishedField != null && (typeof item.publishedField !== "string" || !FIELD.test(item.publishedField))) c.error(p,"Invalid publication flag.");
    if (item.parentCollection != null && (!item.publishedField || !elements.some(e => isObject(e) && e.moduleId===item.moduleId &&
        e.collection===item.parentCollection && !e.publishedField && !e.parentCollection))) c.error(p,"Invalid parent.");
    if (item.ports != null) {
      const ports = list(c,p,item.ports,4);
      unique(c,p,ports.map(String),"Port");
      if (ports.some(x=>typeof x !== "string" || !["references_record","references_task","references_calendar","references_competition"].includes(x))) c.error(p,"Invalid port.");
    }
    if (item.version !== 1) c.error(`${p}/version`, "Only version 1 is supported.");
    if (typeof item.moduleId !== "string" || !moduleIds.has(item.moduleId)) c.error(`${p}/moduleId`, "Reference a declared module.");
    if (typeof item.collection !== "string" || !collections.has(item.collection)) c.error(`${p}/collection`, "Reference a declared collection.");
    identifier(c, `${p}/type`, item.type);
    if (!(ELEMENT_PRIMITIVES as readonly string[]).includes(item.primitive as string)) {
      c.error(`${p}/primitive`, `Use one of: ${ELEMENT_PRIMITIVES.join(", ")}.`);
    }
    if (typeof item.titleField !== "string" || !FIELD.test(item.titleField)) c.error(`${p}/titleField`, "Use a valid record field name.");
    if (!scopes.has("storage:read")) c.error(p, "Elements require the storage:read scope.");
  });
  const elementObjects = elements.filter(isObject);
  if (!sandbox || !v2) unique(c, "/elements", elementObjects.map((e) => String(e.moduleId)), "Element module");
  // One mapping per storage partition: Core partitions records by surface (workspace or project) and collection.
  unique(c, "/elements", elementObjects.map((e) => `${moduleTypes.get(String(e.moduleId))}/${String(e.collection)}`), "Element partition (module type and collection)");
  for (const [index, e] of elementObjects.entries()) {
    if (moduleTypes.get(String(e.moduleId)) === "project.tab" && !scopes.has("projects:read")) {
      c.error(`/elements/${index}`, "Elements on project tabs require the projects:read scope.");
    }
  }
  if (elements.length > 0 && !scopes.has("lattice:read")) c.error("/permissions/scopes", "Declaring elements requires the lattice:read scope.");
  if (elements.length === 0 && scopes.has("lattice:read")) c.error("/elements", "The lattice:read scope requires at least one element mapping.");
  if (elements.length === 0 && collections.size > 0) {
    c.warn(
      "/elements",
      "No element mappings. Your records will not appear in Lattice or other VOID features. Map each user-facing collection with an element (recommended).",
    );
  }

  if (modules.length === 0 && tools.length === 0 && providers.length === 0) {
    c.error("/modules", "Declare at least one module, tool or knowledge provider.");
  }
  if (sandbox && modules.length === 0) c.error("/modules", "A sandbox app needs at least one module to render.");

  const ok = c.errors.length === 0;
  return { ok, errors: c.errors, warnings: c.warnings, ...(ok ? { manifest: m as unknown as AppManifest } : {}) };
}

/** Returns the package paths a manifest requires, so tools can pack exactly those files. */
export function packagePaths(manifest: AppManifest): string[] {
  const paths = new Set<string>();
  for (const mod of manifest.modules) if ("entry" in mod) paths.add(mod.entry);
  for (const collection of manifest.storage.collections) paths.add(collection.schemaPath);
  if (manifest.runtime.type === "sandbox") {
    paths.add(manifest.runtime.entry);
    if (manifest.tools?.some(t => t.operation?.type === "planner.v1")) paths.add("app/tools.js");
    if (manifest.runtime.styles) paths.add(manifest.runtime.styles);
  }
  return [...paths].sort();
}
