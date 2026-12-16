import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkCollectionSchema, validateRecord } from "../src/index.js";

const note = JSON.parse(
  readFileSync(join(import.meta.dirname, "schemas/note.json"), "utf8"),
);

describe("collection schema profile", () => {
  it("accepts Core's own note schema", () => {
    expect(checkCollectionSchema(note)).toEqual([]);
  });
  it("rejects unsupported keywords, non-object roots and object const", () => {
    expect(checkCollectionSchema({ type: "object", pattern: "x" }).length).toBe(1);
    expect(checkCollectionSchema({ type: "array" }).length).toBe(1);
    expect(checkCollectionSchema({ type: "object", properties: { a: { const: { x: 1 } } } }).length).toBe(1);
    expect(checkCollectionSchema({ type: "object", additionalProperties: { type: "string" } }).length).toBe(1);
  });
});

describe("record validation", () => {
  const ok = { title: "A", body: "", lane: "ideas" };
  it("accepts a valid record", () => expect(validateRecord(note, ok)).toEqual([]));
  it("rejects missing, unknown and mistyped fields", () => {
    expect(validateRecord(note, { title: "A" }).join()).toContain("required");
    expect(validateRecord(note, { ...ok, extra: 1 }).join()).toContain("unknown property");
    expect(validateRecord(note, { ...ok, title: 5 }).join()).toContain("expected string");
  });
  it("enforces enum and length rules", () => {
    expect(validateRecord(note, { ...ok, lane: "nope" }).join()).toContain("one of");
    expect(validateRecord(note, { ...ok, title: "" }).join()).toContain("shorter");
    expect(validateRecord(note, { ...ok, title: "x".repeat(101) }).join()).toContain("longer");
  });
  it("rejects records over 16 KiB", () => {
    expect(validateRecord({ type: "object" }, { a: "x".repeat(17000) })[0]).toContain("16 KiB");
  });
});

it("validates extended constraints and the escaped storage budget",()=>{
  const schema={type:"object",properties:{ids:{type:"array",uniqueItems:true,maxItems:6,
    items:{type:"integer",multipleOf:2,exclusiveMinimum:0}}}};
  expect(checkCollectionSchema(schema)).toEqual([]);
  expect(validateRecord(schema,{ids:[2,4]})).toEqual([]);
  for (const ids of [[0],[2,2],[3]]) expect(validateRecord(schema,{ids})).not.toEqual([]);
  expect(validateRecord(schema,{title:"🪐".repeat(1500)})).not.toEqual([]);
});
