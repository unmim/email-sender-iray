"use client";

import { useState, useId } from "react";
import { Spinner } from "@/components/ui";

type PreviewTab = "visual" | "text";

interface EmailPreviewPanelProps {
  html: string;
  text: string;
  loading: boolean;
  emptyHint?: string;
  className?: string;
}

const TABS: Array<{ key: PreviewTab; label: string; icon: string }> = [
  { key: "visual", label: "Visual", icon: "fa-display" },
  { key: "text", label: "Plain text", icon: "fa-align-left" },
];

export function EmailPreviewPanel({
  html,
  text,
  loading,
  emptyHint,
  className = "",
}: EmailPreviewPanelProps) {
  const [tab, setTab] = useState<PreviewTab>("visual");
  const panelId = useId();
  const hasPreview = Boolean(html || text);
  const activeTab: PreviewTab = tab === "visual" && !html ? "text" : tab;

  if (loading) {
    return (
      <div className={`flex items-center justify-center py-16 ${className}`}>
        <Spinner />
      </div>
    );
  }

  if (!hasPreview) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 py-16 text-center ${className}`}
      >
        <i className="fa-regular fa-envelope text-3xl text-gray-200" aria-hidden="true" />
        <p className="text-sm text-gray-500">Nothing to preview yet.</p>
        {emptyHint && <p className="text-xs text-gray-500">{emptyHint}</p>}
      </div>
    );
  }

  return (
    <div className={className}>
      <div
        role="tablist"
        aria-label="Email preview format"
        className="mb-3 inline-flex rounded-lg bg-gray-100 p-0.5"
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          const currentIndex = TABS.findIndex((t) => t.key === activeTab);
          const nextIndex =
            e.key === "ArrowRight"
              ? (currentIndex + 1) % TABS.length
              : (currentIndex - 1 + TABS.length) % TABS.length;
          const nextTab = TABS[nextIndex];
          if (!nextTab) return;
          setTab(nextTab.key);
          document
            .querySelector<HTMLButtonElement>(`#${CSS.escape(`${panelId}-${nextTab.key}-tab`)}`)
            ?.focus();
        }}
      >
        {TABS.map(({ key, label, icon }) => (
          <button
            key={key}
            id={`${panelId}-${key}-tab`}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            aria-controls={`${panelId}-${key}-panel`}
            onClick={() => setTab(key)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === key
                ? "bg-white text-gray-900 shadow-sm"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            <i className={`fa-solid ${icon}`} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      {activeTab === "visual" ? (
        <iframe
          id={`${panelId}-visual-panel`}
          role="tabpanel"
          title="Email preview"
          sandbox=""
          srcDoc={html}
          className="w-full rounded-lg border border-gray-200 bg-white"
          style={{ height: 420 }}
        />
      ) : (
        <pre
          id={`${panelId}-text-panel`}
          role="tabpanel"
          className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs text-gray-700"
        >
          {text || "No plain-text part available."}
        </pre>
      )}
    </div>
  );
}
