import {
  createDependencySchema,
  createResourceSchema,
  formatCentsToUsd,
  parseUsdToCents,
  resourceIdSchema,
  resourceQuerySchema,
  updateResourceSchema,
} from "@infralens/shared";
import { describe, expect, it } from "vitest";

const VALID_BASE = {
  name: "payment-api",
  provider: "AWS",
  type: "EC2",
  environment: "PRODUCTION",
  region: "ap-south-1",
};

describe("resource shared Zod validation and USD cost utilities", () => {
  it("converts USD decimal strings to exact integer cents and back without float drift", () => {
    expect(parseUsdToCents("0")).toBe(0);
    expect(parseUsdToCents("0.00")).toBe(0);
    expect(parseUsdToCents("45.99")).toBe(4599);
    expect(parseUsdToCents("19.9")).toBe(1990);
    expect(parseUsdToCents("1250.01")).toBe(125001);

    expect(formatCentsToUsd(0)).toBe("0.00");
    expect(formatCentsToUsd(4599)).toBe("45.99");
    expect(formatCentsToUsd(1990)).toBe("19.90");
    expect(formatCentsToUsd(1999 + 10)).toBe("20.09");

    expect(() => parseUsdToCents("-1.00")).toThrow();
    expect(() => parseUsdToCents("45.999")).toThrow();
    expect(() => parseUsdToCents("abc")).toThrow();
  });

  it("validates createResourceSchema with defaults and rejects protected or invalid fields", () => {
    const valid = createResourceSchema.parse(VALID_BASE);
    expect(valid).toEqual({
      name: "payment-api",
      provider: "AWS",
      type: "EC2",
      environment: "PRODUCTION",
      region: "ap-south-1",
      status: "UNKNOWN",
      monthlyCostUsd: "0.00",
      tags: [],
      metadata: {},
    });

    expect(
      createResourceSchema.safeParse({
        ...VALID_BASE,
        ownerId: "65f1a2b3c4d5e6f7a8b9c0d1",
      }).success,
    ).toBe(false);

    expect(
      createResourceSchema.safeParse({
        ...VALID_BASE,
        monthlyCostUsd: "-5.00",
      }).success,
    ).toBe(false);

    expect(
      createResourceSchema.safeParse({
        ...VALID_BASE,
        monthlyCostUsd: "12.345",
      }).success,
    ).toBe(false);

    expect(
      createResourceSchema.safeParse({
        ...VALID_BASE,
        tags: ["api", "API"],
      }).success,
    ).toBe(false);

    expect(
      createResourceSchema.safeParse({
        ...VALID_BASE,
        tags: Array.from({ length: 11 }, (_, i) => `tag-${i}`),
      }).success,
    ).toBe(false);
  });

  it("rejects dangerous metadata keys, nested objects, and credential-like fields", () => {
    const protoPayload = JSON.parse('{"__proto__":"polluted"}') as Record<
      string,
      unknown
    >;

    for (const badMetadata of [
      protoPayload,
      { constructor: "x" },
      { $where: "1 === 1" },
      { "nested.key": "x" },
      { apiKey: "secret-key" },
      { dbPassword: "password123" },
      { aws_access_key_id: "AKIA..." },
      { nested: { deep: true } },
    ]) {
      const result = createResourceSchema.safeParse({
        ...VALID_BASE,
        metadata: badMetadata,
      });
      expect(result.success).toBe(false);
    }

    const okResult = createResourceSchema.safeParse({
      ...VALID_BASE,
      metadata: {
        instanceType: "t3.medium",
        multiAz: true,
        replicas: 3,
      },
    });
    expect(okResult.success).toBe(true);
  });

  it("validates partial updates and rejects empty or protected-field updates", () => {
    expect(updateResourceSchema.safeParse({}).success).toBe(false);
    expect(
      updateResourceSchema.safeParse({
        ownerId: "65f1a2b3c4d5e6f7a8b9c0d1",
      }).success,
    ).toBe(false);

    const partial = updateResourceSchema.parse({ status: "CRITICAL" });
    expect(partial).toEqual({ status: "CRITICAL" });
    expect("tags" in partial).toBe(false);
    expect("metadata" in partial).toBe(false);
  });

  it("validates resourceQuerySchema bounds and resourceIdSchema format", () => {
    const defaults = resourceQuerySchema.parse({});
    expect(defaults).toEqual({
      page: 1,
      limit: 10,
      sortBy: "createdAt",
      sortOrder: "desc",
    });

    expect(resourceQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(resourceQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(resourceQuerySchema.safeParse({ sortBy: "ownerId" }).success).toBe(false);
    expect(
      resourceQuerySchema.safeParse({ ownerId: "65f1a2b3c4d5e6f7a8b9c0d1" }).success,
    ).toBe(false);

    expect(resourceIdSchema.safeParse("65f1a2b3c4d5e6f7a8b9c0d1").success).toBe(true);
    expect(resourceIdSchema.parse("65F1A2B3C4D5E6F7A8B9C0D1")).toBe(
      "65f1a2b3c4d5e6f7a8b9c0d1",
    );
    expect(resourceIdSchema.parse("65f1A2b3C4d5E6f7a8B9c0D1")).toBe(
      "65f1a2b3c4d5e6f7a8b9c0d1",
    );
    expect(
      createDependencySchema.parse({ dependencyId: "65F1A2B3C4D5E6F7A8B9C0D2" }),
    ).toEqual({
      dependencyId: "65f1a2b3c4d5e6f7a8b9c0d2",
    });

    expect(resourceIdSchema.safeParse("bad-id").success).toBe(false);
    expect(resourceIdSchema.safeParse("65F1A2B3C4D5E6F7A8B9C0D1!").success).toBe(false);
  });
});
