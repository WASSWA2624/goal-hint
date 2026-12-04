"use client";

import type { MouseEvent } from "react";
import styled from "styled-components";
import { controlBodyHeight } from "@/components/ui/control-layout";
import { focusTreatment } from "@/components/ui/controls";
import { AlertIcon, CheckIcon, CopyIcon } from "@/components/ui/icons";
import { useCopyFeedback } from "@/components/ui/use-copy-feedback";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import type { Messages } from "@/i18n/messages";
import { media } from "@/styles/theme";

const CopyButton = styled.button`
  position: relative;
  z-index: var(--gh-layer-raised);
  display: inline-grid;
  place-items: center;
  flex: none;
  inline-size: var(--form-control-height);
  ${controlBodyHeight}
  padding: 0;
  border: 0;
  border-radius: ${({ theme }) => theme.radius.small};
  background: transparent;
  color: ${({ theme }) => theme.color.link};
  font-size: var(--gh-size-4);
  cursor: pointer;
  ${focusTreatment}

  ${media.hover} {
    &:hover { background: ${({ theme }) => theme.color.brandSoft}; }
  }
  &[data-copy-state="copied"] { color: ${({ theme }) => theme.color.outcome.correct.text}; }
  &[data-copy-state="failed"] { color: ${({ theme }) => theme.color.outcome.incorrect.text}; }
`;

export function TeamNameCopyButton({ name, messages }: { name: string; messages: Messages }) {
  const { copy, status } = useCopyFeedback(name, 2_000);
  const label = messages.text("match.copyTeam", { team: name });
  const feedback = status === "copied" ? messages.text("match.teamCopied", { team: name })
    : status === "failed" ? messages.text("match.teamCopyFailed", { team: name }) : "";

  function handleCopy(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    void copy();
  }

  return <>
    <CopyButton type="button" data-team-copy="" data-copy-state={status} aria-label={label} title={feedback || label} onClick={handleCopy}>
      {status === "copied" ? <CheckIcon /> : status === "failed" ? <AlertIcon /> : <CopyIcon />}
    </CopyButton>
    <VisuallyHidden role="status" aria-atomic="true">{feedback}</VisuallyHidden>
  </>;
}
