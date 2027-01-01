/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * CommonJS variant of bun:test shim (used when tsx transpiles .ts tests to CJS `require("bun:test")`).
 */
const assert = require("node:assert/strict");
const { test } = require("node:test");

function expect(actual) {
  return {
    toBe(expected) {
      assert.strictEqual(actual, expected);
    },
    toEqual(expected) {
      assert.deepStrictEqual(actual, expected);
    },
    toHaveLength(expected) {
      assert.strictEqual(actual && actual.length, expected);
    },
    toBeInstanceOf(expected) {
      assert.ok(actual instanceof expected, `Expected value to be instance of ${expected && expected.name}, got ${actual && actual.constructor && actual.constructor.name}`);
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
      assert.ok(actual != null && typeof actual.includes === "function" && actual.includes(item));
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

module.exports = { test, expect };
