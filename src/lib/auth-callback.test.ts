import { describe, test } from "node:test";
import { strict as assert } from "node:assert";

import {
  authCallbackErrorMessage,
  cleanAuthCallbackUrl,
  hasAuthCode,
  hasRecoveryVerifier,
  isRecoveryUrl,
  readAuthCallbackError,
} from "./auth-callback";

describe("password recovery detection", () => {
  test("detects type=recovery in the hash (implicit links)", () => {
    assert.equal(isRecoveryUrl("", "#access_token=abc&expires_in=3600&type=recovery"), true);
  });
  test("detects type=recovery in the query string (PKCE links)", () => {
    assert.equal(isRecoveryUrl("?code=abc&type=recovery", ""), true);
    assert.equal(isRecoveryUrl("?type=Recovery", ""), true);
  });
  test("does not treat sign-in or confirmation returns as recovery", () => {
    assert.equal(isRecoveryUrl("?code=abc", ""), false);
    assert.equal(isRecoveryUrl("?redirect=%2Faccount", "#access_token=abc&type=signup"), false);
    assert.equal(isRecoveryUrl("", ""), false);
  });
  test("detects a PKCE recovery from the stored code verifier", () => {
    assert.equal(hasAuthCode("?code=abc"), true);
    assert.equal(hasAuthCode("?redirect=%2Fcart"), false);
    const legacy: Array<[string, string]> = [["sb-abc-auth-token-code-verifier", "verifier123/recovery"]];
    assert.equal(hasRecoveryVerifier(legacy), true);
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-code-verifier", "verifier123"]]), false);
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token", "verifier123/recovery"]]), false);
  });
  test("with a flow id, checks only that flow's verifier slot", () => {
    const entries: Array<[string, string]> = [
      ["sb-abc-auth-token-flow-f1-code-verifier", "v1/recovery"],
      ["sb-abc-auth-token-flow-f2-code-verifier", "v2"],
      ["sb-abc-auth-token-code-verifier", "v2"],
    ];
    assert.equal(hasRecoveryVerifier(entries, "f1"), true);
    assert.equal(hasRecoveryVerifier(entries, "f2"), false);
    assert.equal(hasRecoveryVerifier(entries), false);
  });
  test("the flow index entry is never read as a verifier", () => {
    assert.equal(hasRecoveryVerifier([["sb-abc-auth-token-flows-code-verifier", "[\"a/recovery\"]"]]), false);
  });
});

describe("OAuth callback errors", () => {
  test("reads an error from the query string", () => {
    const err = readAuthCallbackError("?error=access_denied&error_description=User+cancelled", "");
    assert.deepEqual(err, { error: "access_denied", code: null, description: "User cancelled" });
  });
  test("reads an error from the hash", () => {
    const err = readAuthCallbackError("", "#error=server_error&error_code=unexpected_failure&error_description=Oops");
    assert.equal(err?.error, "server_error");
    assert.equal(err?.code, "unexpected_failure");
  });
  test("returns null when there is no error", () => {
    assert.equal(readAuthCallbackError("?code=abc&redirect=%2Faccount", ""), null);
    assert.equal(readAuthCallbackError("", ""), null);
  });
  test("cancelled Google sign-in gets a clear message", () => {
    const msg = authCallbackErrorMessage({ error: "access_denied", code: null, description: "User cancelled" });
    assert.match(msg, /cancelled/);
    assert.match(msg, /email and password/);
  });
  test("expired links and unknown errors get friendly messages without raw provider text", () => {
    assert.match(authCallbackErrorMessage({ error: "access_denied", code: "otp_expired", description: "Email link is invalid or has expired" }), /expired/);
    const unknown = authCallbackErrorMessage({ error: "weird", code: null, description: "<script>raw</script>" });
    assert.doesNotMatch(unknown, /script|raw/);
    assert.match(unknown, /try again/i);
  });
  test("clears error params from query and hash but keeps redirect", () => {
    assert.equal(
      cleanAuthCallbackUrl("https://mtdgc.com/auth?redirect=%2Fcheckout&error=access_denied&error_description=User+cancelled"),
      "/auth?redirect=%2Fcheckout",
    );
    assert.equal(cleanAuthCallbackUrl("https://mtdgc.com/auth#error=access_denied&error_description=x"), "/auth");
    assert.equal(cleanAuthCallbackUrl("https://mtdgc.com/auth?redirect=%2Fcart"), null);
  });
});
