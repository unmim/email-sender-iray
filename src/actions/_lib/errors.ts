import { DomainError } from "@/domain/errors";
import { isForeignKeyConstraintViolation, isUniqueConstraintViolation } from "@/lib/db/errors";

export class ActionError extends DomainError {
  public readonly limitKey?: string;

  constructor(message: string, code: string, statusCode: number, limitKey?: string) {
    super(message, code, statusCode);
    this.name = "ActionError";
    this.limitKey = limitKey;
  }
}

export { isForeignKeyConstraintViolation, isUniqueConstraintViolation };
