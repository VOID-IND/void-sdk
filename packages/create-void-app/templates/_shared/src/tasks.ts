import type { Collection } from "@void-platform/sdk";

export type Task = { title: string; done: boolean };

export const MAX_TITLE = 120;

/** Trims and validates a title. Returns null when it cannot be used. */
export function cleanTitle(input: string): string | null {
  const title = input.trim();
  return title.length > 0 && title.length <= MAX_TITLE ? title : null;
}

export async function addTask(tasks: Pick<Collection<Task>, "create">, input: string) {
  const title = cleanTitle(input);
  if (!title) throw new Error(`Enter a title of up to ${MAX_TITLE} characters.`);
  return tasks.create({ title, done: false });
}

export function summary(rows: Array<{ data: Task }>): string {
  const done = rows.filter((row) => row.data.done).length;
  return `${done} of ${rows.length} done`;
}
