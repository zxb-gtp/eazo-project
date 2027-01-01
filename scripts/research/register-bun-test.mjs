import { register, createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// ESM `import ... from "bun:test"` path
register("./bun-test-loader.mjs", import.meta.url);

// CJS `require("bun:test")` path (tsx transpiles .ts to CJS when package.json has no "type":"module")
const require = createRequire(import.meta.url);
const Module = require("node:module");
const shimCjsPath = fileURLToPath(new URL("./bun-test-shim.cjs", import.meta.url));
const origResolveFilename = Module._resolveFilename;

Module._resolveFilename = function patchedResolveFilename(request, ...rest) {
  if (request === "bun:test") return shimCjsPath;
  return origResolveFilename.call(this, request, ...rest);
};
