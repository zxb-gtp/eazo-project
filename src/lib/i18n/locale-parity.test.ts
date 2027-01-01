import assert from "node:assert/strict";
import test from "node:test";
import zhCN from "../../i18n/locales/zh-CN.json";
import enUS from "../../i18n/locales/en-US.json";

function keyPaths(obj: unknown, prefix = ""): string[] {
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return [prefix];
  return Object.entries(obj as Record<string, unknown>).flatMap(([key, value]) =>
    keyPaths(value, prefix ? `${prefix}.${key}` : key)
  );
}

function getLeaf(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => {
    if (o && typeof o === "object" && !Array.isArray(o)) return (o as Record<string, unknown>)[k];
    return undefined;
  }, obj);
}

function varsOf(text: string): string[] {
  return [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
}

test("en-US and zh-CN locale files expose identical key sets", () => {
  const zhKeys = new Set(keyPaths(zhCN));
  const enKeys = new Set(keyPaths(enUS));
  const missingInEn = [...zhKeys].filter((k) => !enKeys.has(k));
  const missingInZh = [...enKeys].filter((k) => !zhKeys.has(k));
  assert.deepEqual(missingInEn, [], `keys only in zh-CN: ${missingInEn.join(", ")}`);
  assert.deepEqual(missingInZh, [], `keys only in en-US: ${missingInZh.join(", ")}`);
});

test("every locale leaf is a non-empty string (no tuple arrays or nested blobs)", () => {
  for (const path of keyPaths(zhCN)) {
    const val = getLeaf(zhCN, path);
    assert.equal(typeof val, "string", `zh-CN leaf at ${path} must be a string`);
    assert.ok((val as string).trim().length > 0, `empty zh-CN translation at ${path}`);
    const enVal = getLeaf(enUS, path);
    assert.equal(typeof enVal, "string", `en-US leaf at ${path} must be a string`);
    assert.ok((enVal as string).trim().length > 0, `empty en-US translation at ${path}`);
  }
});

test("every locale key uses matching i18next interpolation variables in zh-CN and en-US", () => {
  for (const path of keyPaths(zhCN)) {
    const zv = getLeaf(zhCN, path) as string;
    const ev = getLeaf(enUS, path) as string;
    assert.deepEqual(varsOf(zv), varsOf(ev), `interpolation mismatch at ${path}`);
  }
});
