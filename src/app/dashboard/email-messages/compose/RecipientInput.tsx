"use client";

import { useMemo, useId } from "react";
import { Textarea } from "@/components/ui";
import { EMAIL_REGEX, MAX_RECIPIENTS, parseRecipients } from "./send-validation";

interface RecipientInputProps {
  value: string;
  onChange: (value: string) => void;
}

export function RecipientInput({ value, onChange }: RecipientInputProps) {
  const recipients = useMemo(() => parseRecipients(value), [value]);
  const textareaId = useId();
  const invalidRecipients = recipients.filter((email) => !EMAIL_REGEX.test(email));
  const overLimit = recipients.length > MAX_RECIPIENTS;

  const removeRecipient = (email: string) => {
    const remaining = value
      .split(/[\n,;]+/)
      .map((part) => part.trim())
      .filter((part) => part !== email);
    onChange(remaining.join(", "));
  };

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label htmlFor={textareaId} className="block text-sm font-medium text-gray-700">
          Recipients
        </label>
        <span
          className={`text-xs font-medium ${
            overLimit || invalidRecipients.length > 0 ? "text-red-600" : "text-gray-500"
          }`}
        >
          {recipients.length}/{MAX_RECIPIENTS}
        </span>
      </div>
      <Textarea
        id={textareaId}
        rows={2}
        placeholder={"user@example.com\nfriend@example.com"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="mt-1 text-xs text-gray-500">
        One per line or comma-separated. Press Enter inside the box for a new line.
      </p>
      {recipients.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {recipients.map((email) => {
            const invalid = !EMAIL_REGEX.test(email);
            return (
              <span
                key={email}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  invalid
                    ? "bg-red-50 text-red-700 border border-red-200"
                    : "bg-indigo-50 text-indigo-700"
                }`}
              >
                <i
                  className={`fa-solid ${invalid ? "fa-triangle-exclamation" : "fa-circle-check"} text-[10px]`}
                  aria-hidden="true"
                />
                <span className="truncate">{email}</span>
                <button
                  type="button"
                  onClick={() => removeRecipient(email)}
                  className="ml-0.5 opacity-60 transition-opacity hover:opacity-100"
                  aria-label={`Remove ${email}`}
                >
                  <i className="fa-solid fa-xmark text-[10px]" aria-hidden="true" />
                </button>
              </span>
            );
          })}
        </div>
      )}
      {overLimit && (
        <p className="mt-2 text-xs text-red-600">
          Too many recipients — the maximum is {MAX_RECIPIENTS}.
        </p>
      )}
    </div>
  );
}
