import { useState, type FormEvent } from "react";
import { useCollection, useVoid } from "@void-platform/sdk/react";
import { addTask, summary, type Task } from "./tasks";

export function App() {
  const app = useVoid();
  const { items, loading, error, canWrite, create, replace, remove } = useCollection<Task>("tasks");
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await addTask({ create }, title);
      setTitle("");
      setProblem("");
    } catch (reason) {
      setProblem((reason as Error).message);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;
  if (error) return <p className="error">{error.message}</p>;

  return (
    <main className="page">
      <header className="head">
        <h1>{app.context.app.id}</h1>
        <span className="muted">{summary(items)}</span>
      </header>
      {canWrite && (
        <form onSubmit={submit} className="row">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" aria-label="New task" maxLength={120} />
          <button type="submit">Add</button>
        </form>
      )}
      {problem && <p className="error" role="alert">{problem}</p>}
      <ul className="list">
        {items.map((row) => (
          <li key={row.id} className="item">
            <label>
              <input
                type="checkbox"
                checked={row.data.done}
                disabled={!canWrite}
                onChange={() => void replace(row.id, { ...row.data, done: !row.data.done })}
              />
              <span className={row.data.done ? "done" : ""}>{row.data.title}</span>
            </label>
            {canWrite && <button className="ghost" onClick={() => void remove(row.id)} aria-label={`Delete ${row.data.title}`}>Delete</button>}
          </li>
        ))}
      </ul>
      {items.length === 0 && <p className="muted">No tasks yet.</p>}
    </main>
  );
}
