import test from "node:test";
import assert from "node:assert/strict";
import {
  HappyShrimpError,
  createHappyShrimpClient,
  type HappyShrimpConfig,
} from "./happyshrimp";

const CONFIG: HappyShrimpConfig = { apiKey: "test-api-key", workspaceId: "ws-test" };

function makeJsonFetch(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
) {
  const urls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    urls.push(String(input));
    const payload = typeof body === "string" ? body : JSON.stringify(body);
    return new Response(payload, {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  }) as typeof fetch;
  return { fetchImpl, urls };
}

test("HTTP 503 body with output.task_id exposes rescued providerTaskId and requestId on error", async () => {
  const { fetchImpl, urls } = makeJsonFetch(503, {
    code: "ServiceUnavailable",
    message: "upstream temporarily busy",
    request_id: "req-503-body-1",
    output: { task_id: "task-rescued-503", task_status: "PENDING" },
  });
  const client = createHappyShrimpClient(CONFIG, fetchImpl);

  await assert.rejects(
    () => client.createTask({ prompt: "雨夜电子", makeInstrumental: true }),
    (error: unknown) => {
      assert.ok(error instanceof HappyShrimpError);
      assert.equal(error.code, "provider_unavailable");
      assert.equal(error.httpStatus, 503);
      assert.equal(error.providerTaskId, "task-rescued-503");
      assert.equal(error.requestId, "req-503-body-1");
      assert.equal(error.message, "upstream temporarily busy");
      return true;
    }
  );
  assert.equal(urls.length, 1);
});

test("HTTP 502 body with top-level task_id and request_id is also extracted", async () => {
  const { fetchImpl } = makeJsonFetch(502, {
    code: "BadGateway",
    message: "gateway accepted task before failing",
    task_id: "task-top-level-502",
    request_id: "req-502-top",
  });
  const client = createHappyShrimpClient(CONFIG, fetchImpl);

  await assert.rejects(
    () => client.createTask({ prompt: "纯音乐", makeInstrumental: true }),
    (error: unknown) => {
      assert.ok(error instanceof HappyShrimpError);
      assert.equal(error.providerTaskId, "task-top-level-502");
      assert.equal(error.requestId, "req-502-top");
      return true;
    }
  );
});

test("HTTP 503 non-JSON body falls back to x-request-id header and yields no taskId", async () => {
  const { fetchImpl } = makeJsonFetch(503, "<html>503 Service Unavailable</html>", {
    "x-request-id": "req-from-header-1",
  });
  const client = createHappyShrimpClient(CONFIG, fetchImpl);

  await assert.rejects(
    () => client.createTask({ prompt: "纯音乐", makeInstrumental: true }),
    (error: unknown) => {
      assert.ok(error instanceof HappyShrimpError);
      assert.equal(error.code, "provider_unavailable");
      assert.equal(error.providerTaskId, undefined);
      assert.equal(error.requestId, "req-from-header-1");
      return true;
    }
  );
});

test("oversized or blank task_id and oversized request_id are rejected safely", async () => {
  const { fetchImpl } = makeJsonFetch(503, {
    code: "ServiceUnavailable",
    message: "busy",
    request_id: "r".repeat(200),
    output: { task_id: "t".repeat(150) },
  });
  const client = createHappyShrimpClient(CONFIG, fetchImpl);

  await assert.rejects(
    () => client.createTask({ prompt: "纯音乐", makeInstrumental: true }),
    (error: unknown) => {
      assert.ok(error instanceof HappyShrimpError);
      assert.equal(error.providerTaskId, undefined, "task_id longer than column limit must be dropped");
      assert.equal(error.requestId, undefined, "oversized request_id must not pollute logs");
      return true;
    }
  );
});

test("HTTP 5xx without task_id but with request_id keeps requestId only", async () => {
  const { fetchImpl } = makeJsonFetch(504, {
    code: "GatewayTimeout",
    message: "gateway timeout",
    request_id: "req-504-only",
  });
  const client = createHappyShrimpClient(CONFIG, fetchImpl);

  await assert.rejects(
    () => client.createTask({ prompt: "纯音乐", makeInstrumental: true }),
    (error: unknown) => {
      assert.ok(error instanceof HappyShrimpError);
      assert.equal(error.providerTaskId, undefined);
      assert.equal(error.requestId, "req-504-only");
      return true;
    }
  );
});

test("normal 2xx create response is unaffected", async () => {
  const { fetchImpl } = makeJsonFetch(200, {
    output: { task_id: "task-normal-1", task_status: "PENDING" },
    request_id: "req-ok-1",
  });
  const client = createHappyShrimpClient(CONFIG, fetchImpl);
  const result = await client.createTask({ prompt: "纯音乐", makeInstrumental: true });
  assert.equal(result.taskId, "task-normal-1");
  assert.equal(result.status, "PENDING");
  assert.equal(result.requestId, "req-ok-1");
});
