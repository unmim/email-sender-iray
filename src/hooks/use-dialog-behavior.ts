"use client";

import { useEffect, useCallback, type RefObject } from "react";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface UseDialogBehaviorOptions<T extends HTMLElement> {
  open: boolean;
  onClose: () => void;
  containerRef: RefObject<T | null>;
  initialFocusSelector?: string;
  lockScroll?: boolean;
}

export function useDialogBehavior<T extends HTMLElement>({
  open,
  onClose,
  containerRef,
  initialFocusSelector = "input, select, textarea",
  lockScroll = true,
}: UseDialogBehaviorOptions<T>): void {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const container = containerRef.current;
      if (!container) return;
      const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        e.preventDefault();
        container.focus();
        return;
      }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    },
    [onClose, containerRef],
  );

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (lockScroll) {
      document.body.style.overflow = "hidden";
    }
    return () => {
      if (lockScroll) {
        document.body.style.overflow = "";
      }
      previous?.focus();
    };
  }, [open, lockScroll]);

  useEffect(() => {
    if (!open) return;
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, handleKeyDown]);

  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    if (!container) return;
    const firstField = container.querySelector<HTMLElement>(initialFocusSelector);
    (firstField ?? container).focus();
  }, [open, containerRef, initialFocusSelector]);
}
