import { LinkReading } from "@/commands/payment-link";
import { QR_MAX_SIDE, fitSize, isSecretKey, lumaOf, qrEntry } from "@/utils/qr-image";
import assert from "node:assert/strict";
import test from "node:test";

test("a payment link is kept as it is, in either case", () => {
  assert.deepEqual(qrEntry("neptunecash:nolgam1abc?amount=2"), {
    link: "neptunecash:nolgam1abc?amount=2",
  });
  assert.deepEqual(qrEntry("NEPTUNECASH:NOLGAM1ABC?amount=2\n"), {
    link: "NEPTUNECASH:NOLGAM1ABC?amount=2",
  });
});

test("an address in capitals is the same address", () => {
  assert.deepEqual(qrEntry("NOLGAM1ABC"), { address: "nolgam1abc" });
  assert.deepEqual(qrEntry(" nolgam1abc "), { address: "nolgam1abc" });
});

test("this wallet's older codes give their address", () => {
  assert.deepEqual(qrEntry("NPT:NOLGAM1ABC"), { address: "nolgam1abc" });
  assert.deepEqual(qrEntry("npt:nechm1xyz"), { address: "nechm1xyz" });
});

test("an address from a code is checked as a link's address", async () => {
  const asked: string[] = [];
  const read = async (link: string): Promise<LinkReading> => {
    asked.push(link);
    return link.includes("nsymk")
      ? { kind: "refused", secret: true, reason: "A secret key." }
      : link.includes("nolgat")
        ? { kind: "refused", secret: false, reason: "Another network." }
        : {
            kind: "request",
            address: "nolgam1abc",
            keyType: "Generation",
            network: "Mainnet",
            amount: null,
            label: null,
            message: null,
          };
  };
  assert.equal(await isSecretKey("nsymkm1abc", read), true);
  assert.equal(await isSecretKey("nolgat1abc", read), false);
  assert.equal(await isSecretKey("nolgam1abc", read), false);
  assert.deepEqual(asked, [
    "neptunecash:nsymkm1abc",
    "neptunecash:nolgat1abc",
    "neptunecash:nolgam1abc",
  ]);
});

test("other text is left for the address check to refuse", () => {
  assert.deepEqual(qrEntry("https://example.com/Pay"), { address: "https://example.com/Pay" });
});

test("large images are scaled down to fit, keeping their shape", () => {
  assert.deepEqual(fitSize(1038, 1038), { width: 1038, height: 1038 });
  assert.deepEqual(fitSize(7680, 4320), { width: QR_MAX_SIDE, height: 2304 });
  assert.deepEqual(fitSize(10, 20000), { width: 2, height: QR_MAX_SIDE });
});

test("grey levels follow brightness", () => {
  const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255]);
  assert.deepEqual([...lumaOf(rgba)], [0, 255, 76, 149]);
});
