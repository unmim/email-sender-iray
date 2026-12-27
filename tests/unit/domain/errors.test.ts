import { describe, it, expect } from "vitest";
import {
  DomainError,
  ValidationError,
  AuthenticationError,
  AuthorizationError,
  NotFoundError,
  ConflictError,
  BusinessRuleError,
  PlanLimitError,
} from "@/domain/errors";

describe("DomainError", () => {
  it("sets message, code, statusCode, and name", () => {
    const error = new DomainError("boom", "SOME_CODE", 500);
    expect(error.message).toBe("boom");
    expect(error.code).toBe("SOME_CODE");
    expect(error.statusCode).toBe(500);
    expect(error.name).toBe("DomainError");
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(DomainError);
  });
});

describe("ValidationError", () => {
  it("uses VALIDATION_ERROR / 400 without field", () => {
    const error = new ValidationError("bad input");
    expect(error.message).toBe("bad input");
    expect(error.code).toBe("VALIDATION_ERROR");
    expect(error.statusCode).toBe(400);
    expect(error.name).toBe("ValidationError");
    expect(error.field).toBeUndefined();
    expect(error).toBeInstanceOf(DomainError);
  });

  it("captures optional field", () => {
    const error = new ValidationError("required", "email");
    expect(error.field).toBe("email");
  });
});

describe("AuthenticationError", () => {
  it("defaults message and uses AUTH_ERROR / 401", () => {
    const error = new AuthenticationError();
    expect(error.message).toBe("Not authenticated");
    expect(error.code).toBe("AUTH_ERROR");
    expect(error.statusCode).toBe(401);
    expect(error.name).toBe("AuthenticationError");
  });

  it("accepts custom message", () => {
    expect(new AuthenticationError("Session expired").message).toBe("Session expired");
  });
});

describe("AuthorizationError", () => {
  it("defaults message and uses FORBIDDEN / 403", () => {
    const error = new AuthorizationError();
    expect(error.message).toBe("Insufficient permissions");
    expect(error.code).toBe("FORBIDDEN");
    expect(error.statusCode).toBe(403);
    expect(error.name).toBe("AuthorizationError");
  });

  it("accepts custom message", () => {
    expect(new AuthorizationError("Admin only").message).toBe("Admin only");
  });
});

describe("NotFoundError", () => {
  it("builds message without id", () => {
    const error = new NotFoundError("API Key");
    expect(error.message).toBe("API Key not found");
    expect(error.code).toBe("NOT_FOUND");
    expect(error.statusCode).toBe(404);
    expect(error.resource).toBe("API Key");
    expect(error.name).toBe("NotFoundError");
  });

  it("builds message with id", () => {
    const error = new NotFoundError("Provider", "ep_1");
    expect(error.message).toBe("Provider with id 'ep_1' not found");
    expect(error.resource).toBe("Provider");
  });
});

describe("ConflictError", () => {
  it("uses CONFLICT / 409", () => {
    const error = new ConflictError("already exists");
    expect(error.message).toBe("already exists");
    expect(error.code).toBe("CONFLICT");
    expect(error.statusCode).toBe(409);
    expect(error.name).toBe("ConflictError");
  });
});

describe("BusinessRuleError", () => {
  it("defaults to BUSINESS_RULE_ERROR / 422", () => {
    const error = new BusinessRuleError("cannot do that");
    expect(error.code).toBe("BUSINESS_RULE_ERROR");
    expect(error.statusCode).toBe(422);
    expect(error.name).toBe("BusinessRuleError");
  });

  it("accepts custom code", () => {
    const error = new BusinessRuleError("blocked", "SUPPRESSED_RECIPIENT");
    expect(error.code).toBe("SUPPRESSED_RECIPIENT");
    expect(error.statusCode).toBe(422);
  });
});

describe("PlanLimitError", () => {
  it("uses PLAN_LIMIT_REACHED / 402 and stores limitKey", () => {
    const error = new PlanLimitError("too many providers", "providers");
    expect(error.message).toBe("too many providers");
    expect(error.code).toBe("PLAN_LIMIT_REACHED");
    expect(error.statusCode).toBe(402);
    expect(error.limitKey).toBe("providers");
    expect(error.name).toBe("PlanLimitError");
    expect(error).toBeInstanceOf(DomainError);
  });
});
