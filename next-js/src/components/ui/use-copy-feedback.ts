import { useEffect, useRef, useState } from "react";

type CopyStatus = "copied" | "failed";
type CopyFeedback = { value: string; status: CopyStatus };

/** Retain a one-click copy action in browsers without the asynchronous clipboard API. */
async function writeClipboard(value: string) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return; }
    catch { /* A permitted user-initiated legacy copy can still succeed. */ }
  }
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const field = document.createElement("textarea");
  field.value = value;
  field.readOnly = true;
  field.style.cssText = "position:fixed;inset:0;opacity:0;pointer-events:none";
  document.body.append(field);
  try {
    field.select();
    field.setSelectionRange(0, value.length);
    if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
  } finally {
    field.remove();
    focused?.focus({ preventScroll: true });
  }
}

/** Reports the latest copy attempt only while it applies to the current value. */
export function useCopyFeedback(value: string, timeoutMs?: number) {
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null);
  const attempt = useRef(0);
  if (feedback && feedback.value !== value) setFeedback(null);
  useEffect(() => () => { attempt.current += 1; }, [value]);
  useEffect(() => {
    if (timeoutMs === undefined || !feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), timeoutMs);
    return () => window.clearTimeout(timer);
  }, [timeoutMs, feedback]);

  async function copy() {
    const request = ++attempt.current;
    let status: CopyStatus;
    try {
      await writeClipboard(value);
      status = "copied";
    } catch {
      status = "failed";
    }
    if (request === attempt.current) setFeedback({ value, status });
  }

  return { copy, status: feedback?.value === value ? feedback.status : undefined };
}
