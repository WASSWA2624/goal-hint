"use client";

import { useId, useState } from "react";
import styled from "styled-components";
import { CommunicationPreview } from "@/components/communications/communication-dialog";
import { SegmentedChoice } from "@/components/ui/controls";
import { CriteriaDialog, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { AlertIcon, EyeIcon } from "@/components/ui/icons";
import { communicationAudienceLabels, communicationPageLabels, communicationPriorityLabels, communicationStatusLabels,
  communicationTypeLabels, type CommunicationConflict, type CommunicationConfig, type CommunicationItem } from "@/domain/communications";
import { media } from "@/styles/theme";
import { Badge, FieldRow, FormStack, Hint } from "./admin-form";
import { ReviewFacts } from "./referral-review-styles";

export const communicationTitle = (item: CommunicationItem) => item.config.content.title.trim()
  || item.config.content.body[0]?.lines[0]?.map(run => run.text).join("").trim().slice(0, 100)
  || communicationTypeLabels[item.config.type];

export const communicationDate = (instant: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(instant));

export const communicationWeekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const communicationClock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export function CommunicationStatus({ status }: { status: CommunicationItem["status"] }) {
  return <Badge $tone={status === "published" ? "good" : status === "scheduled" || status === "suspended" ? "warning" : "muted"}>{communicationStatusLabels[status]}</Badge>;
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

function dimensions(mode: "all" | "include" | "exclude", values: readonly string[]) {
  return mode === "all" ? "All" : `${mode === "exclude" ? "Exclude" : "Include"} ${values.join(", ")}`;
}

export function CommunicationTargetFacts({ targeting }: { targeting: CommunicationConfig["targeting"] }) {
  return <>
    <div><dt>Audience</dt><dd>{targeting.audiences.map(audience => communicationAudienceLabels[audience]).join(", ") || "Everyone"}</dd></div>
    <div><dt>Countries</dt><dd>{dimensions(targeting.countries.mode, targeting.countries.values.map(value => regionNames.of(value) ?? value))}
      {targeting.countries.unknown !== "default" && ` · ${targeting.countries.unknown === "include" ? "Includes" : "Excludes"} unknown`}</dd></div>
    <div><dt>Pages</dt><dd>{dimensions(targeting.pages.mode, targeting.pages.values.map(value => communicationPageLabels[value]))}</dd></div>
  </>;
}

export function CommunicationConflictDialog({ conflicts, config, busy, onAdjust, onProceed }: {
  conflicts: readonly CommunicationConflict[]; config: CommunicationConfig; busy: boolean; onAdjust: () => void; onProceed: () => void;
}) {
  const id = useId(), zone = config.schedule.timeZone;
  return <CriteriaDialog id={id} title={<CriteriaDialogTitle><AlertIcon />Overlapping communications</CriteriaDialogTitle>} open closeLabel="Close conflict review" busy={busy}
    onCancel={onAdjust} cancelLabel="Adjust" onApply={onProceed} applyLabel="Proceed">
    <FormStack>
      <Hint>An overlapping communication may reach the same visitors. Goal Hint shows one dialog at a time.</Hint>
      <ReviewFacts><div><dt>This communication’s priority</dt><dd>{communicationPriorityLabels[config.priority]}</dd></div>
        <CommunicationTargetFacts targeting={config.targeting} /></ReviewFacts>
      <ConflictList>{conflicts.map(conflict => <li key={conflict.id}>
        <strong>{conflict.title || communicationTypeLabels[conflict.type]}</strong>
        <Hint>{communicationTypeLabels[conflict.type]} · {communicationPriorityLabels[conflict.priority]} priority</Hint>
        <ReviewFacts>
          <div><dt>Overlaps</dt><dd>{communicationDate(conflict.startsAt, zone)} · {conflict.endsAt ? communicationDate(conflict.endsAt, zone) : "No expiry"} ({zone})</dd></div>
          <div><dt>Shown first</dt><dd>{conflict.precedence === "current" ? "This communication" : conflict.title || communicationTypeLabels[conflict.type]}</dd></div>
          <CommunicationTargetFacts targeting={conflict.targeting} />
        </ReviewFacts>
      </li>)}</ConflictList>
    </FormStack>
  </CriteriaDialog>;
}

const themes = [{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }] as const;
const viewports = [{ value: "mobile", label: "Mobile" }, { value: "desktop", label: "Desktop" }] as const;

export function CommunicationPreviewDialog({ config, onClose }: { config: CommunicationConfig; onClose: () => void }) {
  const id = useId();
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [viewport, setViewport] = useState<"mobile" | "desktop">("mobile");
  return <PreviewDialog id={id} title={<CriteriaDialogTitle><EyeIcon />Preview</CriteriaDialogTitle>} open onCancel={onClose} closeLabel="Close preview" footer={null} hideFooter>
    <FormStack>
      <FieldRow>
        <SegmentedChoice name={`${id}-viewport`} label="Viewport" value={viewport} options={viewports} onValueChange={setViewport} />
        <SegmentedChoice name={`${id}-theme`} label="Theme" value={theme} options={themes} onValueChange={setTheme} />
      </FieldRow>
      <CommunicationPreview content={config.content} type={config.type} acknowledge={config.frequency.acknowledge} theme={theme} viewport={viewport} onClose={onClose} />
    </FormStack>
  </PreviewDialog>;
}

const PreviewDialog = styled(CriteriaDialog)`
  ${media.desktop} {
    inline-size: min(calc(100% - var(--gh-spacing-6)), ${({ theme }) => theme.viewport[64]});
    max-inline-size: none;
  }
`;
const ConflictList = styled.ul`
  display: grid;
  gap: var(--gh-spacing-3);
  padding: 0;
  margin: 0;
  list-style: none;
  > li {
    display: grid;
    gap: var(--gh-spacing-1);
    padding-block-start: var(--gh-spacing-2);
    border-block-start: var(--gh-stroke-thin) solid ${({ theme }) => theme.color.border};
  }
`;
