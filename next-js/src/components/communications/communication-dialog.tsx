"use client";

import { Fragment, useId, type ReactNode } from "react";
import styled, { ThemeProvider } from "styled-components";
import { CriteriaDialog, CriteriaDialogButton, CriteriaDialogTitle } from "@/components/ui/criteria-dialog";
import { ButtonLink } from "@/components/ui/controls";
import { BellIcon } from "@/components/ui/icons";
import { communicationTypeLabels, safeCommunicationUrl,
  type CommunicationContent, type CommunicationType, type RichTextBlock, type RichTextRun } from "@/domain/communications";
import { darkTheme, lightTheme } from "@/styles/theme";
import { themeCssVariables } from "@/styles/theme-css";

const RichText = styled.div`
  display: grid; gap: var(--gh-spacing-2_5);
  overflow-wrap: anywhere; white-space: pre-wrap;
  line-height: var(--gh-leading-body);
  > * { margin: 0; }
  > ul, > ol { padding-inline-start: var(--gh-spacing-6); }
  li + li { margin-block-start: var(--gh-spacing-1); }
  a, .communication-preview-link { color: ${({ theme }) => theme.color.link}; text-decoration: underline; }
  [data-align="center"] { text-align: center; }
  [data-align="right"] { text-align: right; }
  [data-align="justify"] { text-align: justify; }
`;

const Body = styled.div`
  display: grid; gap: var(--gh-spacing-3);
  > img { display: block; inline-size: 100%; max-block-size: var(--gh-size-80); object-fit: contain; }
`;

const HeaderTitle = styled.span`
  min-inline-size: 0;
  overflow-wrap: anywhere;
  > small { display: block; font-size: var(--gh-font-secondary); color: ${({ theme }) => theme.color.mutedText}; }
`;

const PreviewFrame = styled.div<{ $mobile: boolean }>`
  ${({ theme }) => themeCssVariables(theme)}
  display: grid; place-items: center; box-sizing: border-box;
  inline-size: min(100%, ${({ $mobile }) => $mobile ? "var(--gh-size-88)" : "var(--gh-size-160)"});
  block-size: min(62dvh, var(--gh-size-136));
  margin-inline: auto; padding: var(--gh-spacing-3);
  background: ${({ theme }) => theme.color.scrim};
`;

function Run({ run, preview }: { run: RichTextRun; preview: boolean }) {
  let value: ReactNode = run.text;
  if (run.bold) value = <strong>{value}</strong>;
  if (run.italic) value = <em>{value}</em>;
  if (run.underline) value = <u>{value}</u>;
  if (run.href && safeCommunicationUrl(run.href)) {
    return preview ? <span className="communication-preview-link">{value}</span>
      : <a href={run.href} target="_blank" rel="noopener noreferrer">{value}</a>;
  }
  return value;
}

export function CommunicationBody({ blocks, preview = false }: { blocks: readonly RichTextBlock[]; preview?: boolean }) {
  return <RichText>{blocks.map((block, index) => {
    const Tag = block.kind === "bullets" ? "ul" : block.kind === "numbers" ? "ol" : block.kind === "paragraph" ? "p" : block.kind;
    const list = Tag === "ul" || Tag === "ol";
    return <Tag key={index} data-align={block.align}>{block.lines.map((line, lineIndex) => {
      const runs = line.map((run, runIndex) => <Run key={runIndex} run={run} preview={preview} />);
      return list ? <li key={lineIndex}>{runs}</li> : <Fragment key={lineIndex}>{runs}</Fragment>;
    })}</Tag>;
  })}</RichText>;
}

type DialogProps = Readonly<{
  content: CommunicationContent;
  type: CommunicationType;
  acknowledge?: boolean;
  preview?: boolean;
  onClose: () => void;
  onAcknowledge?: () => void;
  onAction?: () => void;
  onShown?: () => void;
  mayOpen?: () => boolean;
  onDeferred?: () => void;
}>;

/** The same content and CriteriaDialog surface serve delivery and previews. */
export function CommunicationDialog({ content, type, acknowledge, preview, onClose, onAcknowledge,
  onAction, onShown, mayOpen, onDeferred }: DialogProps) {
  const id = useId();
  const label = communicationTypeLabels[type];
  const title = content.title.trim() || label;
  const action = content.action && safeCommunicationUrl(content.action.url) ? content.action : null;
  const body = content.body.length > 0 || content.image;
  return <CriteriaDialog id={id} open title={<CriteriaDialogTitle><BellIcon /><HeaderTitle>
    {type === "advertisement" && title !== label && <small>Advertisement</small>}{title}
  </HeaderTitle></CriteriaDialogTitle>} onCancel={onClose} closeLabel="Close"
    embedded={preview ?? false}
    {...(onShown ? { onOpened: onShown } : {})} {...(mayOpen ? { mayOpen } : {})} {...(onDeferred ? { onDeferred } : {})}
    dataAttributes={preview ? { "data-communication-preview": "" }
      : { "data-communication-dialog": "", "data-safe-viewport": "", "data-analytics-ignore": "" }}
    hideFooter={!action && !acknowledge}
    footer={<>
      {acknowledge && <CriteriaDialogButton type="button" variant="secondary" onClick={preview ? undefined : onAcknowledge}>
        Acknowledge
      </CriteriaDialogButton>}
      {action && (preview
        ? <CriteriaDialogButton type="button">{action.label}</CriteriaDialogButton>
        : <ButtonLink href={action.url} prefetch={false} target="_blank" rel="noopener noreferrer" {...(onAction ? { onClick: onAction } : {})}>
          {action.label}
        </ButtonLink>)}
    </>}>
    {body ? <Body>
      {/* Image assets are optimized before storage. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {content.image && <img src={content.image.url} alt={content.image.alt} decoding="async" />}
      {content.body.length > 0 && <CommunicationBody blocks={content.body} preview={!!preview} />}
    </Body> : null}
  </CriteriaDialog>;
}

export function CommunicationPreview({ viewport, theme, ...props }: Pick<DialogProps, "content" | "type" | "acknowledge" | "onClose"> & {
  viewport: "mobile" | "desktop"; theme: "light" | "dark";
}) {
  return <ThemeProvider theme={theme === "dark" ? darkTheme : lightTheme}>
    <PreviewFrame $mobile={viewport === "mobile"} data-communication-preview-viewport={viewport}>
      <CommunicationDialog {...props} preview />
    </PreviewFrame>
  </ThemeProvider>;
}
