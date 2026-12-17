import { describe, expect, it } from "vitest";
import { AppError } from "../../src/errors/AppError.js";

describe("AppError", () => {
  it("creates an Error instance with statusCode, code, name, and stack trace", () => {
    const error = new AppError(
      "Infrastructure resource not found",
      404,
      "RESOURCE_NOT_FOUND",
    );

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(AppError);
    expect(error.name).toBe("AppError");
    expect(error.message).toBe("Infrastructure resource not found");
    expect(error.statusCode).toBe(404);
    expect(error.code).toBe("RESOURCE_NOT_FOUND");
    expect(error.stack).toBeDefined();
    expect(error.stack).toContain("AppError");
  });
});
