"use client";

import { useEffect, useId, useRef, useState } from "react";
import styled from "styled-components";
import { Button, Field, FieldLabel, SelectInput, TextInput } from "@/components/ui/controls";
import { safeCommunicationUrl, type RichTextBlock, type RichTextRun } from "@/domain/communications";

const Toolbar = styled.div`
  display: flex; flex-wrap: wrap; align-items: end; gap: var(--gh-spacing-1);
  > button { min-block-size: var(--form-control-height); }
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

const tags = { paragraph: "p", h2: "h2", h3: "h3", bullets: "ul", numbers: "ol" } as const;

function fromRuns(runs: readonly RichTextRun[]): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const run of runs) {
    let part: Node = document.createTextNode(run.text);
    const wrap = (tag: string) => {
      const parent = document.createElement(tag);
      parent.append(part);
      part = parent;
      return parent;
    };
    if (run.bold) wrap("strong");
    if (run.italic) wrap("em");
    if (run.underline) wrap("u");
    if (run.href && safeCommunicationUrl(run.href)) wrap("a").setAttribute("href", run.href);
    fragment.append(part);
  }
  return fragment;
}

function fillEditor(editor: HTMLDivElement, body: readonly RichTextBlock[]) {
  editor.replaceChildren(...body.map(block => {
    const element = document.createElement(tags[block.kind]);
    element.style.textAlign = block.align;
    for (const line of block.lines) {
      const runs = fromRuns(line);
      if (block.kind === "bullets" || block.kind === "numbers") {
        const item = document.createElement("li");
        item.append(runs);
        element.append(item);
      } else {
        if (element.hasChildNodes()) element.append(document.createElement("br"));
        element.append(runs);
      }
    }
    return element;
  }));
}

function readRuns(nodes: NodeListOf<ChildNode>, marks: Omit<RichTextRun, "text"> = {}): RichTextRun[] {
  return [...nodes].flatMap(node => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ? [{ ...marks, text: node.textContent }] : [];
    if (!(node instanceof HTMLElement)) return [];
    if (node.tagName === "BR") return [{ ...marks, text: "\n" }];
    const href = node.tagName === "A" ? node.getAttribute("href") : null;
    return readRuns(node.childNodes, {
      ...marks,
      ...(["STRONG", "B"].includes(node.tagName) || node.style.fontWeight === "bold" ? { bold: true } : {}),
      ...(["EM", "I"].includes(node.tagName) || node.style.fontStyle === "italic" ? { italic: true } : {}),
      ...(node.tagName === "U" || node.style.textDecorationLine.includes("underline") ? { underline: true } : {}),
      ...(href && safeCommunicationUrl(href) ? { href } : {}),
    });
  });
}

function validRuns(runs: RichTextRun[]): RichTextRun[] {
  const compacted: RichTextRun[] = [];
  for (const run of runs) {
    const last = compacted.at(-1);
    if (last && last.bold === run.bold && last.italic === run.italic && last.underline === run.underline && last.href === run.href) {
      compacted[compacted.length - 1] = { ...last, text: last.text + run.text };
    } else compacted.push(run);
  }
  return compacted.some(run => run.text.trim()) ? compacted : [];
}

function readEditor(editor: HTMLDivElement): RichTextBlock[] {
  const blocks: RichTextBlock[] = [];
  let inline: ChildNode[] = [];
  const flush = () => {
    if (!inline.length) return;
    const fragment = document.createDocumentFragment();
    fragment.append(...inline.map(node => node.cloneNode(true)));
    const runs = validRuns(readRuns(fragment.childNodes));
    if (runs.length) blocks.push({ kind: "paragraph", align: "left", lines: [runs] });
    inline = [];
  };
  for (const node of editor.childNodes) {
    if (!(node instanceof HTMLElement) || !["DIV", "P", "H2", "H3", "UL", "OL"].includes(node.tagName)) {
      inline.push(node);
      continue;
    }
    flush();
    const alignment = node.style.textAlign || node.getAttribute("align");
    const align = alignment === "center" || alignment === "right" ? alignment : "left";
    const kind = node.tagName === "UL" ? "bullets" : node.tagName === "OL" ? "numbers"
      : node.tagName === "H2" ? "h2" : node.tagName === "H3" ? "h3" : "paragraph";
    const lines = kind === "bullets" || kind === "numbers"
      ? [...node.children].map(child => validRuns(readRuns(child.childNodes))).filter(line => line.length > 0)
      : [validRuns(readRuns(node.childNodes))].filter(line => line.length > 0);
    if (lines.length) blocks.push({ kind, align, lines });
  }
  flush();
  return blocks;
}

export function CommunicationRichTextEditor({ value, onChange, disabled }: {
  value: readonly RichTextBlock[]; onChange: (value: RichTextBlock[]) => void; disabled?: boolean;
}) {
  const id = useId();
  const editor = useRef<HTMLDivElement>(null);
  const savedSelection = useRef<Range | null>(null);
  const written = useRef<readonly RichTextBlock[] | null>(null);
  const [link, setLink] = useState<string | null>(null);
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
    written.current = next;
    onChange(next);
  }
  function rememberSelection() {
    const selection = document.getSelection();
    if (selection?.rangeCount && editor.current?.contains(selection.anchorNode)) {
      savedSelection.current = selection.getRangeAt(0).cloneRange();
    }
  }
  function run(command: string, argument?: string) {
    const root = editor.current;
    if (!root || disabled) return;
    root.focus();
    const selection = document.getSelection();
    const range = savedSelection.current;
    if (range && root.contains(range.commonAncestorContainer)) {
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    // Browser formatting maintains the native selection and undo stack. Only the typed allowlist is serialized.
    document.execCommand(command, false, argument);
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
      <SelectInput label="Block style" aria-label="Body block style" disabled={disabled} value="" onChange={event => {
        if (event.target.value) run("formatBlock", event.target.value);
      }}>
        <option value="">Format</option><option value="p">Paragraph</option><option value="h2">Heading</option><option value="h3">Subheading</option>
      </SelectInput>
      <SelectInput label="Alignment" aria-label="Body alignment" disabled={disabled} value="" onChange={event => {
        if (event.target.value) run(event.target.value);
      }}>
        <option value="">Align</option><option value="justifyLeft">Left</option><option value="justifyCenter">Center</option><option value="justifyRight">Right</option>
      </SelectInput>
      {[
        ["Bold", "bold"], ["Italic", "italic"], ["Underline", "underline"],
        ["Bullets", "insertUnorderedList"], ["Numbering", "insertOrderedList"],
      ].map(([label, command]) => <Button key={command} type="button" variant="secondary" disabled={disabled}
        onMouseDown={event => event.preventDefault()} onClick={() => run(command!)}>{label}</Button>)}
      <Button type="button" variant="secondary" disabled={disabled} onMouseDown={event => event.preventDefault()}
        onClick={() => { rememberSelection(); setLink(value => value === null ? "" : null); }}>Link</Button>
      {link !== null && <>
        <TextInput label="Link URL" type="url" value={link} onChange={event => setLink(event.target.value)} onKeyDown={event => {
          if (event.key === "Enter") { event.preventDefault(); applyLink(); }
        }} />
        <Button type="button" variant="secondary" disabled={disabled || !safeCommunicationUrl(link.trim())} onClick={applyLink}>Apply link</Button>
      </>}
    </Toolbar>
    <Editor ref={editor} role="textbox" aria-labelledby={id} aria-multiline="true" aria-disabled={disabled}
      contentEditable={!disabled} suppressContentEditableWarning
      onInput={save} onBlur={rememberSelection} onKeyUp={rememberSelection} onPointerUp={rememberSelection}
      onDragOver={event => event.preventDefault()} onDrop={event => event.preventDefault()}
      onPaste={event => {
        event.preventDefault();
        rememberSelection();
        run("insertText", event.clipboardData.getData("text/plain").slice(0, 8_000));
      }} />
  </Field>;
}
