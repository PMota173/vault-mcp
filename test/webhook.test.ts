import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { verifySignature } from "../src/github";

describe("verifySignature", () => {
  const body = '{"ref":"refs/heads/main"}';
  const good = "sha256=" + createHmac("sha256", "s3cret").update(body).digest("hex");
  it("accepts GitHub's signature", async () => expect(await verifySignature("s3cret", body, good)).toBe(true));
  it("rejects wrong, missing or tampered", async () => {
    expect(await verifySignature("outro", body, good)).toBe(false);
    expect(await verifySignature("s3cret", body, null)).toBe(false);
    expect(await verifySignature("s3cret", body + " ", good)).toBe(false);
    expect(await verifySignature("", body, good)).toBe(false);
  });
});
