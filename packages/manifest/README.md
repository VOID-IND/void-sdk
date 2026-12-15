# @void-platform/manifest

Types, a JSON Schema and a validator for `void.manifest.json`. It also checks collection schemas and records against the rules [VOID](https://void-eua6-ten.vercel.app) Core enforces, so mistakes show up before you submit.

```ts
import { validateManifestText, checkCollectionSchema, validateRecord } from "@void-platform/manifest";

const result = validateManifestText(source);
if (!result.ok) console.error(result.errors);   // [{ path: "/modules/0/id", message, severity }]
console.warn(result.warnings);                  // for example, collections without Lattice elements
```

Editor support: point your editor at `node_modules/@void-platform/manifest/schema/manifest.schema.json`. Projects from `npm create void-app` already configure VS Code.

[Full guide](https://github.com/VOID-IND/void-sdk#readme)
