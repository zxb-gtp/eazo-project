import test from "node:test";
import assert from "node:assert/strict";
import {
  HappyShrimpConfigError,
  getHappyShrimpConfig,
  isHappyShrimpDevGateBlocked,
  type HappyShrimpEnv,
} from "./happyshrimp";

const baseEnv: HappyShrimpEnv = {
  DASHSCOPE_API_KEY: "test-key",
  HAPPYSHRIMP_WORKSPACE_ID: "ws-test123",
};

function assertDisabled(env: HappyShrimpEnv, reason: RegExp) {
  try {
    getHappyShrimpConfig(env);
    assert.fail("expected config error");
  } catch (error) {
    assert.ok(error instanceof HappyShrimpConfigError);
    assert.equal(error.code, "disabled");
    assert.match(error.message, reason);
  }
}

test("paid calls are blocked by default in development", () => {
  const env = { ...baseEnv, NODE_ENV: "development" };
  assert.equal(isHappyShrimpDevGateBlocked(env), true);
  assertDisabled(env, /HAPPYSHRIMP_ALLOW_DEV_CALLS/);
});

test("preview mock blocks paid calls even when NODE_ENV is not development", () => {
  const env = { ...baseEnv, EAZO_LOCAL_PREVIEW_MOCK: "1" };
  assert.equal(isHappyShrimpDevGateBlocked(env), true);
  assertDisabled(env, /HAPPYSHRIMP_ALLOW_DEV_CALLS/);
});

test("explicit opt-in re-enables provider config in development", () => {
  const env = { ...baseEnv, NODE_ENV: "development", HAPPYSHRIMP_ALLOW_DEV_CALLS: "1" };
  assert.equal(isHappyShrimpDevGateBlocked(env), false);
  assert.deepEqual(getHappyShrimpConfig(env), {
    apiKey: "test-key",
    workspaceId: "ws-test123",
  });
});

test("production, test and bare script environments are not dev-gated", () => {
  for (const NODE_ENV of ["production", "test", undefined]) {
    const env: HappyShrimpEnv = { ...baseEnv, NODE_ENV };
    assert.equal(isHappyShrimpDevGateBlocked(env), false);
    assert.deepEqual(getHappyShrimpConfig(env), {
      apiKey: "test-key",
      workspaceId: "ws-test123",
    });
  }
});

test("HAPPYSHRIMP_ENABLED=false still wins over the dev gate", () => {
  assertDisabled({ ...baseEnv, NODE_ENV: "production", HAPPYSHRIMP_ENABLED: "false" }, /HAPPYSHRIMP_ENABLED/);
});
