import "server-only";

import { BodyText, SectionHeading, Stack, Surface } from "@/components/ui/layout";
import { parseReportingDate } from "@/domain/calendar";
import { createContentMessages } from "@/i18n/content-messages";
import { PolicyHero, PolicyMeta } from "./information-styles";

export function publishedNoticeDate(notice: Readonly<{ releaseReady: boolean; effectiveOn: string | null }>): string | null {
  return notice.releaseReady ? notice.effectiveOn : null;
}

/** The effective date and review date have separate meanings. */
export function InformationNotice({ locale, kind, updatedOn, effectiveOn }: {
  locale: string; kind: "privacy" | "terms"; updatedOn: string; effectiveOn: string | null;
}) {
  const messages = createContentMessages(locale);
  const statusId = `${kind}-status-heading`;
  return <>
    <PolicyHero aria-label={messages.text(`${kind}.intro`)}>
      <BodyText>{messages.text(`${kind}.intro`)}</BodyText>
      <PolicyMeta>
        {effectiveOn && <time dateTime={effectiveOn} data-notice-effective>{messages.text(`${kind}.effective`, {
          date: messages.reportingDate(parseReportingDate(effectiveOn)) })}</time>}
        <time dateTime={updatedOn}>{messages.text(`${kind}.updated`, {
          date: messages.reportingDate(parseReportingDate(updatedOn)) })}</time>
        {!effectiveOn && <span>{messages.text(`${kind}.reviewScope`)}</span>}
      </PolicyMeta>
    </PolicyHero>
    {!effectiveOn && <Surface aria-labelledby={statusId}><Stack $gap="md">
      <SectionHeading id={statusId}>{messages.text(`${kind}.status.title`)}</SectionHeading>
      <BodyText>{messages.text(`${kind}.status.body`)}</BodyText>
    </Stack></Surface>}
  </>;
}
