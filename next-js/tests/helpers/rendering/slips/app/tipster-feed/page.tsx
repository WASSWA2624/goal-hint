import { TipsterSlips } from "@/components/slips/tipster-slips";
import { PublicShell } from "@/app/_components/public-shell";
import { today } from "../stored";

export default function TipsterFeedFixture() {
  return <PublicShell locale="en" today={today} current="slips" app compact>
    <TipsterSlips locale="en" today={today} />
  </PublicShell>;
}
