import { BuilderModeSwitch, TipsterManualBuilder } from "@/components/slips/tipster-manual-builder";
import { PublicShell } from "@/app/_components/public-shell";
import { today } from "../stored";

export default function ManualBuilderRenderingFixture() {
  return <PublicShell locale="en" today={today} current="slips" app compact>
    <h1>Builder · Manual Build</h1>
    <BuilderModeSwitch manualSelected />
    <TipsterManualBuilder locale="en" today={today} />
  </PublicShell>;
}
