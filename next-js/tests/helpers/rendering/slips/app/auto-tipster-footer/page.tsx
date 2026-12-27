import { BuilderAccess, GeneratedSlipActions } from "@/components/slips/tipster-builder-actions";
import { SlipCard } from "@/components/slips/slip-card";
import { criteria, syntheticBuild } from "../stored";

export default function AutoTipsterFooterFixture() {
  const slip = syntheticBuild(criteria).data?.slips[0];
  if (!slip) throw new Error("The synthetic builder fixture must produce a slip.");
  return <BuilderAccess manualSelected={false}>
    <SlipCard slip={slip} index={0} locale="en" footer={<GeneratedSlipActions slip={slip} locale="en" useDefaultPrice={false} />} />
  </BuilderAccess>;
}
