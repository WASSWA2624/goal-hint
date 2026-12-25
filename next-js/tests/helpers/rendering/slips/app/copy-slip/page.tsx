"use client";

import { SlipAiEditorCopyButton } from "@/components/slips/slip-ai-editor-copy-button";

export default function CopySlipButtonFixture() {
  return <main style={{ padding: "var(--gh-spacing-4)" }}>
    <SlipAiEditorCopyButton compactMobile getJson={bookmaker => JSON.stringify({ bookmaker, matches: [] })} />
  </main>;
}
