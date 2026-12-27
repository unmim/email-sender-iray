"use client";

import { Badge, Button, Card } from "@/components/ui";
import type { TemplateRow } from "./display";

interface DefaultTemplateCardProps {
  template: TemplateRow;
  onPreview: (template: TemplateRow) => void;
}

export function DefaultTemplateCard({ template, onPreview }: DefaultTemplateCardProps) {
  return (
    <Card>
      <Card.Body>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-50">
              <i className="fa-solid fa-file-code text-[var(--color-accent)]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-gray-900">{template.name}</h2>
                <Badge color="blue">System</Badge>
              </div>
              <p className="text-xs text-gray-500">
                Always available, cannot be edited or deleted. Used automatically when no template
                is selected.
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => onPreview(template)}>
            <i className="fa-solid fa-eye" />
            Preview
          </Button>
        </div>
      </Card.Body>
    </Card>
  );
}
