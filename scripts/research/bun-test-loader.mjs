import { pathToFileURL } from "node:url";

const shimUrl = pathToFileURL(new URL("./bun-test-shim.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "bun:test") {
    return { url: shimUrl, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
