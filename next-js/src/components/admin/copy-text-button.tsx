"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import styled, { css } from "styled-components";
import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import { normalizePhone } from "@/domain/phone";
import { media } from "@/styles/theme";
import { TextAction, visuallyHidden } from "./desk-styles";

type CopyTextButtonProps = {
  value: string;
  label?: string;
  ariaLabel?: string;
  subject?: string;
  className?: string;
  disabled?: boolean;
  compact?: boolean;
  contact?: boolean;
};
type CopyFeedback = { value: string; status: "copied" | "failed" };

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

/** Copies the supplied current value, independently of the containing form. */
export function CopyTextButton({ value, label = "Copy ID", subject = "transaction ID", ariaLabel = `Copy ${subject}`, className, disabled, compact = false, contact = false }: CopyTextButtonProps) {
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null);
  const attempt = useRef(0);
  // Adjust local feedback when the value changes; no stale "Copied" label survives an edit.
  if (feedback && feedback.value !== value) setFeedback(null);
  useEffect(() => () => { attempt.current += 1; }, [value]);
  useEffect(() => {
    if (!contact || !feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 2_000);
    return () => window.clearTimeout(timer);
  }, [contact, feedback]);
  const status = feedback?.value === value ? feedback.status : undefined;

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    if (contact) event.stopPropagation();
    const request = ++attempt.current;
    try {
      await writeClipboard(value);
      if (request === attempt.current) setFeedback({ value, status: "copied" });
    } catch {
      if (request === attempt.current) setFeedback({ value, status: "failed" });
    }
  }

  return <CopyAction type="button" className={className} disabled={disabled || !value} onClick={copy}
    aria-label={ariaLabel} title={status === "failed" ? `Copy failed. Select and copy the ${subject} manually.` : status === "copied" ? `${subject.charAt(0).toUpperCase()}${subject.slice(1)} copied` : ariaLabel}
    $compact={compact && (contact || status !== "failed")} data-copy-contact={contact || undefined} data-copy-state={status}
    {...(status === "failed" ? { $tone: "danger" as const } : {})} data-copy-text>
    {status === "copied" ? <CheckIcon /> : <CopyIcon />}
    <span role="status" aria-live="polite" aria-atomic="true">{status === "copied" ? "Copied" : status === "failed" ? "Copy failed" : label}</span>
  </CopyAction>;
}

export function CopyContact({ phone, compact = false }: { phone?: string | null; compact?: boolean }) {
  const canonical = phone ? normalizePhone(phone) : null;
  return canonical ? <CopyTextButton value={`+${canonical}`} label="Copy" subject="phone number" compact={compact} contact /> : null;
}

const compactContact = css`
  min-inline-size: var(--gh-size-11); padding-inline: 0;
  &:not([data-copy-state]) > span { ${visuallyHidden} }
  &[data-copy-state] > span {
    position: absolute; z-index: var(--gh-layer-tooltip); inset-inline-end: calc(100% + var(--gh-spacing-1));
    padding: var(--gh-spacing-0_5) var(--gh-spacing-1_5); white-space: nowrap;
    color: ${({ theme }) => theme.color.text}; background: ${({ theme }) => theme.color.surface};
    border: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  }
`;

const CopyAction = styled(TextAction)<{ $compact: boolean }>`
  flex: none;
  justify-content: center;
  min-inline-size: var(--gh-size-11);
  min-block-size: var(--form-control-height);
  padding-inline: var(--gh-spacing-2);
  border-radius: ${({ theme }) => theme.radius.control};
  &:not([data-copy-contact]) {
    ${({ $compact }) => $compact && css`padding-inline: 0; > span { ${visuallyHidden} }`}
  }
  &[data-copy-contact] {
    position: relative; min-inline-size: var(--gh-size-20);
    &[data-copy-state="failed"] > span { color: ${({ theme }) => theme.color.outcome.incorrect.text}; }
    ${({ $compact }) => $compact && compactContact}
    ${media.belowDesktop} { ${compactContact} }
    @container directory (max-width: ${({ theme }) => theme.viewport[21]}) { ${compactContact} }
  }
`;
