import type { JsonObject, Mutation, Query, RecordItem, RecordPage } from "./protocol.js";

/** ids[i] is reserved by Core for the create at changes[i]. Never choose record UUIDs. */
export interface PlannerContext<Input = JsonObject> {
  tool: string;
  input: Input;
  now: string;
  workspaceId: string;
  ids: string[];
  reads: (RecordItem | RecordPage)[];
}
export type PlannerResult<Output = JsonObject> =
  | { reads: ({op:"get"; collection:string; id:string} | (Query & {op:"query"}))[] }
  | { conflict: true }
  | { changes: Mutation[]; output: Output };
export type Planner<Input = JsonObject, Output = JsonObject> = (ctx: PlannerContext<Input>) => PlannerResult<Output>;
