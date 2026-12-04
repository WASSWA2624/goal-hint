"use client";

import type { MouseEvent } from "react";
import styled from "styled-components";
import { controlBodyHeight } from "@/components/ui/control-layout";
import { focusTreatment } from "@/components/ui/controls";
import { AlertIcon, CheckIcon, CopyIcon } from "@/components/ui/icons";
import { useCopyFeedback } from "@/components/ui/use-copy-feedback";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { countryDisplayName } from "@/domain/country-code";
import type { Messages } from "@/i18n/messages";

const CopyButton = styled.button`
  position: relative;
  z-index: var(--gh-layer-raised);
  display: inline-grid;
  align-items: center;
  justify-items: var(--match-copy-icon-align, start);
  flex: none;
  vertical-align: middle;
  inline-size: var(--form-control-height);
  ${controlBodyHeight}
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: ${({ theme }) => theme.radius.small};
  background: transparent;
  color: ${({ theme }) => theme.color.link};
  font-size: var(--gh-size-4);
  line-height: var(--gh-leading-solid);
  cursor: pointer;
  ${focusTreatment}

  &[data-copy-embedded] {
    inline-size: var(--gh-size-4);
    min-block-size: var(--gh-size-4);
    block-size: var(--gh-size-4);

    @media (pointer: coarse) {
      /* Expand the hit target without changing the line that contains the icon. */
      &::after {
        --match-copy-hit-inset: calc((var(--gh-size-4) - var(--form-control-height)) / 2);
        content: "";
        position: absolute;
        inset-inline: var(--match-copy-hit-inline-start, var(--match-copy-hit-inset))
          var(--match-copy-hit-inline-end, var(--match-copy-hit-inset));
        inset-block: var(--match-copy-hit-block-start, var(--match-copy-hit-inset))
          var(--match-copy-hit-block-end, var(--match-copy-hit-inset));
      }
    }
  }
  &[data-copy-state="copied"] { color: ${({ theme }) => theme.color.outcome.correct.text}; }
  &[data-copy-state="failed"] { color: ${({ theme }) => theme.color.outcome.incorrect.text}; }
`;

function CopyControl({ kind, value, label, copied, failed, embedded }: {
  kind: "team" | "match"; value: string; label: string; copied: string; failed: string; embedded: boolean;
}) {
  const { copy, status } = useCopyFeedback(value, 2_000);
  const feedback = status === "copied" ? copied : status === "failed" ? failed : "";

  function handleCopy(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    void copy();
  }

  return <>
    <CopyButton type="button" data-team-copy={kind === "team" ? "" : undefined} data-match-copy={kind === "match" ? "" : undefined}
      data-copy-embedded={embedded ? "" : undefined} data-copy-state={status} aria-label={label} title={feedback || label} onClick={handleCopy}>
      {status === "copied" ? <CheckIcon /> : status === "failed" ? <AlertIcon /> : <CopyIcon />}
    </CopyButton>
    <VisuallyHidden role="status" aria-atomic="true">{feedback}</VisuallyHidden>
  </>;
}

export function TeamNameCopyButton({ name, messages, embedded = false }: { name: string; messages: Messages; embedded?: boolean }) {
  return <CopyControl kind="team" value={name} embedded={embedded}
    label={messages.text("match.copyTeam", { team: name })}
    copied={messages.text("match.teamCopied", { team: name })}
    failed={messages.text("match.teamCopyFailed", { team: name })} />;
}

type MatchPart = string | null | undefined;

export function MatchCopyButton({ home, away, country, league, messages }: {
  home: MatchPart; away: MatchPart; country?: MatchPart; league?: MatchPart; messages: Messages;
}) {
  const homeName = home?.trim(), awayName = away?.trim();
  if (!homeName || !awayName) return null;
  const value = [`${homeName} vs ${awayName}`, countryDisplayName(country), league?.trim()].filter(Boolean).join(" ");

  return <CopyControl kind="match" value={value} embedded label={messages.text("match.copyFixture")}
    copied={messages.text("match.fixtureCopied")} failed={messages.text("match.fixtureCopyFailed")} />;
}
