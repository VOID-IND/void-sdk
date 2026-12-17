import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findDuplicateKey, packagePaths, validateManifest, validateManifestText } from "../src/index.js";

const dir = join(import.meta.dirname, "fixtures");

describe("manifests accepted by VOID Core", () => {
  for (const file of readdirSync(dir)) {
    it(`accepts ${file}`, () => {
      const result = validateManifestText(readFileSync(join(dir, file), "utf8"));
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
    });
  }
});

function sandbox(overrides: Record<string, unknown> = {}) {
  return {
    manifestVersion: 1,
    id: "acme.tasks",
    publisher: "acme",
    namespace: "acme",
    name: "Acme Tasks",
    description: "Task list.",
    version: "0.1.0",
    platformApi: { minimum: "1.1.0", maximumExclusive: "2.0.0" },
    modules: [{ id: "main", type: "workspace.page", title: "Tasks" }],
    permissions: { scopes: ["storage:read", "storage:write", "lattice:read"] },
    storage: { collections: [{ name: "tasks", schemaPath: "schemas/task.json", schemaVersion: 1 }] },
    elements: [{ version: 1, moduleId: "main", collection: "tasks", type: "task", primitive: "entity", titleField: "title" }],
    runtime: { type: "sandbox", entry: "app/main.js", styles: "app/main.css" },
    ...overrides,
  };
}

describe("sandbox runtime", () => {
  it("accepts a complete sandbox app", () => {
    const result = validateManifest(sandbox());
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("lists the files to pack", () => {
    const { manifest } = validateManifest(sandbox());
    expect(packagePaths(manifest!)).toEqual(["app/main.css", "app/main.js", "schemas/task.json"]);
  });

  it("requires a platform API that can host it", () => {
    const result = validateManifest(sandbox({ platformApi: { minimum: "1.0.0", maximumExclusive: "2.0.0" } }));
    expect(result.errors.map((e) => e.path)).toContain("/platformApi/minimum");
  });

  it("rejects module entries, which belong to declarative apps", () => {
    const result = validateManifest(sandbox({ modules: [{ id: "main", type: "workspace.page", title: "T", entry: "ui/a.json" }] }));
    expect(result.errors.map((e) => e.path)).toContain("/modules/0/entry");
  });

  it("rejects entries outside app/", () => {
    const result = validateManifest(sandbox({ runtime: { type: "sandbox", entry: "src/main.js" } }));
    expect(result.errors.map((e) => e.path)).toContain("/runtime/entry");
  });
});

describe("elements are recommended, not required", () => {
  it("warns when collections have no element mapping", () => {
    const result = validateManifest(
      sandbox({ elements: undefined, permissions: { scopes: ["storage:read", "storage:write"] } }),
    );
    expect(result.ok).toBe(true);
    expect(result.warnings.map((w) => w.path)).toContain("/elements");
  });

  it("requires lattice:read when elements are declared", () => {
    const result = validateManifest(sandbox({ permissions: { scopes: ["storage:read"] } }));
    expect(result.errors.map((e) => e.message).join(" ")).toContain("lattice:read");
  });

  it("rejects elements that point at unknown collections", () => {
    const bad = [{ version: 1, moduleId: "main", collection: "nope", type: "task", primitive: "entity", titleField: "title" }];
    expect(validateManifest(sandbox({ elements: bad })).errors.map((e) => e.path)).toContain("/elements/0/collection");
  });
});

describe("identity and permissions", () => {
  it("rejects reserved namespaces", () => {
    const result = validateManifest(sandbox({ id: "void.tasks", namespace: "void" }));
    expect(result.errors.map((e) => e.path)).toContain("/namespace");
  });

  it("requires the id to start with the namespace", () => {
    expect(validateManifest(sandbox({ id: "other.tasks" })).ok).toBe(false);
  });

  it("rejects unknown fields and unknown scopes", () => {
    const result = validateManifest(sandbox({ extra: 1, permissions: { scopes: ["admin:all"] } }));
    expect(result.errors.map((e) => e.path)).toEqual(expect.arrayContaining(["/extra", "/permissions/scopes/0"]));
  });

  it("requires projects:read for project tabs", () => {
    const result = validateManifest(sandbox({ modules: [{ id: "tab", type: "project.tab", title: "Tab" }] }));
    expect(result.errors.map((e) => e.path)).toContain("/modules/0/type");
  });

  it("checks the target host version", () => {
    const result = validateManifest(sandbox(), { platformApiVersion: "2.1.0" });
    expect(result.errors.map((e) => e.path)).toContain("/platformApi");
  });
});

describe("text handling", () => {
  it("detects duplicate keys that JSON.parse would hide", () => {
    expect(findDuplicateKey('{"a":1,"b":{"c":1,"c":2}}')).toBe("/b/c");
    expect(findDuplicateKey('{"a":[{"x":1},{"x":2}]}')).toBeNull();
    const result = validateManifestText('{"manifestVersion":1,"manifestVersion":1}');
    expect(result.errors[0]?.message).toContain("Duplicate");
  });

  it("rejects manifests above 64 KiB", () => {
    const result = validateManifestText(JSON.stringify({ pad: "x".repeat(70 * 1024) }));
    expect(result.errors[0]?.message).toContain("64 KiB");
  });
});

describe("rules shared with VOID Core", () => {
  it("rejects scopes without the matching declaration", () => {
    for (const scope of ["tools:discover", "tools:invoke", "knowledge:read", "intelligence:read"]) {
      const result = validateManifest(sandbox({ permissions: { scopes: ["storage:read", "storage:write", "lattice:read", scope] } }));
      expect(result.errors.map((e) => e.message).join(" ")).toContain(scope);
    }
  });

  it("allows one element per module and per storage partition", () => {
    const element = { version: 1, moduleId: "main", collection: "tasks", type: "task", primitive: "entity", titleField: "title" };
    expect(validateManifest(sandbox({ elements: [element, { ...element, type: "other" }] })).ok).toBe(false);
    const twoPages = sandbox({
      modules: [{ id: "main", type: "workspace.page", title: "A" }, { id: "second", type: "workspace.page", title: "B" }],
      elements: [element, { ...element, moduleId: "second" }],
    });
    expect(validateManifest(twoPages).errors.map((e) => e.message).join(" ")).toContain("partition");
  });
});

it("checks 1.2 consent, quotas, indexes and child mappings",()=>{
  const base=sandbox();
  const m=sandbox({
    platformApi:{minimum:"1.2.0",maximumExclusive:"2.0.0"},
    permissions:{scopes:[...base.permissions.scopes,"tools:discover","tools:invoke","actions:invoke","lattice:inspect","lattice:write","user:read"]},
    tools:[{id:"save",title:"Save",description:"Save tasks.",operation:{type:"action.v1",moduleId:"main",collections:["tasks"],allow:["replace"]}}],
    storage:{quota:{records:4000,bytes:8000000},collections:[{...base.storage.collections[0],indexes:["done"]},
      {name:"children",schemaPath:"schemas/children.json",schemaVersion:1}]},
    elements:[...base.elements,{...base.elements[0],type:"child",collection:"children",publishedField:"show",parentCollection:"tasks",ports:["references_record"]}]
  });
  expect(validateManifest(m).errors).toEqual([]);
  expect(validateManifest({...m,permissions:base.permissions}).ok).toBe(false);
  expect(validateManifest({...m,platformApi:base.platformApi}).ok).toBe(false);
  expect(validateManifest({...m,storage:{...m.storage,quota:{records:10001,bytes:16384}}}).ok).toBe(false);
});

it("requires matching execution consent and a dedicated planner member",()=>{
  const schema={type:"object",additionalProperties:false,properties:{}};
  const operation={type:"planner.v1",moduleId:"main",allow:["create"],collections:["tasks"],inputSchema:schema,outputSchema:schema};
  const m=sandbox({platformApi:{minimum:"1.2.0",maximumExclusive:"2.0.0"},
    tools:[{id:"add",title:"Add",description:"Create a task",operation}]});
  m.permissions.scopes.push("tools:invoke","tools:discover","actions:invoke");
  expect(validateManifest(m).errors.length).toBeGreaterThan(0);
  m.permissions.scopes.push("tools:execute");
  const checked=validateManifest(m);
  expect(checked.errors).toEqual([]);
  expect(packagePaths(checked.manifest!)).toContain("app/tools.js");
  operation.inputSchema.additionalProperties=true;
  expect(validateManifest(m).errors.length).toBeGreaterThan(0);
});
