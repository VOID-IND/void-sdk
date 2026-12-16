import type { Issue } from "./types.js";

/** Mirrors the bounded JSON Schema profile that VOID Core enforces for extension storage. */
export const MAX_RECORD_BYTES = 16 * 1024;
export const MAX_SCHEMA_BYTES = 32 * 1024;
const DRAFT = "https://json-schema.org/draft/2020-12/schema";
const ALLOWED_KEYWORDS = new Set([
  "$schema", "title", "description", "type", "properties", "required", "additionalProperties",
  "items", "minItems", "maxItems", "minLength", "maxLength", "minimum", "maximum",
  "uniqueItems", "multipleOf", "exclusiveMaximum", "exclusiveMinimum", "enum", "const", "minProperties", "maxProperties",
]);
const TYPES = new Set(["string", "number", "integer", "boolean", "null", "object", "array"]);

type Node = Record<string, unknown>;
const isObject = (v: unknown): v is Node => v !== null && typeof v === "object" && !Array.isArray(v);
const scalar = (v: unknown) => v === null || ["string", "number", "boolean"].includes(typeof v);
const length = (s: string) => [...s].length;

/** Checks that a collection schema stays inside the supported profile. Returns problems, empty when valid. */
export function checkCollectionSchema(schema: unknown, path = "/schema"): Issue[] {
  const issues: Issue[] = [];
  const add = (p: string, message: string) => issues.push({ path: p, message, severity: "error" });
  let remaining = 256;
  if (!isObject(schema)) return [{ path, message: "A collection schema must be a JSON object.", severity: "error" }];
  if (new TextEncoder().encode(JSON.stringify(schema)).byteLength > MAX_SCHEMA_BYTES) add(path, "Schema exceeds 32 KiB.");
  if (schema.type !== "object") add(`${path}/type`, 'A collection schema must declare "type": "object" at its root.');

  const visit = (node: unknown, p: string, depth: number) => {
    remaining -= 1;
    if (!isObject(node) || depth > 12 || remaining < 0) return add(p, "Schema exceeds the supported structure (256 nodes, depth 12).");
    for (const key of Object.keys(node)) if (!ALLOWED_KEYWORDS.has(key)) add(`${p}/${key}`, `Unsupported keyword "${key}".`);
    if (node.$schema !== undefined && node.$schema !== DRAFT) add(`${p}/$schema`, `Use ${DRAFT}.`);
    if (node.uniqueItems !== undefined && typeof node.uniqueItems !== "boolean") add(p,"uniqueItems must be boolean.");
    for (const key of ["exclusiveMaximum","exclusiveMinimum"]) if (node[key] !== undefined && typeof node[key] !== "number") add(p,key+" must be numeric.");
    if (node.uniqueItems === true && (typeof node.maxItems !== "number" || node.maxItems>128 || !Number.isInteger(node.maxItems) || node.maxItems<0)) add(p,"uniqueItems requires maxItems <= 128.");
    if (node.multipleOf !== undefined && (typeof node.multipleOf !== "number" || !Number.isInteger(node.multipleOf) || node.multipleOf <= 0)) add(p,"Use a positive integer multiple.");
    if (node.type !== undefined) {
      const types = Array.isArray(node.type) ? node.type : [node.type];
      if (!types.every((t) => typeof t === "string" && TYPES.has(t))) add(`${p}/type`, "Unknown type.");
    }
    if (node.properties !== undefined) {
      if (!isObject(node.properties)) add(`${p}/properties`, "properties must be an object.");
      else for (const [k, child] of Object.entries(node.properties)) visit(child, `${p}/properties/${k}`, depth + 1);
    }
    if (node.items !== undefined) visit(node.items, `${p}/items`, depth + 1);
    if (node.additionalProperties !== undefined && typeof node.additionalProperties !== "boolean") {
      add(`${p}/additionalProperties`, "additionalProperties must be true or false.");
    }
    if (node.enum !== undefined && (!Array.isArray(node.enum) || node.enum.length > 64 || !node.enum.every(scalar))) {
      add(`${p}/enum`, "enum supports up to 64 scalar values.");
    }
    if (node.const !== undefined && !scalar(node.const)) add(`${p}/const`, "const must be a scalar value.");
    if (node.required !== undefined && (!Array.isArray(node.required) || !node.required.every((r) => typeof r === "string"))) {
      add(`${p}/required`, "required must be an array of property names.");
    }
  };
  visit(schema, path, 0);
  return issues;
}

function typeOf(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function check(schema: Node, value: unknown, path: string, out: string[]) {
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    if (!allowed.some((t) => t === actual || (t === "number" && actual === "integer"))) {
      out.push(`${path || "/"}: expected ${allowed.join(" or ")}, received ${actual}.`);
      return;
    }
  }
  if (schema.const !== undefined && value !== schema.const) out.push(`${path || "/"}: must equal ${JSON.stringify(schema.const)}.`);
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) out.push(`${path || "/"}: must be one of ${JSON.stringify(schema.enum)}.`);
  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && length(value) < schema.minLength) out.push(`${path}: shorter than ${schema.minLength}.`);
    if (typeof schema.maxLength === "number" && length(value) > schema.maxLength) out.push(`${path}: longer than ${schema.maxLength}.`);
  }
  if (typeof value === "number") {
    if (typeof schema.multipleOf==="number" && value % schema.multipleOf !== 0) out.push(path+": wrong multiple.");
    if (typeof schema.exclusiveMaximum==="number" && value>=schema.exclusiveMaximum) out.push(path+": too large.");
    if (typeof schema.exclusiveMinimum==="number" && value<=schema.exclusiveMinimum) out.push(path+": too small.");
    if (typeof schema.minimum === "number" && value < schema.minimum) out.push(`${path}: below ${schema.minimum}.`);
    if (typeof schema.maximum === "number" && value > schema.maximum) out.push(`${path}: above ${schema.maximum}.`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) out.push(`${path}: fewer than ${schema.minItems} items.`);
    if (schema.uniqueItems && new Set(value.map(v=>JSON.stringify(v, (_, x)=>isObject(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x))).size < value.length) out.push(path+": duplicate items.");
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) out.push(`${path}: more than ${schema.maxItems} items.`);
    if (isObject(schema.items)) value.forEach((item, i) => check(schema.items as Node, item, `${path}/${i}`, out));
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (typeof schema.minProperties === "number" && keys.length < schema.minProperties) out.push(`${path || "/"}: too few properties.`);
    if (typeof schema.maxProperties === "number" && keys.length > schema.maxProperties) out.push(`${path || "/"}: too many properties.`);
    for (const name of (schema.required as string[] | undefined) ?? []) {
      if (!Object.hasOwn(value, name)) out.push(`${path}/${name}: required.`);
    }
    const props = isObject(schema.properties) ? schema.properties : {};
    for (const [name, child] of Object.entries(value)) {
      if (isObject(props[name])) check(props[name] as Node, child, `${path}/${name}`, out);
      else if (schema.additionalProperties === false) out.push(`${path}/${name}: unknown property.`);
    }
  }
}

/** Validates a record against its collection schema the way Core does. Returns messages, empty when valid. */
export function validateRecord(schema: unknown, data: unknown): string[] {
  const out: string[] = [];
  if (!isObject(data)) return ["Record must be a JSON object."];
  if (JSON.stringify(data).replace(/[^\x20-\x7e]/g, "......").length > MAX_RECORD_BYTES) return ["Record exceeds the 16 KiB limit."];
  if (isObject(schema)) check(schema, data, "", out);
  return out;
}
