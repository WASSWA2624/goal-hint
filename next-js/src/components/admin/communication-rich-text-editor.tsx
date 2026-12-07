"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import styled from "styled-components";
import { Button, Field, FieldLabel, SelectInput, TextInput } from "@/components/ui/controls";
import { AlignCenterIcon, AlignJustifyIcon, AlignLeftIcon, AlignRightIcon } from "@/components/ui/icons";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { safeCommunicationUrl, type RichTextBlock } from "@/domain/communications";
import { media } from "@/styles/theme";
import { defaultEditorFormatting, editorFormatting, fillEditor, markCommands, readEditor, restoreEditorSelection, selectionInEditor,
  type EditorFormatting, type EditorSelection } from "./communication-rich-text-dom";

const alignmentActions = [
  { align: "left", label: "Align left", command: "justifyLeft", Icon: AlignLeftIcon },
  { align: "center", label: "Center", command: "justifyCenter", Icon: AlignCenterIcon },
  { align: "right", label: "Align right", command: "justifyRight", Icon: AlignRightIcon },
  { align: "justify", label: "Justify", command: "justifyFull", Icon: AlignJustifyIcon },
] as const;

const Toolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--gh-spacing-2) var(--gh-spacing-1);
  padding-block-start: var(--gh-spacing-1);
`;

const BlockStyleField = styled.div`
  flex: 1 1 100%;
  min-inline-size: 0;
  ${media.desktop} { flex: 0 1 var(--gh-size-36); }
`;

const AlignmentGroup = styled.div`
  position: relative;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, var(--form-control-height)));
  max-inline-size: 100%;
  border: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control};
`;

const AlignmentLabel = styled.span`
  position: absolute;
  z-index: 1;
  inset-block-start: 0;
  inset-inline-start: var(--gh-spacing-1_5);
  transform: translateY(-55%);
  padding-inline: var(--gh-spacing-1);
  background: ${({ theme }) => theme.color.surface};
  color: ${({ theme }) => theme.color.mutedText};
  font-size: var(--gh-font-secondary);
  line-height: var(--gh-leading-compact);
  pointer-events: none;
`;

const FormatButton = styled(Button)`
  &[aria-pressed="true"] {
    background: ${({ theme }) => theme.color.brandSoft};
    color: ${({ theme }) => theme.color.link};
  }
`;

const AlignmentButton = styled(FormatButton)`
  && { min-inline-size: 0; padding-inline: 0; }
  > svg { inline-size: var(--gh-size-5); block-size: var(--gh-size-5); }
`;

const LinkFields = styled.div`
  display: flex;
  flex: 1 1 100%;
  align-items: flex-end;
  gap: var(--gh-spacing-1);
  > :first-child { flex: 1; min-inline-size: 0; }
`;

const Editor = styled.div`
  min-block-size: var(--gh-size-36);
  padding: var(--gh-spacing-2_5);
  border: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  border-radius: ${({ theme }) => theme.radius.control};
  background: ${({ theme }) => theme.color.surface};
  line-height: var(--gh-leading-body);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  > * { margin-block: 0 var(--gh-spacing-2); }
  :focus-visible { outline: ${({ theme }) => theme.border.focus} solid ${({ theme }) => theme.color.link}; outline-offset: var(--gh-size-0_25); }
  a { color: ${({ theme }) => theme.color.link}; }
`;

export function CommunicationRichTextEditor({ value, onChange, disabled }: {
  value: readonly RichTextBlock[]; onChange: (value: RichTextBlock[]) => void; disabled?: boolean;
}) {
  const id = useId();
  const alignmentId = id + "-alignment", mixedId = alignmentId + "-mixed";
  const editor = useRef<HTMLDivElement>(null);
  const savedSelection = useRef<EditorSelection | null>(null);
  const written = useRef<readonly RichTextBlock[] | null>(null);
  const executing = useRef(false);
  const [formatting, setFormatting] = useState<EditorFormatting>(defaultEditorFormatting);
  const [link, setLink] = useState<string | null>(null);

  const rememberSelection = useCallback(() => {
    const root = editor.current;
    if (!root || executing.current) return;
    const selection = selectionInEditor(root);
    if (!selection) return;
    savedSelection.current = selection;
    const next = editorFormatting(root, selection.range);
    setFormatting(previous => previous.align === next.align && previous.kind === next.kind
      && previous.marks.length === next.marks.length && previous.marks.every((mark, index) => mark === next.marks[index]) ? previous : next);
  }, []);

  useEffect(() => {
    document.addEventListener("selectionchange", rememberSelection);
    return () => document.removeEventListener("selectionchange", rememberSelection);
  }, [rememberSelection]);

  useEffect(() => {
    if (editor.current && written.current !== value) {
      fillEditor(editor.current, value);
      written.current = value;
      savedSelection.current = null;
    }
  }, [value]);

  function save() {
    if (!editor.current) return;
    const next = readEditor(editor.current);
    if (JSON.stringify(next) === JSON.stringify(written.current)) return;
    written.current = next;
    onChange(next);
  }

  function run(command: string, argument?: string) {
    const root = editor.current;
    if (!root || disabled) return;
    const selection = selectionInEditor(root) ?? savedSelection.current;
    executing.current = true;
    try {
      restoreEditorSelection(root, selection);
      // Native editing commands preserve the selection and share a history with typing, paste and keyboard undo.
      document.execCommand(command, false, argument);
    } finally { executing.current = false; }
    rememberSelection();
    save();
  }

  function applyLink() {
    const address = link?.trim() ?? "";
    if (!safeCommunicationUrl(address)) return;
    run("createLink", address);
    setLink(null);
  }

  return <Field>
    <FieldLabel id={id}>Body</FieldLabel>
    <Toolbar role="group" aria-label="Body formatting">
      <BlockStyleField><SelectInput label="Block style" aria-label="Body block style" fitOptions disabled={disabled}
        value={formatting.kind} onChange={event => {
          const style = event.currentTarget.value;
          if (style === "mixed") return;
          // The shared menu restores trigger focus on option click. Return focus to the bookmarked caret afterwards.
          queueMicrotask(() => run("formatBlock", style === "paragraph" ? "p" : style));
        }}>
        <option value="paragraph">Paragraph</option><option value="h2">Heading</option><option value="h3">Subheading</option>
        <option value="mixed" disabled>Mixed styles</option>
      </SelectInput></BlockStyleField>
      <AlignmentGroup role="group" aria-labelledby={alignmentId} aria-describedby={formatting.align === "mixed" ? mixedId : undefined}>
        <AlignmentLabel id={alignmentId}>Alignment</AlignmentLabel>
        {formatting.align === "mixed" && <VisuallyHidden id={mixedId}>Mixed alignment</VisuallyHidden>}
        {alignmentActions.map(({ align, label, command, Icon }) => <AlignmentButton key={align} variant="quiet" disabled={disabled}
          title={label} aria-label={label} aria-pressed={formatting.align === align}
          onMouseDown={event => event.preventDefault()} onClick={() => run(command)}><Icon /></AlignmentButton>)}
      </AlignmentGroup>
      {markCommands.map(({ label, command }) => <FormatButton key={command} variant="secondary" disabled={disabled}
        aria-pressed={formatting.marks.includes(command)} onMouseDown={event => event.preventDefault()} onClick={() => run(command)}>{label}</FormatButton>)}
      <FormatButton variant="secondary" disabled={disabled} aria-expanded={link !== null} onMouseDown={event => event.preventDefault()}
        onClick={() => { rememberSelection(); setLink(value => value === null ? "" : null); }}>Link</FormatButton>
      {link !== null && <LinkFields>
        <TextInput label="Link URL" type="url" value={link} onChange={event => setLink(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); applyLink(); }
        }} />
        <Button type="button" variant="secondary" disabled={disabled || !safeCommunicationUrl(link.trim())} onClick={applyLink}>Apply link</Button>
      </LinkFields>}
    </Toolbar>
    <Editor ref={editor} role="textbox" aria-labelledby={id} aria-multiline="true" aria-disabled={disabled}
      contentEditable={!disabled} suppressContentEditableWarning
      onInput={() => { if (!executing.current) { save(); rememberSelection(); } }}
      onFocus={rememberSelection} onBlur={rememberSelection}
      onDragOver={event => event.preventDefault()} onDrop={event => event.preventDefault()}
      onPaste={event => {
        event.preventDefault();
        run("insertText", event.clipboardData.getData("text/plain").slice(0, 8_000));
      }} />
  </Field>;
}
