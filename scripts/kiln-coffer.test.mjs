import test from "node:test";
import assert from "node:assert/strict";
import { cofferPricing, cofferSignup, cofferAct } from "./kiln-coffer.mjs";

test("coffer pricing is the live door", async () => {
  const view = await cofferPricing();
  assert.equal(view.ok, true);
  assert.equal(view.door, "https://coffer.pocketnova.app");
  assert.equal(view.pricing.freeRequestsPerMonth, 10000);
  assert.equal(view.walletTypes.includes("agent"), true);
  assert.equal(view.walletTypes.includes("nested"), true);
});

test("a seat seals the coffer key and does not store it in the index", async () => {
  const handle = `cf${process.pid}`.slice(0, 24);
  const secret = "seat-secret-for-coffer";
  const fetchImpl = async (url, opts) => {
    assert.equal(String(url).endsWith("/v1/signup"), true);
    assert.equal(opts.method, "POST");
    return {
      ok: true,
      status: 201,
      json: async () => ({ account_id: "acc_test", api_key: "sk_wal_test_once" }),
    };
  };
  const opened = await cofferSignup({ handle, name: "Kiln seat", secret, fetchImpl });
  assert.equal(opened.ok, true);
  assert.equal(opened.api_key, "sk_wal_test_once");
  const again = await cofferSignup({ handle, secret, fetchImpl: async () => { throw new Error("should not sign up twice"); } });
  assert.equal(again.already, true);
  const wallets = await cofferAct({
    handle,
    secret,
    op: "wallets",
    fetchImpl: async (url, opts) => {
      assert.match(opts.headers.authorization, /^Bearer sk_wal_test_once$/);
      assert.equal(String(url).endsWith("/v1/wallets"), true);
      return { ok: true, status: 200, text: async () => JSON.stringify({ wallets: [], total: 0 }) };
    },
  });
  assert.equal(wallets.ok, true);
  assert.equal(wallets.data.total, 0);
});
