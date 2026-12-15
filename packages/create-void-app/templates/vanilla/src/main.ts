import { connect } from "@void-platform/sdk";
import { addTask, summary, type Task } from "./tasks";
import "./styles.css";

const root = document.getElementById("root")!;

async function start() {
  const app = await connect();
  const tasks = app.storage.collection<Task>("tasks");

  async function render() {
    const rows = [];
    for await (const row of tasks.all()) rows.push(row);
    root.replaceChildren(view(rows));
  }

  function view(rows: Awaited<ReturnType<typeof tasks.list>>["items"]) {
    const page = document.createElement("main");
    page.className = "page";
    const head = document.createElement("header");
    head.className = "head";
    head.innerHTML = "<h1></h1><span class='muted'></span>";
    head.querySelector("h1")!.textContent = app.context.app.id;
    head.querySelector("span")!.textContent = summary(rows);
    page.append(head);

    if (app.context.canWrite) {
      const form = document.createElement("form");
      form.className = "row";
      form.innerHTML = "<input placeholder='Add a task' aria-label='New task' maxlength='120'><button type='submit'>Add</button>";
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const input = form.querySelector("input")!;
        try {
          await addTask(tasks, input.value);
          await render();
        } catch (error) {
          await app.ui.toast((error as Error).message, "error");
        }
      });
      page.append(form);
    }

    const list = document.createElement("ul");
    list.className = "list";
    for (const row of rows) {
      const item = document.createElement("li");
      item.className = "item";
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = row.data.done;
      box.disabled = !app.context.canWrite;
      box.addEventListener("change", async () => {
        await tasks.replace(row.id, { ...row.data, done: box.checked });
        await render();
      });
      const text = document.createElement("span");
      text.textContent = row.data.title;
      if (row.data.done) text.className = "done";
      label.append(box, text);
      item.append(label);
      list.append(item);
    }
    page.append(list);
    return page;
  }

  app.on("records-changed", () => void render());
  await render();
}

start().catch((error: Error) => {
  root.textContent = error.message;
});
