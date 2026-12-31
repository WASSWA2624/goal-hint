"use client";

import { useState } from "react";
import { TipsterSlipCard, type TipsterCardData } from "@/components/slips/tipster-slip-card";
import { TipsterManagement } from "@/components/admin/tipster-management";
import { BookmakersEditor } from "@/components/admin/bookmakers-editor";
import { refreshMemberSession } from "@/components/members/member-session";
import { TipsterSlips } from "@/components/slips/tipster-slips";
import { tipsterFeedCriteria } from "@/domain/tipster-feed";
import { parseReportingDate } from "@/domain/calendar";
import { Stack } from "@/components/ui/layout";

const card: TipsterCardData = {
  code:"TS0000000000000001", tipsterNickname:"Northfield United Forecasts",tipsterCode:"ZZ0001",
  joinedAt:"2026-11-01",publishedAt:"2026-12-31T08:00:00Z",kickoffAt:Date.parse("2026-12-31T19:00:00Z"),
  priceUgx:0,totalOdds:2.35,averageProbability:.89,selectionCount:2,status:"pending",displayStatus:"not-started",
  performance:{published:20,won:12,settledCount:18,winRate:66.7,rating:7.8},locked:false,purchaseRequired:false,
  paymentStatus:null,own:false,shareable:true,canManageCodes:false,codeCount:2,
};
export default function Page() {
  const [screen,setScreen] = useState("guest");
  const owner = screen === "tipster", admin = screen === "admin";
  return <main>
    <nav>{["guest","member","tipster","admin","directory","bookmakers","feed"].map(key =>
      <button key={key} onClick={() => { setScreen(key); void refreshMemberSession(); }}>{key}</button>)}</nav>
    {screen === "feed" ? <TipsterSlips initial={tipsterFeedCriteria({})} locale="en" today={parseReportingDate("2027-01-01")}
      initialOperationalDay={parseReportingDate("2026-12-31")} /> : screen === "bookmakers" ? <BookmakersEditor /> : screen === "directory" ?
      <TipsterManagement onSectionChange={() => {}} onSettings={() => {}} /> :
      <Stack $gap="sm">{(["pending","won","lost","void","cancelled"] as const).map((status,i) =>
        <TipsterSlipCard key={screen+status} slip={{...card,code:card.code.slice(0,-1)+i,status,
          ...(status !== "pending" && {displayStatus:status}),own:owner,canManageCodes:owner||admin,locked:screen === "guest"}}
          locale="en" signedIn={screen !== "guest"} ordinary={screen==="member"} tipster={owner}
          unsubscribedOrdinary={screen==="member"} onRefresh={() => {}} />)}</Stack>}
  </main>;
}
