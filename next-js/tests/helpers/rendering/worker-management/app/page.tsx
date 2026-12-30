"use client";

import { useState } from "react";
import { TipsterFeedFilters } from "@/components/slips/tipster-feed-filters";
import { parseReportingDate } from "@/domain/calendar";
import { defaultTipsterJoinedSince } from "@/domain/slip-filter-window";
import { SlipAiEditor } from "@/components/admin/slip-ai-editor";
import { WorkerSettingsEditor } from "@/components/admin/worker-settings-editor";
import { RiskSettings } from "@/components/admin/risk-settings";

export default function Page() {
  const [ai, setAi] = useState(false);
  const [workers, setWorkers] = useState(false);
  const [open, setOpen] = useState(false);
  return <main>
    <button onClick={() => setOpen(true)}>Slips filters</button>
    {open && <TipsterFeedFilters id="filters" locale="en" today={parseReportingDate("2026-12-30")} leagues={[]}
      value={{ joinedSince: defaultTipsterJoinedSince }} status="all" period="today" dates={null} sort="live-first" oddsBand="all"
      onClose={() => setOpen(false)} onApply={() => setOpen(false)} />}
    <button onClick={() => setWorkers(!workers)}>Workers</button>
    <button onClick={() => setAi(!ai)}>AI settings</button>
    {ai ? <SlipAiEditor /> : workers ? <WorkerSettingsEditor /> : <RiskSettings />}
  </main>;
}
