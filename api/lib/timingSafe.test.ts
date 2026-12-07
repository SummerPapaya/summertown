import { describe, expect, it } from "vitest";
import { timingSafeEqual } from "./timingSafe";

describe("timingSafeEqual", () => {
  it("is true for identical strings", async () => {
    expect(await timingSafeEqual("s3cret-token", "s3cret-token")).toBe(true);
    expect(await timingSafeEqual("", "")).toBe(true);
    expect(await timingSafeEqual("令牌", "令牌")).toBe(true);
  });

  it("is false for different strings of the same length", async () => {
    expect(await timingSafeEqual("s3cret-token", "s3cret-tokeN")).toBe(false);
    expect(await timingSafeEqual("aaaa", "baaa")).toBe(false);
  });

  it("is false for different lengths, including prefixes", async () => {
    expect(await timingSafeEqual("s3cret", "s3cret-token")).toBe(false);
    expect(await timingSafeEqual("s3cret-token", "")).toBe(false);
  });
});
