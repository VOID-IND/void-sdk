# @void-platform/testing

An in-memory VOID host for unit tests. Records are checked against your collection schemas like VOID does.

```ts
import { createTestApp } from "@void-platform/testing";
const { app, dispose } = createTestApp({ collections: [{ name: "notes", schema }] });
```
