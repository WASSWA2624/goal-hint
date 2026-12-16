import "server-only";

import { TextLink } from "@/components/ui/controls";
import { BodyText, Inline, SectionHeading, Stack } from "@/components/ui/layout";
import { termsNotice } from "@/domain/terms-notice";
import { informationHref } from "@/domain/navigation";
import { createContentMessages, type ContentTextKey } from "@/i18n/content-messages";
import { InformationNotice, publishedNoticeDate } from "./information-notice";
import { PolicyBody, PolicyContents, PolicyContentsList, PolicyLayout, PolicySection } from "./information-styles";

const sections = ["service", "access", "estimates", "updates", "outcomes", "use", "sources", "privacy", "review", "release"] as const;
const paragraphs = { service: ["supplier", "body", "markets"], access: ["body", "trial", "checkout", "review", "records", "credit", "personal", "refunds", "suspension"], estimates: ["body", "sources", "responsibility"], updates: ["body", "limits"],
  outcomes: ["body", "process"], use: ["body"], sources: ["body", "permissions"], privacy: ["body"], review: ["body"], release: ["body"] } as const;

export function TermsContent({ locale }: { locale: string }) {
  const messages = createContentMessages(locale);
  const effectiveOn = publishedNoticeDate(termsNotice);
  const visibleSections = effectiveOn ? sections.filter(id => id !== "release") : sections;
  const links: Partial<Record<typeof sections[number], readonly { href: string; key: ContentTextKey }[]>> = {
    service: [{ href: informationHref("contact", locale), key: "contact.link" }],
    estimates: [{ href: `${informationHref("help", locale)}#predictions`, key: "terms.link.predictions" }],
    updates: [{ href: `${informationHref("help", locale)}#updates`, key: "terms.link.updates" }],
    outcomes: [{ href: `${informationHref("help", locale)}#results`, key: "terms.link.results" }],
    privacy: [{ href: informationHref("privacy", locale), key: "terms.link.privacy" }],
  };
  return <Stack id="terms-top" tabIndex={-1} $gap="xl" data-terms-status={termsNotice.publication} data-terms-release-ready={termsNotice.releaseReady}>
    <InformationNotice locale={locale} kind="terms" updatedOn={termsNotice.reviewedOn} effectiveOn={effectiveOn} />
    <PolicyLayout>
      <PolicyContents aria-label={messages.text("terms.contents")}>
        <h2>{messages.text("terms.contents")}</h2>
        <PolicyContentsList>{visibleSections.map((id) => <li key={id}>
          <TextLink href={`#terms-${id}`} prefetch={false}>{messages.text(`terms.${id}.title`)}</TextLink>
        </li>)}</PolicyContentsList>
      </PolicyContents>
      <PolicyBody>
        {visibleSections.map((id) => <PolicySection id={`terms-${id}`} key={id} tabIndex={-1} aria-labelledby={`terms-${id}-heading`}>
          <SectionHeading id={`terms-${id}-heading`}>{messages.text(`terms.${id}.title`)}</SectionHeading>
          {paragraphs[id].map((part) => <BodyText key={part}>{messages.text(`terms.${id}.${part}` as ContentTextKey)}</BodyText>)}
          {links[id] && <Inline>{links[id].map(({ href, key }) => <TextLink key={key} href={href} prefetch={false}>{messages.text(key)}</TextLink>)}</Inline>}
          {id === "outcomes" && <TextLink href={informationHref("contact", locale)} prefetch={false}>{messages.text("contact.link")}</TextLink>}
          {id === "release" && <ul>{termsNotice.blockers.map((blocker) => <li key={blocker}><BodyText>{messages.text(`terms.blocker.${blocker}`)}</BodyText></li>)}</ul>}
        </PolicySection>)}
      </PolicyBody>
    </PolicyLayout>
    <TextLink href="#terms-top" prefetch={false}>{messages.text("terms.backToTop")}</TextLink>
  </Stack>;
}
