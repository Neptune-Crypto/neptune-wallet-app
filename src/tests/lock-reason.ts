import reducer, { checkAuthPassword, lockWallet } from "@/store/auth/auth-slice";
import assert from "node:assert";
import test from "node:test";

test("a lock and its reason last until the wallet is unlocked", () => {
  const atStart = reducer(
    undefined,
    checkAuthPassword.fulfilled({ hasPassword: true, hasAuth: false }, "", undefined)
  );
  assert.strictEqual(atStart.data.lock, undefined);

  const byHand = reducer(undefined, lockWallet.fulfilled(undefined, "", undefined));
  assert.deepStrictEqual(byHand.data.lock, {});

  const idle = reducer(undefined, lockWallet.fulfilled(undefined, "", { idleMinutes: 10 }));
  assert.deepStrictEqual(idle.data.lock, { idleMinutes: 10 });

  for (const locked of [byHand, idle]) {
    const open = reducer(
      locked,
      checkAuthPassword.fulfilled({ hasPassword: true, hasAuth: true }, "", undefined)
    );
    assert.strictEqual(open.data.lock, undefined);
  }
});
