import { TipsterSlips } from "@/components/slips/tipster-slips";
import { tipsterFeedCriteria } from "@/domain/tipster-feed";
import { PublicShell } from "@/app/_components/public-shell";
import { today } from "../stored";

export default function TipsterFeedFixture() {
  return <PublicShell locale="en" today={today} current="slips" app compact>
    <TipsterSlips initial={tipsterFeedCriteria({})} locale="en" today={today} />
  </PublicShell>;
}
