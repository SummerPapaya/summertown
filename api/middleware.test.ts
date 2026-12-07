import { describe, expect, it } from "vitest";
import { adminProcedure, createRouter } from "./middleware";
import type { TrpcContext } from "./context";

const router = createRouter({ ping: adminProcedure.query(() => "ok") });

function call(adminToken: unknown, header?: string) {
  const headers = new Headers();
  if (header !== undefined) headers.set("x-admin-token", header);
  const ctx = {
    req: new Request("https://example.test/api/trpc/admin.ping", { headers }),
    resHeaders: new Headers(),
    env: { ADMIN_TOKEN: adminToken } as unknown as Env,
    executionCtx: {} as TrpcContext["executionCtx"],
    clientIp: "203.0.113.1",
  } satisfies TrpcContext;
  return router.createCaller(ctx).ping();
}

describe("adminProcedure", () => {
  it("accepts the right token, trimming both sides", async () => {
    await expect(call("tok-123", "tok-123")).resolves.toBe("ok");
    await expect(call("tok-123\n", "  tok-123 ")).resolves.toBe("ok");
  });

  it("rejects a wrong, partial or missing token", async () => {
    for (const header of ["tok-124", "tok-12", "tok-1234", "", undefined]) {
      await expect(call("tok-123", header)).rejects.toMatchObject({
        code: "UNAUTHORIZED",
        message: "Invalid admin token",
      });
    }
  });

  it("says so when the secret is not configured", async () => {
    for (const secret of [undefined, "", "  \n"]) {
      await expect(call(secret, "anything")).rejects.toMatchObject({
        code: "UNAUTHORIZED",
        message: expect.stringContaining("Admin token is not configured"),
      });
    }
  });
});
