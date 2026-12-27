/**
 * Domain-level error types.
 *
 * These replace the generic ActionError with typed errors that carry
 * semantic meaning. The presentation layer maps them to HTTP responses.
 */

export class DomainError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(message: string, code: string, statusCode: number) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class ValidationError extends DomainError {
  public readonly field?: string;

  constructor(message: string, field?: string) {
    super(message, "VALIDATION_ERROR", 400);
    this.name = "ValidationError";
    this.field = field;
  }
}

export class AuthenticationError extends DomainError {
  constructor(message = "Not authenticated") {
    super(message, "AUTH_ERROR", 401);
    this.name = "AuthenticationError";
  }
}

export class AuthorizationError extends DomainError {
  constructor(message = "Insufficient permissions") {
    super(message, "FORBIDDEN", 403);
    this.name = "AuthorizationError";
  }
}

export class NotFoundError extends DomainError {
  public readonly resource: string;

  constructor(resource: string, id?: string) {
    const msg = id ? `${resource} with id '${id}' not found` : `${resource} not found`;
    super(msg, "NOT_FOUND", 404);
    this.name = "NotFoundError";
    this.resource = resource;
  }
}

export class ConflictError extends DomainError {
  constructor(message: string) {
    super(message, "CONFLICT", 409);
    this.name = "ConflictError";
  }
}

export class BusinessRuleError extends DomainError {
  constructor(message: string, code = "BUSINESS_RULE_ERROR") {
    super(message, code, 422);
    this.name = "BusinessRuleError";
  }
}

export class PlanLimitError extends DomainError {
  public readonly limitKey: string;

  constructor(message: string, limitKey: string) {
    super(message, "PLAN_LIMIT_REACHED", 402);
    this.name = "PlanLimitError";
    this.limitKey = limitKey;
  }
}

export class CronValidationError extends DomainError {
  constructor(message: string) {
    super(message, "CRON_VALIDATION_ERROR", 400);
    this.name = "CronValidationError";
  }
}
