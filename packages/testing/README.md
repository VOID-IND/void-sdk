# @void-platform/testing

An in-memory VOID host for unit tests. Records are validated against your collection schemas the same way [VOID](https://void-eua6-ten.vercel.app) Core validates them.

```ts
import { afterEach, expect, it } from "vitest";
import { createTestApp, type TestApp } from "@void-platform/testing";
import schema from "../schemas/task.json";

let t: TestApp;
afterEach(() => t.dispose());

it("stores a task", async () => {
  t = createTestApp({ collections: [{ name: "tasks", schema }], seed: { tasks: [{ title: "Seed", done: false }] } });
  const tasks = t.app.storage.collection("tasks");
  await tasks.create({ title: "New", done: false });
  expect(t.host.records("tasks")).toHaveLength(2);
});
```

`createMockHost` exposes the same handlers for custom setups. `host.setCanWrite(false)` tests read-only mode.

[Full guide](https://github.com/VOID-IND/void-sdk#readme)
