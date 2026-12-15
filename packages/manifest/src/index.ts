export * from "./types.js";
export {
  MAX_MANIFEST_BYTES,
  RESERVED_NAMESPACES,
  SANDBOX_MIN_PLATFORM_API,
  compareVersions,
  findDuplicateKey,
  packagePaths,
  validateManifest,
  validateManifestText,
  type ValidateOptions,
} from "./validate.js";

export { MAX_RECORD_BYTES, MAX_SCHEMA_BYTES, checkCollectionSchema, validateRecord } from "./schema.js";

import type { AppManifest } from "./types.js";

/** Identity helper that gives editors full type checking when a manifest is authored in TypeScript. */
export function defineManifest<T extends AppManifest>(manifest: T): T {
  return manifest;
}
