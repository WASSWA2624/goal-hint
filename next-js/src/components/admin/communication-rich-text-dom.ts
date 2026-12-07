import { safeCommunicationUrl, type RichTextAlignment, type RichTextBlock, type RichTextRun } from "@/domain/communications";

const tags = { paragraph: "p", h2: "h2", h3: "h3", bullets: "ul", numbers: "ol" } as const;
const blockSelector = "div,p,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre";
type ListKind = "bullets" | "numbers";
type ParagraphKind = Exclude<RichTextBlock["kind"], ListKind>;
type EditorParagraph = Readonly<{
  container: HTMLElement; from: number; to: number; align: RichTextAlignment; kind: RichTextBlock["kind"]; list: HTMLElement | null;
}>;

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

export function fillEditor(editor: HTMLDivElement, body: readonly RichTextBlock[]) {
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

function declaredAlignment(element: HTMLElement): RichTextAlignment | null {
  const value = (element.style.textAlign || element.getAttribute("align") || "").toLowerCase().replace(/^-(?:webkit|moz)-/u, "");
  if (value === "left" || value === "center" || value === "right" || value === "justify") return value;
  if (value === "start") return "left";
  if (value === "end") return "right";
  return null;
}

/** Native commands use wrappers, inherited alignment and nested list item blocks across browser engines. */
function editorParagraphs(editor: HTMLElement): EditorParagraph[] {
  const paragraphs: EditorParagraph[] = [];
  function visit(container: HTMLElement, inherited: RichTextAlignment, parentKind: RichTextBlock["kind"], parentList: HTMLElement | null) {
    const tag = container.tagName;
    const list = tag === "UL" || tag === "OL" ? container : parentList;
    const kind = list ? list.tagName === "UL" ? "bullets" : "numbers"
      : tag === "H2" ? "h2" : tag === "H3" ? "h3" : parentKind;
    const align = declaredAlignment(container) ?? inherited;
    const nodes = container.childNodes;
    let from = 0;
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index];
      if (!(node instanceof HTMLElement) || !node.matches(blockSelector)) continue;
      if (from < index) paragraphs.push({ container, from, to: index, kind, align, list });
      visit(node, align, kind, list);
      from = index + 1;
    }
    if (from < nodes.length || !nodes.length && !["UL", "OL"].includes(tag)) {
      paragraphs.push({ container, from, to: nodes.length, kind, align, list });
    }
  }
  visit(editor, "left", "paragraph", null);
  return paragraphs;
}

function readRuns(nodes: Iterable<ChildNode>, marks: Omit<RichTextRun, "text"> = {}): RichTextRun[] {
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

export function readEditor(editor: HTMLDivElement): RichTextBlock[] {
  const blocks: RichTextBlock[] = [];
  let previousList: HTMLElement | null = null;
  for (const { container, from, to, kind, align, list } of editorParagraphs(editor)) {
    const runs = validRuns(readRuns([...container.childNodes].slice(from, to)));
    if (!runs.length) continue;
    const previous = blocks.at(-1);
    if (list && list === previousList && previous?.align === align) previous.lines.push(runs);
    else blocks.push({ kind, align, lines: [runs] });
    previousList = list;
  }
  return blocks;
}

export type EditorSelection = Readonly<{ range: Range; backwards: boolean }>;

export function selectionInEditor(editor: HTMLElement): EditorSelection | null {
  const selection = document.getSelection();
  if (!selection?.rangeCount || !selection.anchorNode || !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) return null;
  const range = selection.getRangeAt(0);
  return { range: range.cloneRange(), backwards: selection.focusNode === range.startContainer && selection.focusOffset === range.startOffset };
}

export function restoreEditorSelection(editor: HTMLElement, bookmark: EditorSelection | null) {
  editor.focus({ preventScroll: true });
  const selection = document.getSelection();
  if (!selection) return;
  if (!bookmark || !editor.contains(bookmark.range.commonAncestorContainer)) {
    const end = document.createRange();
    end.selectNodeContents(editor);
    end.collapse(false);
    selection.removeAllRanges();
    selection.addRange(end);
    return;
  }
  const { range, backwards } = bookmark;
  if (backwards) selection.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
  else {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

function selectedParagraphs(editor: HTMLElement, selected: Range) {
  const paragraphs = editorParagraphs(editor);
  const scope = document.createRange();
  const matches: EditorParagraph[] = [];
  for (const paragraph of paragraphs) {
    scope.setStart(paragraph.container, paragraph.from);
    scope.setEnd(paragraph.container, paragraph.to);
    const start = scope.comparePoint(selected.startContainer, selected.startOffset);
    if (selected.collapsed) {
      if (start <= 0) return [paragraph];
      continue;
    }
    const end = scope.comparePoint(selected.endContainer, selected.endOffset);
    if (start > 0 || end < 0) continue;
    // At an edge, an endpoint at the first/last character of a neighboring paragraph does not select that paragraph.
    if (start === 0 || end === 0) {
      const overlap = scope.cloneRange();
      if (start === 0) overlap.setStart(selected.startContainer, selected.startOffset);
      if (end === 0) overlap.setEnd(selected.endContainer, selected.endOffset);
      if (!overlap.toString().length && scope.toString().length) continue;
    }
    matches.push(paragraph);
  }
  return matches.length ? matches : paragraphs.slice(-1);
}

export const markCommands = [
  { label: "Bold", command: "bold" }, { label: "Italic", command: "italic" }, { label: "Underline", command: "underline" },
  { label: "Bullets", command: "insertUnorderedList" }, { label: "Numbering", command: "insertOrderedList" },
] as const;
type MarkCommand = typeof markCommands[number]["command"];
export type EditorFormatting = Readonly<{
  align: RichTextAlignment | "mixed";
  kind: ParagraphKind | "mixed";
  marks: readonly MarkCommand[];
}>;
export const defaultEditorFormatting: EditorFormatting = { align: "left", kind: "paragraph", marks: [] };

export function editorFormatting(editor: HTMLElement, range: Range): EditorFormatting {
  const paragraphs = selectedParagraphs(editor, range);
  const first = paragraphs[0];
  const kind = (value: RichTextBlock["kind"]) => value === "h2" || value === "h3" ? value : "paragraph";
  return {
    align: first && paragraphs.every(paragraph => paragraph.align === first.align) ? first.align : "mixed",
    kind: first && paragraphs.every(paragraph => kind(paragraph.kind) === kind(first.kind)) ? kind(first.kind) : "mixed",
    marks: markCommands.filter(({ command }) => document.queryCommandState(command)).map(({ command }) => command),
  };
}
