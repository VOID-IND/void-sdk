import { afterEach, describe, expect, it } from "vitest";
import { createTestApp, type TestApp } from "@void-platform/testing";
import schema from "../schemas/task.json";
import { addTask, cleanTitle, summary, type Task } from "./tasks";

let current: TestApp | undefined;
afterEach(() => current?.dispose());

function setup() {
  current = createTestApp({ collections: [{ name: "tasks", schema }] });
  return current.app.storage.collection<Task>("tasks");
}

describe("tasks", () => {
  it("adds a task that satisfies the collection schema", async () => {
    const tasks = setup();
    const row = await addTask(tasks, "  Write docs  ");
    expect(row.data).toEqual({ title: "Write docs", done: false });
  });

  it("rejects empty and oversized titles", async () => {
    const tasks = setup();
    await expect(addTask(tasks, "   ")).rejects.toThrow();
    expect(cleanTitle("x".repeat(121))).toBeNull();
  });

  it("summarises progress", () => {
    expect(summary([{ data: { title: "a", done: true } }, { data: { title: "b", done: false } }])).toBe("1 of 2 done");
  });
});
