/**
 * Minimal `bun:test` compatibility shim on top of Node's built-in `node:test` + `node:assert/strict`.
 * Only used for local verification on machines without Bun; never imported by product code.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

export { test };

export function expect(actual) {
  return {
    toBe(expected) {
      assert.strictEqual(actual, expected);
    },
    toEqual(expected) {
      assert.deepStrictEqual(actual, expected);
    },
    toHaveLength(expected) {
      assert.strictEqual(actual?.length, expected);
    },
    toBeInstanceOf(expected) {
      assert.ok(actual instanceof expected, `Expected value to be instance of ${expected?.name ?? expected}, got ${actual?.constructor?.name}`);
    },
    toBeTruthy() {
      assert.ok(actual);
    },
    toBeFalsy() {
      assert.ok(!actual);
    },
    toBeDefined() {
      assert.notStrictEqual(actual, undefined);
    },
    toBeUndefined() {
      assert.strictEqual(actual, undefined);
    },
    toContain(item) {
      assert.ok(actual != null && typeof actual.includes === "function" && actual.includes(item), `Expected value to contain ${String(item)}`);
    },
    toThrow(expected) {
      assert.equal(typeof actual, "function", "toThrow expects a function");
      assert.throws(actual, (err) => {
        if (expected === undefined) return true;
        if (typeof expected === "string") {
          const msg = err instanceof Error ? err.message : String(err);
          assert.ok(msg.includes(expected), `Expected error message "${msg}" to include "${expected}"`);
          return true;
        }
        if (typeof expected === "function") {
          assert.ok(err instanceof expected, `Expected error to be instance of ${expected.name}`);
          return true;
        }
        return true;
      });
    },
  };
}

const bunTestShim = { test, expect };
export default bunTestShim;
