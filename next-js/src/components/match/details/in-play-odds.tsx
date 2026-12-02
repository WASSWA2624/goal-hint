"use client";

import { Fragment, memo, useId, useMemo, useState } from "react";
import { PredictionOdds, PredictionOutcome } from "@/components/match/prediction-presentation";
import { SelectInput } from "@/components/ui/controls";
import { Disclosure } from "@/components/ui/disclosure";
import type { BookmakerMarket, PreMatchBookmakerOdds } from "@/domain/bookmaker-odds";
import { total15MarketKey } from "@/domain/extended-markets";
import { displayMarketOddsPrice, type MarketOddsObservation } from "@/domain/in-play-odds";
import { marketSelections, type MarketFamily } from "@/domain/markets";
import { binaryGoalTotalOddsMapping, fullTimeTeamTotalOddsMapping, launchLiveOddsMapping, launchOddsMapping } from "@/domain/odds-markets";
import { marketDisplayName, marketDisplayPick } from "@/domain/prediction-label";
import { Facts, Note, Panel, PanelHeading, type Messages } from "./details-ui";
import { marketName } from "./labels";

const quoteText = ({ label, line }: BookmakerMarket["selections"][number]) => line === null ? label : `${label} ${line}`;

function halfGoalQuote(quote: BookmakerMarket["selections"][number]) {
  const total = /^(Over|Under)(?: (\d+(?:\.\d+)?))?$/u.exec(quote.label);
  const line = quote.line ?? total?.[2];
  if (!total || line === undefined || !/^\d+\.5$/u.test(line) ||
    (total[2] !== undefined && Number(total[2]) !== Number(line))) return null;
  return { selection: total[1]!, line: Number(line) };
}

/** Present established provider identities without modifying the exact price-matching fields. */
function displayQuotes(messages: Messages, market: BookmakerMarket, live: boolean) {
  const { betId, name } = market;
  const matches = (entry: { betId: number; betName: string }) => entry.betId === betId && entry.betName === name;
  const liveFamily = live ? (Object.keys(launchLiveOddsMapping) as MarketFamily[]).find(family => {
    const entry = launchLiveOddsMapping[family];
    return entry.id === betId && entry.name === name;
  }) : undefined;
  const preMatch = live ? undefined : launchOddsMapping.find(matches);
  const period = !live && matches(binaryGoalTotalOddsMapping["half-time"]) ? "half-time" : undefined;
  const team = live ? undefined : Object.entries(fullTimeTeamTotalOddsMapping).find(([, entry]) => matches(entry))?.[0];
  const family = liveFamily ?? preMatch?.family ?? (period || team ? "total-goals" : undefined);
  const totals = family === "total-goals" ? market.selections.map(halfGoalQuote) : null;
  // Whole and quarter lines can carry payout semantics that this provider row does not establish.
  const known = family && (!totals || totals.every(total => total !== null));
  const selectionLabel = (quote: BookmakerMarket["selections"][number], index: number) => {
    if (!known) return quoteText(quote);
    const total = totals?.[index];
    if (total) return marketDisplayPick(messages, total.selection, { market: family, line: total.line });
    if (quote.line === null) {
      const selection = liveFamily ? marketSelections[liveFamily][(launchLiveOddsMapping[liveFamily].labels as readonly string[]).indexOf(quote.label)]
        : Object.entries(preMatch?.selections ?? {}).find(([, label]) => label === quote.label)?.[0];
      if (selection) return marketDisplayPick(messages, selection, { market: family });
    }
    return quoteText(quote);
  };
  return { ...market, displayName: known ? marketDisplayName(messages, { market: family,
    ...(period ? { period } : {}), ...(team ? { scope: team } : {}) }) : name,
  selections: market.selections.map((quote, index) => ({ ...quote, displayLabel: selectionLabel(quote, index) })) };
}
type DisplayedQuote = ReturnType<typeof displayQuotes>["selections"][number];

function QuotedSelections({ selections }: { selections: readonly DisplayedQuote[] }) {
  return selections.map(({ label, line, price, displayLabel }, index) => <Fragment key={JSON.stringify([label, line])}>
    {index > 0 && " · "}<span data-bookmaker-selection>{displayLabel}
      <PredictionOdds odds={displayMarketOddsPrice(price)} /></span>
  </Fragment>);
}

function QuotedSelectionDisclosure({ selections, messages }: { selections: readonly DisplayedQuote[]; messages: Messages }) {
  const [open, setOpen] = useState(false);
  return <Disclosure $plain onToggle={(event) => setOpen(event.currentTarget.hasAttribute("open"))}>
    <summary>{messages.text(open ? "touchline.hidePrices" : "touchline.showPrices")}</summary>
    {open && <QuotedSelections selections={selections} />}
  </Disclosure>;
}

const BookmakerMarketRows = memo(function BookmakerMarketRows({ markets, messages, search, live = false }: {
  markets: readonly BookmakerMarket[]; messages: Messages; search: string; live?: boolean;
}) {
  const presented = useMemo(() => markets.map(market => displayQuotes(messages, market, live)), [markets, messages, live]);
  const shown = useMemo(() => {
    const needle = search.normalize("NFC").trim().toLocaleLowerCase();
    if (!needle) return presented;
    const matches = (...labels: string[]) => labels.some(text => text.toLocaleLowerCase().includes(needle));
    return presented.flatMap((market) => {
      if (matches(market.name, market.displayName)) return [market];
      const selections = market.selections.filter(quote => matches(quote.displayLabel, quoteText(quote)));
      return selections.length ? [{ ...market, selections }] : [];
    });
  }, [presented, search]);
  if (!shown.length) return <Note>{messages.text("details.noMarketMatch", { query: search })}</Note>;
  return <Facts>{shown.map(({ betId, displayName, selections }) => <Fragment key={betId}>
    <dt data-bookmaker-market={betId}>{displayName}</dt>
    <dd>{selections.length > 12 ? <QuotedSelectionDisclosure selections={selections} messages={messages} />
      : <QuotedSelections selections={selections} />}</dd>
  </Fragment>)}</Facts>;
});

export function BookmakerOddsPanel({ observation, messages, search }: { observation: PreMatchBookmakerOdds; messages: Messages; search: string }) {
  const heading = useId(), [bookmaker, setBookmaker] = useState<number | null>(null);
  const book = observation.books.find(({ bookmakerId }) => bookmakerId === bookmaker) ?? observation.books[0]!;
  const title = messages.text(observation.kind === "closing" ? "touchline.closingOdds"
    : observation.kind === "historical-pre-match" ? "touchline.recoveredOdds" : "touchline.preMatchOdds");
  const bookName = ({ bookmakerId, name }: PreMatchBookmakerOdds["books"][number]) =>
    name ?? messages.text("touchline.bookmakerNumber", { id: messages.number(bookmakerId, { useGrouping: false }) });
  return <Panel as="section" aria-labelledby={heading} data-market-odds={observation.kind}>
    <PanelHeading id={heading}>{title}{observation.books.length === 1 ? <> · {bookName(book)}</> : null}</PanelHeading>
    {observation.books.length > 1 && <SelectInput label={messages.text("touchline.bookmaker")} value={book.bookmakerId}
      onChange={(event) => setBookmaker(Number(event.currentTarget.value))}>
      {observation.books.map((entry) => <option key={entry.bookmakerId} value={entry.bookmakerId}>
        {bookName(entry)}
      </option>)}
    </SelectInput>}
    <BookmakerMarketRows key={book.bookmakerId} markets={book.markets} messages={messages} search={search} />
    {observation.limited && <Note>{messages.text("touchline.oddsDisplayLimit")}</Note>}
  </Panel>;
}

export function MarketOddsPanel({ kind, observation, messages, search = "" }: { kind: MarketOddsObservation["kind"];
  observation?: Pick<MarketOddsObservation, "prices"> | null | undefined; messages: Messages; search?: string }) {
  const heading = useId();
  if (!observation || observation.prices.state === "unavailable") return null;
  return <Panel as="section" aria-labelledby={heading} data-market-odds={kind}>
    <PanelHeading id={heading}>{messages.text(kind === "in-play" ? "details.odds" : "touchline.preMatchOdds")}</PanelHeading>
    {observation.prices.state === "suspended" ? <Note role="status">{messages.text("touchline.inPlayOddsSuspended")}</Note>
      : observation.prices.providerMarkets ? <BookmakerMarketRows markets={observation.prices.providerMarkets} messages={messages} search={search} live={kind === "in-play"} />
      : <Facts>{observation.prices.markets.map(({ family, selections }) => <Fragment key={family}>
        <dt>{marketName(messages, family)}</dt>
        <dd>{selections.map(({ selection, price }, index) => <Fragment key={selection}>
          {index > 0 && " · "}<PredictionOutcome messages={messages} selection={selection} /><PredictionOdds odds={displayMarketOddsPrice(price)} />
        </Fragment>)}</dd>
      </Fragment>)}
      {observation.prices.total15Prices && <>
        <dt>{marketDisplayName(messages, { marketKey: total15MarketKey })}</dt><dd>
          {observation.prices.total15Prices.map(({ selection, price }, index) => <Fragment key={selection}>
            {index > 0 && " · "}{marketDisplayPick(messages, selection, { marketKey: total15MarketKey })}
            <PredictionOdds odds={displayMarketOddsPrice(price)} />
          </Fragment>)}
        </dd>
      </>}
      </Facts>}
  </Panel>;
}
