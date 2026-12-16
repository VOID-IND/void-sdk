/**
 * VOID app bridge protocol v1.
 *
 * An app runs in an isolated frame with no network access. The host posts one `void-init`
 * message that transfers a MessagePort. Everything else travels over that port.
 */
export const PROTOCOL_VERSION = 1;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface RecordItem<T extends JsonObject = JsonObject> {
  id: string;
  revision?: number;
  schema_version: number;
  data: T;
  created_at: string;
  updated_at: string;
}

export interface RecordPage<T extends JsonObject = JsonObject> {
  items: RecordItem<T>[];
  next_cursor: string | null;
}

export interface HostLimits {
  /** Maximum serialized size of one record. */
  maxRecordBytes: number;
  /** Maximum `limit` for a list call. */
  maxListLimit: number;
  /** Maximum requests the host accepts at once. */
  maxConcurrent: number;
}

export const DEFAULT_LIMITS: HostLimits = { maxRecordBytes: 16 * 1024, maxListLimit: 50, maxConcurrent: 4 };

export type Theme = "dark" | "light";

export interface AppContext {
  capabilitiesVersion?: 2;
  params?: { record: string; element: string | null };
  user?: { id: string; displayName: string };
  protocol: typeof PROTOCOL_VERSION;
  app: { id: string; version: string };
  module: { id: string; type: "workspace.page" | "project.tab" };
  workspaceId: string;
  /** Set for `project.tab` modules. */
  projectId: string | null;
  /** True when the user can create, replace and remove records. */
  canWrite: boolean;
  theme: Theme;
  locale: string;
  /** True for `void dev` and dev sessions. Never true for a published release. */
  dev: boolean;
  limits: HostLimits;
}

export interface InitMessage {
  type: "void-init";
  protocol: typeof PROTOCOL_VERSION;
  context: AppContext;
}

/** Methods an app can call. */
export type Mutation =
  | { op: "create"; collection: string; data: JsonObject }
  | { op: "replace"; collection: string; id: string; revision: number; data: JsonObject }
  | { op: "remove"; collection: string; id: string; revision: number };
export type Batch = { op: "batch"; key: string; dryRun?: boolean; changes: Mutation[] };
export type BatchResult = {
  dryRun: boolean;
  changes: ({ id: string; revision: number } | { id: string; removed: true })[];
};
export type Query = {
  op: "query";
  collection: string;
  where?: Record<string, string | boolean | number>;
  sort?: "updated" | "-updated" | "id" | "-id";
  limit?: number;
  after?: string;
};
export type Usage = { bytes: number; records: number };
export type Quota = { used: Usage; limits: Usage };
export type Slot = "preferences" | "recovery";
export type Port =
  | "references_project"
  | "references_research"
  | "references_task"
  | "references_competition"
  | "references_calendar"
  | "references_record";
export type GraphRequest =
  | { op: "search"; query?: string; after?: string }
  | { op: "inspect"; id: string; after?: string }
  | { op: "navigate"; id: string }
  | { op: "change"; change: { source: string; port: Port; target: string | null; previous: string | null } };

export interface HostMethods {
  "storage.command": { params: Batch | Query | { op: "quota" }; result: Quota | RecordPage | BatchResult };
  "host.preferences": {
    params: { op: "get" | "clear"; slot: Slot } | { op: "set"; slot: Slot; value: JsonObject };
    result: { value: JsonObject | null };
  };
  "host.graph": { params: GraphRequest; result: JsonObject };
  "host.confirm": { params: { message: string }; result: boolean };
  "host.download": { params: { name: string; bytes: ArrayBuffer }; result: boolean };

  "storage.list": { params: { collection: string; after?: string; limit?: number }; result: RecordPage };
  "storage.get": { params: { collection: string; recordId: string }; result: RecordItem };
  "storage.create": { params: { collection: string; data: JsonObject }; result: RecordItem };
  "storage.replace": { params: { collection: string; recordId: string; data: JsonObject }; result: RecordItem };
  "storage.remove": { params: { collection: string; recordId: string }; result: null };
  "ui.setTitle": { params: { title: string }; result: null };
  "ui.toast": { params: { message: string; tone?: "info" | "success" | "error" }; result: null };
}
export type MethodName = keyof HostMethods;

/** Events the host can push to an app. */
export interface HostEvents {
  theme: { theme: Theme };
  context: { canWrite: boolean; projectId: string | null };
  /** Records changed elsewhere, for example in another tab. Re-read what you display. */
  "records-changed": { collection: string };
  /** The frame became visible or hidden. Hidden tabs stay mounted. */
  visibility: { visible: boolean };
}
export type EventName = keyof HostEvents;

export interface RequestMessage {
  type: "request";
  id: number;
  method: MethodName;
  params: unknown;
}

export type ResponseMessage =
  | { type: "response"; id: number; ok: true; value: unknown }
  | { type: "response"; id: number; ok: false; error: { code: ErrorCode; message: string } };

export interface EventMessage<N extends EventName = EventName> {
  type: "event";
  name: N;
  payload: HostEvents[N];
}

export type ErrorCode =
  | "conflict"
  | "bad_request"
  | "forbidden"
  | "not_found"
  | "limit_exceeded"
  | "revoked"
  | "unavailable"
  | "timeout"
  | "internal";

export class VoidError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "VoidError";
    this.code = code;
  }
}
