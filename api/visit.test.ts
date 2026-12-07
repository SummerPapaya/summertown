import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { visitorHash } from "./visit";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("visitorHash", () => {
  it("is keyed with the secret", async () => {
    const h = await visitorHash("203.0.113.7", "UA", "pepper");
    expect(h).toBe(sha("pepper|203.0.113.7|UA"));
    expect(h).not.toBe(sha("203.0.113.7|UA"));
    expect(h).not.toBe(await visitorHash("203.0.113.7", "UA", "other"));
  });

  it("is stable for the same visitor, so UV counting still works", async () => {
    expect(await visitorHash("203.0.113.7", "UA", "pepper")).toBe(
      await visitorHash("203.0.113.7", "UA", "pepper")
    );
  });

  it("falls back to the unsalted hash without a secret", async () => {
    const legacy = sha("203.0.113.7|UA");
    expect(await visitorHash("203.0.113.7", "UA")).toBe(legacy);
    expect(await visitorHash("203.0.113.7", "UA", "")).toBe(legacy);
    expect(await visitorHash("203.0.113.7", "UA", "  \n")).toBe(legacy);
  });
});
