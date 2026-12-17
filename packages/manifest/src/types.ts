export const SCOPES = [
  "workspaces:read",
  "projects:read",
  "storage:read",
  "storage:write",
  "tools:discover",
  "tools:invoke", "tools:execute",
  "knowledge:read",
  "intelligence:read",
  "lattice:read", "lattice:inspect", "lattice:write", "actions:invoke", "user:read",
] as const;
export type Scope = (typeof SCOPES)[number];

export const ELEMENT_PRIMITIVES = ["visual", "document", "entity", "dataset"] as const;
export type ElementPrimitive = (typeof ELEMENT_PRIMITIVES)[number];

export interface PlatformCompatibility {
  minimum: string;
  maximumExclusive: string;
}

/** Declarative modules point at a Core-rendered JSON descriptor. */
export interface DeclarativeModule {
  id: string;
  type: "workspace.page" | "project.tab";
  title: string;
  entry: string;
}

/** Sandbox modules are rendered by the app's own bundle, so they declare no entry. */
export interface SandboxModule {
  id: string;
  type: "workspace.page" | "project.tab";
  title: string;
}

export type Module = DeclarativeModule | SandboxModule;

export interface DeclarativeRuntime {
  type: "declarative";
}

export interface SandboxRuntime {
  type: "sandbox";
  /** Package path of the single bundled ES module, for example `app/main.js`. */
  entry: string;
  /** Optional package path of one bundled stylesheet, for example `app/main.css`. */
  styles?: string;
}

export type Runtime = DeclarativeRuntime | SandboxRuntime;

export interface Collection {
  name: string;
  indexes?: string[];
  schemaPath: string;
  schemaVersion: number;
}

export interface ToolContribution {
  id: string;
  title: string;
  description: string;
  operation?: {type:"planner.v1"; moduleId:string; collections:string[]; allow:("get"|"query"|"create"|"replace"|"remove")[]; inputSchema:Record<string,unknown>; outputSchema:Record<string,unknown>} | { type:"action.v1"; moduleId:string; collections:string[]; allow:("get"|"query"|"create"|"replace"|"remove")[] } | { type: "storage.count"; collection: string } | null;
}

export interface CollectionKnowledgeV1 {
  version: 1;
  kind: "storage.collection";
  moduleId: string;
  titleField: string;
  textField: string;
  listItemField?: string | null;
  eligibleField?: string | null;
}

export interface KnowledgeProvider {
  id: string;
  title: string;
  collection: string;
  retrieval?: CollectionKnowledgeV1 | null;
}

/** VOID Element Protocol v1 mapping. Lets Lattice and other Core features understand your records. */
export interface ElementProvider {
  version: 1;
  moduleId: string;
  collection: string;
  type: string;
  publishedField?: string;
  parentCollection?: string;
  ports?: ("references_task"|"references_calendar"|"references_competition"|"references_record")[];
  primitive: ElementPrimitive;
  titleField: string;
}

export interface AppManifest {
  manifestVersion: 1;
  id: string;
  publisher: string;
  namespace: string;
  name: string;
  description: string;
  version: string;
  platformApi: PlatformCompatibility;
  modules: Module[];
  tools?: ToolContribution[];
  knowledgeProviders?: KnowledgeProvider[];
  elements?: ElementProvider[];
  permissions: { scopes: Scope[] };
  storage: { quota?: {bytes:number; records:number}; collections: Collection[] };
  runtime: Runtime;
}

export interface Issue {
  /** JSON pointer style path, for example `/modules/0/id`. */
  path: string;
  message: string;
  severity: "error" | "warning";
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  manifest?: AppManifest;
}
