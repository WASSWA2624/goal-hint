"use client";

import { useMemo } from "react";
import { CatalogueMarketPicker, MarketPickerStatus } from "@/components/ui/catalogue-market-picker";
import { TextButton } from "@/components/ui/controls";
import { MarketFilterChoice, MarketFilterChoices, marketAllCheck, marketFilterCategoryLabel } from "@/components/ui/market-filter-dialog";
import { activeFeedMarketPicks, applyFeedMarketEditor, setFeedMarketGroupAll, setFeedMarketGroupAutomatic, setFeedMarketPick,
  type FeedMarketDraft, type FeedMarketEditor } from "@/domain/feed-market-filter-draft";
import { isMatchesMarketChooserPick, matchesMarketChooserGroups, matchesMarketPicksForGroup, supportsMatchesMarketAutomatic } from "@/domain/feed-market-chooser";
import { feedMarketPickIdentity, feedPicksForMarketGroup, type FeedMarketGroupId, type FeedMarketPick } from "@/domain/feed-market-picks";
import { isAnyMarkets } from "@/domain/feed-query";
import { searchPublishedMarkets } from "@/domain/market-filter-search";
import { marketDisplayName } from "@/domain/prediction-label";
import { predictionMarketFilterOptions } from "@/domain/prediction-market-filter-options";
import { publicPolicy } from "@/domain/public-policy";
import { createMessages, type Messages } from "@/i18n/messages";

function groupLabel(messages: Messages, group: FeedMarketGroupId) {
  switch (group) {
    case "home-team-goals": return marketDisplayName(messages, { market: "team-goals", scope: "home" });
    case "away-team-goals": return marketDisplayName(messages, { market: "team-goals", scope: "away" });
    case "match-result": case "double-chance": case "total-goals": case "both-teams-to-score": case "team-goals":
      return marketFilterCategoryLabel(messages, group);
    default: {
      const pick = feedPicksForMarketGroup(group)[0];
      return (pick && feedMarketPickIdentity(pick)?.definition.label) || group;
    }
  }
}

export function feedMarketLabels(messages: Messages, value: FeedMarketDraft) {
  const automatic = messages.text("slips.automatic");
  const modes = value.marketAutomatic?.map(group => group === "all" ? messages.text("feed.filters.marketAutomaticAll") : `${groupLabel(messages, group)} (${automatic})`)
    ?? (isAnyMarkets(value.markets) ? [] : value.markets.map(family => groupLabel(messages, family)));
  const all = (value.marketAll ?? []).map(group => `${groupLabel(messages, group)} (${messages.text("feed.filters.allPicks")})`);
  const outcomes = predictionMarketFilterOptions(messages, value.marketPicks ?? [])
    .map(({ id, label, accessibleLabel }) => id.includes("~") ? accessibleLabel : label);
  const excluded = (value.marketExcluded ?? []).map(group => messages.text("feed.filters.marketExcludedGroup", { market: groupLabel(messages, group) }));
  return [...modes, ...all, ...outcomes, ...excluded];
}

const chooserGroups = new Set(matchesMarketChooserGroups);

export function FeedMarketPickerDialog({ id, locale, editor, value, locked, publishedMarkets, marketsUnavailable, onRetry,
  onChange, onApply, onReset, onCancel }: {
  id: string; locale: string; editor: FeedMarketEditor | null; value: FeedMarketDraft; locked: boolean;
  publishedMarkets?: readonly FeedMarketPick[] | undefined;
  marketsUnavailable?: boolean | undefined; onRetry: () => void;
  onChange: (editor: FeedMarketEditor) => void; onApply: (value: FeedMarketDraft) => void; onReset: () => void; onCancel: () => void;
}) {
  const messages = useMemo(() => createMessages(locale), [locale]);
  const open = editor !== null;
  const selectedIds = editor && !locked ? activeFeedMarketPicks(editor) : [];
  const next = editor ? applyFeedMarketEditor(editor, locked) : null;
  // Locked views show public labels. The endpoint still authorizes exact selection.
  const choicesReady = publishedMarkets !== undefined;
  const showCatalogue = locked || choicesReady;
  const selected = new Set(selectedIds), automatic = new Set(editor?.automatic);
  const kept = predictionMarketFilterOptions(messages, selectedIds.filter(pick => !showCatalogue || !isMatchesMarketChooserPick(pick)));
  const currentLegacyAutomatic = locked ? [] : editor?.automatic.filter(group => !chooserGroups.has(group)) ?? [];
  const legacyWildcard = editor?.original.marketAutomatic?.[0] === "all" && currentLegacyAutomatic.length > 0;

  function retainedResults(query: string) {
    if (!editor) return null;
    const outcomes = searchPublishedMarkets(kept, query);
    const groups = legacyWildcard ? [] : currentLegacyAutomatic.map(group => ({
      group, label: `${groupLabel(messages, group)} (${messages.text("slips.automatic")})`,
    })).filter(({ label }) => label.toLowerCase().includes(query.trim().toLowerCase()));
    if (!outcomes.length && !groups.length) return null;
    return <fieldset>
      <legend>{messages.text("feed.filters.retainedMarketOutcomes")}</legend>
      {groups.map(({ group, label }) => <MarketFilterChoice key={group}>
        <input type="checkbox" checked onChange={() => onChange(setFeedMarketGroupAutomatic(editor, group, false))} />
        {label}
      </MarketFilterChoice>)}
      {outcomes.map(({ id, accessibleLabel }) => <MarketFilterChoice key={id} data-market-outcome={id}>
        <input type="checkbox" checked onChange={() => onChange(setFeedMarketPick(editor, id, false))}
          title={messages.text("feed.filters.marketUnavailableSelection")} />
        {accessibleLabel}
      </MarketFilterChoice>)}
    </fieldset>;
  }

  return <CatalogueMarketPicker id={id} locale={locale} open={open} showCatalogue={showCatalogue} locked={locked} selectedIds={selectedIds}
    resultsBusy={!locked && !choicesReady && !marketsUnavailable}
    onReset={onReset} onApply={() => { if (next) onApply(next); }} onCancel={onCancel} applyDisabled={!next}
    onPick={(pick, checked) => { if (editor) onChange(setFeedMarketPick(editor, pick, checked)); }}
    groupModes={group => editor ? {
      all: { checked: marketAllCheck(matchesMarketPicksForGroup(group), selected), disabled: !choicesReady,
        onChange: checked => onChange(setFeedMarketGroupAll(editor, group, checked)) },
      automatic: { checked: automatic.has(group), disabled: !automatic.has(group) && !supportsMatchesMarketAutomatic(group),
        onChange: checked => onChange(setFeedMarketGroupAutomatic(editor, group, checked)) },
    } : undefined}
    categoryEnabled={family => locked && editor ? {
      checked: editor.enabled.includes(family), disabled: family === "team-goals",
      onChange: event => onChange({ ...editor, enabled: event.currentTarget.checked
        ? [...new Set([...editor.enabled, family])] : editor.enabled.filter(group => group !== family), edited: true }),
    } : undefined}
    additionalResults={retainedResults}
    status={<>
      {locked ? <MarketPickerStatus role="status">{messages.text("feed.filters.publishedOutcomesLocked")}</MarketPickerStatus>
        : !choicesReady && <MarketPickerStatus role="status">
          {messages.text(marketsUnavailable ? "feed.filters.marketsUnavailable" : "feed.filters.marketsLoading")}
          {marketsUnavailable && <>{" "}<TextButton onClick={onRetry}>{messages.text("feed.retry")}</TextButton></>}
        </MarketPickerStatus>}
      {!next && <MarketPickerStatus role="status">{messages.text("feed.filters.chooseMarketOutcome")}</MarketPickerStatus>}
      {legacyWildcard && <MarketPickerStatus>{messages.text("feed.filters.retainedAutomaticMarkets")}</MarketPickerStatus>}
    </>}
    fallback={<>
      <MarketFilterChoices>{value.marketAutomatic === undefined && !value.marketAll?.length && publicPolicy.markets.map(family => {
        const checked = !isAnyMarkets(value.markets) && value.markets.includes(family);
        return <MarketFilterChoice key={family}>
          <input type="checkbox" name="market" value={family} defaultChecked={checked} />
          {marketFilterCategoryLabel(messages, family)}
        </MarketFilterChoice>;
      })}</MarketFilterChoices>
      {!locked && !!value.marketPicks?.length && <input type="hidden" name="marketPick" value={value.marketPicks.join(",")} />}
      {!locked && value.marketAutomatic !== undefined && <input type="hidden" name="marketAuto" value={value.marketAutomatic.join(",")} />}
      {!locked && !!value.marketAll?.length && <input type="hidden" name="marketAll" value={value.marketAll.join(",")} />}
      {!locked && !!value.marketExcluded?.length && <input type="hidden" name="marketOff" value={value.marketExcluded.join(",")} />}
    </>} />;
}
