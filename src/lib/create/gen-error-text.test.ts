import test from "node:test";
import assert from "node:assert/strict";
import zh from "@/i18n/locales/zh-CN.json";
import en from "@/i18n/locales/en-US.json";
import {
  GEN_ERROR_LOCALE_KEYS,
  resolveGenerationErrorText,
} from "./gen-error-text";

function makeT(locale: "zh" | "en" = "zh") {
  const root = (locale === "zh" ? zh : en) as Record<string, unknown>;
  return (key: string, opts?: Record<string, unknown>): string => {
    let cur: unknown = root;
    for (const part of key.split(".")) {
      if (!cur || typeof cur !== "object") return key;
      cur = (cur as Record<string, unknown>)[part];
    }
    if (typeof cur !== "string") return key;
    let out = cur;
    if (opts) {
      for (const [k, v] of Object.entries(opts)) {
        out = out.split(`{{${k}}}`).join(String(v));
      }
    }
    return out;
  };
}

test("GEN_ERROR_LOCALE_KEYS stays in exact sync with zh-CN and en-US create.genError", () => {
  const zhKeys = Object.keys(zh.create.genError).sort();
  const enKeys = Object.keys(en.create.genError).sort();
  assert.deepEqual([...GEN_ERROR_LOCALE_KEYS].sort(), zhKeys);
  assert.deepEqual(zhKeys, enKeys);
});

test("429 concurrent inflight cap (too_many_active_jobs) is NOT misreported as daily quota exhausted", () => {
  const t = makeT("zh");
  const concurrent = resolveGenerationErrorText(t, { code: "too_many_active_jobs", status: 429 });
  const daily = resolveGenerationErrorText(t, { code: "daily_limit_reached", status: 429 });
  assert.equal(concurrent, zh.create.genError.too_many_active_jobs);
  assert.equal(daily, zh.create.genError.daily_limit_reached);
  assert.notEqual(concurrent, daily);
});

test("circuit breaker, insufficient balance and provider errors resolve to Chinese copy", () => {
  const t = makeT("zh");
  assert.equal(
    resolveGenerationErrorText(t, { code: "provider_circuit_open", status: 503 }),
    zh.create.genError.provider_circuit_open
  );
  // job-level failure path (POST returned 201 with job.status='failed', code on job)
  assert.equal(
    resolveGenerationErrorText(t, { code: "provider_circuit_open" }),
    zh.create.genError.provider_circuit_open
  );
  assert.equal(
    resolveGenerationErrorText(t, { code: "insufficient_balance" }),
    zh.create.genError.insufficient_balance
  );
  assert.equal(
    resolveGenerationErrorText(t, { code: "provider_failed" }),
    zh.create.genError.provider_failed
  );
});

test("finalize (audio storage / download) transient and exhausted failures resolve precisely", () => {
  const t = makeT("zh");
  for (const code of [
    "AUDIO_STORAGE_FAILED",
    "AUDIO_STORAGE_FAILED_EXHAUSTED",
    "AUDIO_DOWNLOAD_FAILED",
    "AUDIO_DOWNLOAD_FAILED_EXHAUSTED",
    "AUDIO_MISSING",
    "AUDIO_DURATION_OUT_OF_RANGE",
    "WAIT_TIMEOUT",
  ]) {
    assert.equal(resolveGenerationErrorText(t, { code }), (zh.create.genError as Record<string, string>)[code], code);
  }
});

test("custom lyrics validation and publish codes resolve to specific Chinese messages", () => {
  const t = makeT("zh");
  for (const code of [
    "custom_lyrics_instrumental",
    "custom_lyrics_empty",
    "custom_lyrics_too_long",
    "custom_lyrics_prompt_too_long",
    "lyrics_required",
  ]) {
    const msg = resolveGenerationErrorText(t, { code, status: 400 });
    assert.equal(msg, (zh.create.genError as Record<string, string>)[code], code);
  }
});

test("abandon / cancel limits and uncertain codes interpolate limits without leaving {{placeholders}}", () => {
  const t = makeT("zh");
  const uncertain = resolveGenerationErrorText(t, { code: "PROVIDER_CREATE_UNCERTAIN" }, { abandonLimit: 5 });
  assert.ok(uncertain.includes("5"), uncertain);
  assert.ok(!uncertain.includes("{{"), uncertain);

  const submitInterrupted = resolveGenerationErrorText(t, { code: "PROVIDER_SUBMIT_INTERRUPTED" }, { abandonLimit: 4 });
  assert.ok(submitInterrupted.includes("4"));
  assert.ok(!submitInterrupted.includes("{{"));

  const abandonLimit = resolveGenerationErrorText(t, { code: "abandon_limit_reached" }, { abandonLimit: 6 });
  assert.ok(abandonLimit.includes("6"));
  assert.ok(!abandonLimit.includes("{{"));

  const cancelLimit = resolveGenerationErrorText(t, { code: "cancel_limit_reached" }, { cancelLimit: 7 });
  assert.ok(cancelLimit.includes("7"));
  assert.ok(!cancelLimit.includes("{{"));
});

test("never leaks raw English backend message; unknown codes fall back to localized copy", () => {
  const t = makeT("zh");
  const unknown = resolveGenerationErrorText(t, {
    code: "some_unmapped_vendor_code",
    status: 502,
  });
  assert.equal(unknown, zh.create.genFailedToast);
  assert.ok(!/[A-Za-z]{4,}/.test(unknown.replace("AI", "")), unknown);

  const unknown429 = resolveGenerationErrorText(t, { code: undefined, status: 429 });
  assert.equal(unknown429, zh.create.genError.rate_limited);

  const te = makeT("en");
  assert.equal(
    resolveGenerationErrorText(te, { code: "provider_circuit_open" }),
    en.create.genError.provider_circuit_open
  );
});

test("provider-native error codes map via aliases to sensible localized keys", () => {
  const t = makeT("zh");
  assert.equal(resolveGenerationErrorText(t, { code: "provider_error" }), zh.create.genError.provider_failed);
  assert.equal(resolveGenerationErrorText(t, { code: "invalid_response" }), zh.create.genError.provider_unavailable);
  assert.equal(resolveGenerationErrorText(t, { code: "poll_failed" }), zh.create.genError.poll_failed);
  assert.equal(resolveGenerationErrorText(t, { code: "network_error" }), zh.create.genError.network_error);
});
