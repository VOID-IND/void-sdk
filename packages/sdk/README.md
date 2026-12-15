# @void-platform/sdk

The runtime client for [VOID](https://void-eua6-ten.vercel.app) apps. Apps run in an isolated frame with no network access and reach VOID only through this SDK. VOID checks permissions and validates records on every call.

```ts
import { connect } from "@void-platform/sdk";

const app = await connect();
const tasks = app.storage.collection<{ title: string; done: boolean }>("tasks");
await tasks.create({ title: "Ship it", done: false });
for await (const task of tasks.all()) console.log(task.data.title);

app.on("records-changed", ({ collection }) => { /* re-read */ });
await app.ui.toast("Saved", "success");
```

## React

```tsx
import { VoidProvider, useCollection, useVoid } from "@void-platform/sdk/react";

function Tasks() {
  const { items, create, canWrite } = useCollection<{ title: string; done: boolean }>("tasks");
  return <button disabled={!canWrite} onClick={() => create({ title: "New", done: false })}>{items.length} tasks</button>;
}

export default () => <VoidProvider><Tasks /></VoidProvider>;
```

## Context

`app.context` holds the app, the module (`workspace.page` or `project.tab`), `workspaceId`, `projectId`, `canWrite`, `theme`, `locale`, `dev` and `limits`. Style apps with the `--void-*` CSS variables so they follow the VOID theme.

`@void-platform/sdk/host` is for hosts (VOID Core and `void dev`), not for apps.

[Full guide](https://github.com/VOID-IND/void-sdk#readme) · [Host contract](https://github.com/VOID-IND/void-sdk/blob/main/docs/HOST_SPEC.md)
