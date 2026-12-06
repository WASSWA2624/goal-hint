"use client";

import { useRef, useState } from "react";
import { PublicCommunications } from "@/components/communications/public-communications";
import { CriteriaDialog } from "@/components/ui/criteria-dialog";
import { protectAutomaticDialogs } from "@/components/ui/automatic-modal-state";
import { Button, TextInput } from "@/components/ui/controls";

export default function CampaignFixture() {
  const [manual, setManual] = useState(false);
  const release = useRef<(() => void) | null>(null);
  return <>
    <main data-campaign-fixture>
      <TextInput label="Draft slip name" />
      <Button type="button" onClick={() => setManual(true)}>Open filters</Button>
      <Button type="button" onClick={() => { release.current ??= protectAutomaticDialogs(); }}>Start protected operation</Button>
      <Button type="button" onClick={() => { release.current?.(); release.current = null; }}>End protected operation</Button>
    </main>
    <CriteriaDialog id="campaign-fixture-filters" open={manual} title="Filters" onCancel={() => setManual(false)} closeLabel="Close filters" footer={null} hideFooter>
      <p>Manual filter dialog</p>
    </CriteriaDialog>
    <PublicCommunications />
  </>;
}
