"use client";

import { AvailabilitySelect, AvailabilityWarning } from "@/components/ui/bookmaker-availability";

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useTransition, type ComponentProps, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { trackEvent } from "@/components/analytics/tracker";
import { AppBrandBar } from "@/components/navigation/app-brand-bar";
import { FilterDialogContent, FilterDialogSection, FiltersDialog, FilterSection } from "@/components/ui/advanced-filter-dialog";
import { ButtonLink } from "@/components/ui/controls";
import { LockIcon, ResetIcon, SlipIcon } from "@/components/ui/icons";
import { MarketFilterControl } from "@/components/ui/market-filter-dialog";
import { EmptyState } from "@/components/ui/feedback";
import { ShowMore } from "@/components/ui/show-more";
import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { utcInstantFromEpochMilliseconds, type ReportingDate } from "@/domain/calendar";
import { getDateInTimeZone } from "@/domain/device-calendar";
import { builderHref } from "@/domain/navigation";
import { subscriptionHref } from "@/domain/subscription-navigation";
import { publicPolicy } from "@/domain/public-policy";
import { fullDayKickoffTime } from "@/domain/kickoff-time";
import { defaultSlipCriteria, generatedSlipCriteria, parseSlipCriteria, serializeSlipCriteria, SlipCriteriaError, slipInputFields,
  type SlipCriteria, type SlipInputs } from "@/domain/slip-builder";
import { activeSlipMarketOutcomes, setSlipMarketFilterParameters, setSlipMarketGroupAutomatic, setSlipMarketGroupOutcomes, slipMarketFilterDraft,
  toggleSlipMarket, type SlipMarketFilterDraft } from "@/domain/slip-market-filter-draft";
import type { SlipMarketFamily } from "@/domain/slip-markets";
import { createMessages } from "@/i18n/messages";
import { useDeviceTimeZone } from "@/i18n/use-messages";
import type { SlipBuildPageResult } from "@/domain/slip-page";
import { slipPageSize } from "@/domain/slip-pagination";
import { GeneratedSlipActions, useBuilderPublisherAccess } from "./tipster-builder-actions";
import { SlipCard } from "./slip-card";
import { SlipMatchRefreshProvider } from "./slip-match-refresh";
import { useDesktopLayout } from "@/components/ui/use-desktop-layout";
import { commitNumericParameters, criteriaDraft, isDateTimeField, isNumericRange, renderSlipCriteriaFields,
  type BuilderIssue, type NumericRangeField, type SlipCriteriaIssue } from "./slip-criteria-fields";
import { SlipMarketPickerDialog, slipMarketFilterSummary } from "./slip-market-filter-fields";
import { slipNumberErrorMessage } from "./slip-numeric-input";
import { SlipCriteriaSummary } from "./slip-criteria-summary";
import { BuildButton, BuildLink, BuilderFilters, BuilderOptions, SettingsLayout } from "./slip-builder-settings-styles";
import { SavedSlipConfigurations, type ConfigurationChoice } from "./saved-slip-configurations";
import { canonicalSlipConfigurationParameters, datedSlipConfiguration, slipConfigurationCriteria, slipConfigurationIdSchema, type SlipConfiguration } from "@/domain/slip-configurations";
import { UnlockPanel } from "@/components/members/prediction-unlock";
import { BuildActionLabel, BuilderFeedback, BuilderHeader, BuilderPanel, CriteriaError, CriteriaForm, FieldGroup, Note, Results, SlipHeading,
  SlipList, SlipStack } from "./slip-styles";

export type { SlipCriteriaIssue } from "./slip-criteria-fields";

const BuilderResultCard = memo(function BuilderResultCard({ shareCriteria, useDefaultPrice, ...card }: Omit<ComponentProps<typeof SlipCard>, "shareSource"> & {
  shareCriteria: string; useDefaultPrice: boolean;
}) {
  const publisher = useBuilderPublisherAccess();
  return <SlipCard {...card} footer={<GeneratedSlipActions slip={card.slip} locale={card.locale} useDefaultPrice={useDefaultPrice} />}
    {...(publisher ? { shareSource: { source: "builder" as const, criteria: shareCriteria, slipId: card.slip.id } } : {})} />;
});

export function SlipAccessRequired({ locale, showAccount = false, signedIn = false }: { locale: string; showAccount?: boolean; signedIn?: boolean }) {
  return <SlipStack><AppBrandBar locale={locale} showAccount={showAccount} />
    <UnlockPanel locale={locale} signedIn={signedIn} returnTo={builderHref(locale)} target="builder" />
  </SlipStack>;
}

export function SlipBuilderChrome({ locale, showAccount }: { locale: string; showAccount: boolean }) {
  return <>
    <AppBrandBar locale={locale} showAccount={showAccount} />
    <BuilderHeader><SlipHeading>{createMessages(locale).text("slips.title")}</SlipHeading></BuilderHeader>
  </>;
}

type CriteriaGroup = "targets" | "limits" | "kickoff" | "markets";
type BuilderDialog = "advanced" | "markets";
/** Responsive copies keep the action's existing desktop structure and stable dimensions. */
function SlipBuildActionLabel({ locale, restricted }: {
  locale: string; restricted: boolean;
}) {
  const text = createMessages(locale).text(restricted ? "paywall.unlockSlipBuilder" : "slips.build");
  return <BuildActionLabel>
    <span data-action-label="mobile">{text}</span>
    <span data-action-label="desktop">{text}</span>
  </BuildActionLabel>;
}

export function SlipBuilderLoading({ locale, criteria, jointEstimates }: { locale: string; criteria: SlipCriteria; jointEstimates: boolean }) {
  const messages = createMessages(locale), id = useId();
  return <SlipStack data-slip-builder-page aria-busy="true">
    <BuilderPanel data-slip-builder-loading aria-label={messages.text("slips.summary.label")}>
      <CriteriaForm as="div">
        <SettingsLayout>
          <SlipCriteriaSummary locale={locale} criteria={criteria}
            showJoint={jointEstimates || criteria.totalProbMin !== undefined || criteria.totalProbMax !== undefined} />
          <BuilderOptions data-slip-builder-options>
            <div data-slip-criteria-options>
              <BuilderFilters dialogId={`${id}-advanced`} open={false} count={0} disabled>{messages.text("filters.title")}</BuilderFilters>
            </div>
            <div data-criteria-actions data-toolbar-group="actions">
              <BuildButton type="button" disabled><SlipIcon /><SlipBuildActionLabel locale={locale} restricted={false} /></BuildButton>
            </div>
          </BuilderOptions>
        </SettingsLayout>
      </CriteriaForm>
    </BuilderPanel>
    <VisuallyHidden role="status">{messages.text("navigation.loading")}</VisuallyHidden>
  </SlipStack>;
}
const groupFields = {
  targets: ["slips", "totalMin", "totalMax", "teamsMin", "teamsMax"],
  limits: ["oddsMin", "oddsMax", "probMin", "probMax", "totalProbMin", "totalProbMax"],
  kickoff: ["dateFrom", "dateTo", "timeFrom", "timeTo"],
} as const;
const subscribeNever = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

function currentDateInZone(zone: string) {
  return getDateInTimeZone(utcInstantFromEpochMilliseconds(Date.now()), zone);
}

function setExactKickoff(parameters: URLSearchParams, draft: SlipInputs, zone: string) {
  for (const field of groupFields.kickoff) parameters.delete(field);
  parameters.set("start", `${draft.dateFrom}T${draft.timeFrom}`);
  parameters.set("end", `${draft.dateTo}T${draft.timeTo}`);
  parameters.set("tz", zone);
}

function issueGroup(issue: BuilderIssue | null): CriteriaGroup | null {
  if (!issue) return null;
  if (groupFields.targets.some((field) => field === issue.field)) return "targets";
  if (groupFields.limits.some((field) => field === issue.field)) return "limits";
  if (groupFields.kickoff.some((field) => field === issue.field)) return "kickoff";
  return issue.field === "markets" || issue.field === "outcomes" ? "markets" : null;
}

function rangeValue(name: NumericRangeField, value: string | undefined, defaults: SlipCriteria) {
  if (name === "totalMax" && value === "") return Infinity;
  const probability = name.startsWith("prob") || name.startsWith("totalProb");
  const bound = (defaults[name] ?? (name.endsWith("Min") ? 0 : probability ? 100 : Infinity))
    / (name === "totalMin" || name === "totalMax" || name.startsWith("odds") ? 100 : 1);
  return value === undefined || value === "" ? bound : Number(value);
}

type Props = Readonly<{
  locale: string; today: ReportingDate; criteria: SlipCriteria; result: SlipBuildPageResult | null;
  error?: SlipCriteriaIssue | null; initialInputs?: SlipInputs; initialTimeZone?: string; initialMarkets?: readonly SlipMarketFamily[];
  initialOutcomes?: SlipCriteria["outcomes"];
  initialAutomaticTeamGoals?: SlipCriteria["automaticTeamGoals"]; routeDraftKey?: string;
  initialReuse?: boolean; showAccount?: boolean; premiumOnly?: boolean; signedIn?: boolean;
  entryState?: "ready" | "access-unavailable"; hideChrome?: boolean;
  jointEstimates?: boolean;
  providerOdds?: boolean;
  configurationId?: string | null;
}>;

/** The native GET form and enhanced navigation use the same strict criteria parser. */
export function SlipBuilder({ locale, today, criteria, result: receivedResult, error: initialError = null, initialInputs = {}, initialTimeZone, initialMarkets,
  initialOutcomes, initialAutomaticTeamGoals, routeDraftKey, initialReuse, showAccount = false, premiumOnly = false, signedIn = false, jointEstimates = false, configurationId = null,
  providerOdds = publicPolicy.features.providerOdds, entryState = "ready", hideChrome = false }: Props) {
  const messages = createMessages(locale), router = useRouter(), prefix = useId();
  const [clearedResult, setClearedResult] = useState<SlipBuildPageResult | null>(null);
  const result = clearedResult === receivedResult ? null : receivedResult;
  const [pending, startTransition] = useTransition(), [error, setError] = useState<BuilderIssue | null>(initialError);
  const [pagination, setPagination] = useState({ result, page: 1 });
  if (pagination.result !== result) setPagination({ result, page: 1 });
  const desktop = useDesktopLayout();
  const deviceZone = useDeviceTimeZone();
  const recheckAccess = useCallback(() => { startTransition(() => router.refresh()); }, [router]);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem("goal-hint:auto-builder-url");
      if (!window.location.search && saved) {
        const url = new URL(saved, window.location.origin);
        if (url.origin === window.location.origin && url.pathname === builderHref(locale) && url.searchParams.get("build") === "1")
          router.replace(url.pathname + url.search, { scroll: false });
      }
    } catch { /* The default Builder remains available without session storage. */ }
  }, [locale, router]);
  const enhanced = useSyncExternalStore(subscribeNever, clientReady, serverReady);
  const formRef = useRef<HTMLFormElement>(null), errorRef = useRef<HTMLParagraphElement>(null), resultsRef = useRef<HTMLElement>(null);
  const [selectedConfiguration, setSelectedConfiguration] = useState<ConfigurationChoice | null>(() => configurationId ? { id: configurationId } : null);
  const [draftConfiguration, setDraftConfiguration] = useState(selectedConfiguration);
  const savedFiltersId = `${prefix}-saved-filters`;
  const action = builderHref(locale), errorId = `${prefix}-error`, formId = `${prefix}-form`;
  const resetCriteria = { ...generatedSlipCriteria(defaultSlipCriteria(today)), timeFrom: fullDayKickoffTime.from, timeTo: fullDayKickoffTime.to };
  const resetDraft = criteriaDraft(resetCriteria);
  const [draft, setDraft] = useState(() => criteriaDraft(criteria, initialInputs));
  const [appliedCriteria, setAppliedCriteria] = useState(criteria);
  const [kickoffZone, setKickoffZone] = useState(criteria.interval?.zone ?? initialTimeZone);
  const [feedbackKey, setFeedbackKey] = useState(0);
  const initialMarketDraft = () => slipMarketFilterDraft({ markets: initialMarkets ?? criteria.markets,
    outcomes: initialOutcomes ?? criteria.outcomes ?? {}, automaticTeamGoals: initialAutomaticTeamGoals ?? criteria.automaticTeamGoals ?? [] });
  const [marketDraft, setMarketDraft] = useState(initialMarketDraft);
  const [reuse, setReuse] = useState(initialReuse ?? criteria.reuse);
  const [restoredDraft, setRestoredDraft] = useState(false);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const saved = JSON.parse(sessionStorage.getItem("goal-hint:auto-builder") ?? "null") as { draft?: SlipInputs; parameters?: string; reuse?: boolean } | null;
        const savedUrl = sessionStorage.getItem("goal-hint:auto-builder-url");
        const currentUrl = window.location.pathname + window.location.search;
        if ((!window.location.search || savedUrl === currentUrl) && saved?.draft && saved.parameters && typeof saved.reuse === "boolean" &&
          slipInputFields.every(field => saved.draft?.[field] === undefined || typeof saved.draft[field] === "string")) {
          const parsed = generatedSlipCriteria(parseSlipCriteria(new URLSearchParams(saved.parameters), today));
          setDraft(saved.draft); setAppliedCriteria(parsed); setMarketDraft(slipMarketFilterDraft(parsed)); setReuse(saved.reuse);
          setKickoffZone(parsed.interval?.zone);
        }
      } catch { /* Invalid or unavailable session storage leaves the initial criteria intact. */ }
      setRestoredDraft(true);
    });
    return () => { active = false; };
  }, [today, routeDraftKey]);
  useEffect(() => {
    if (!restoredDraft) return;
    try {
      const parameters = serializeSlipCriteria(appliedCriteria);
      setSlipMarketFilterParameters(parameters, marketDraft);
      sessionStorage.setItem("goal-hint:auto-builder", JSON.stringify({ draft, parameters: parameters.toString(), reuse }));
    }
    catch { /* Session storage is optional. */ }
  }, [restoredDraft, draft, appliedCriteria, marketDraft, reuse]);
  const missingKickoff = groupFields.kickoff.find((name) => !draft[name]?.trim());
  const marketsId = `${prefix}-markets`, advancedId = `${prefix}-advanced`;
  const currentParameters = useMemo(() => {
    if (!signedIn || missingKickoff) return null;
    try {
      const parameters = new URLSearchParams();
      if (draft.availability) parameters.set("availability", draft.availability);
      for (const field of slipInputFields) parameters.set(field, draft[field] ?? "");
      if (commitNumericParameters(parameters)) return null;
      setExactKickoff(parameters, draft, kickoffZone ?? publicPolicy.reportingTimeZone);
      setSlipMarketFilterParameters(parameters, marketDraft);
      parameters.set("reuse", reuse ? "1" : "0");
      parameters.set("build", "1");
      const prepared = generatedSlipCriteria(parseSlipCriteria(parameters, today));
      return canonicalSlipConfigurationParameters(serializeSlipCriteria(prepared).toString(), today);
    } catch { return null; }
  }, [signedIn, missingKickoff, draft, marketDraft, reuse, today, kickoffZone]);
  const [activeDialog, setDialogState] = useState<BuilderDialog | null>(() => {
    const group = issueGroup(initialError);
    return group === "markets" ? "markets" : group ? "advanced" : null;
  });
  const marketsOpen = activeDialog === "markets";
  const snapshot = useRef<{ draft: SlipInputs; marketDraft: SlipMarketFilterDraft; reuse: boolean; kickoffZone: typeof kickoffZone } | null>(
    activeDialog ? { draft, marketDraft, reuse, kickoffZone } : null);
  const marketSnapshot = useRef<SlipMarketFilterDraft | null>(marketsOpen ? marketDraft : null);
  const resetPending = useRef(false);
  const [previousRouteDraftKey, setPreviousRouteDraftKey] = useState(routeDraftKey);
  if (previousRouteDraftKey !== routeDraftKey) {
    // Update the existing controls and summary together when a URL or history entry arrives.
    setPreviousRouteDraftKey(routeDraftKey);
    setDraft(criteriaDraft(criteria, initialInputs));
    setAppliedCriteria(criteria);
    setKickoffZone(criteria.interval?.zone ?? initialTimeZone);
    // Keep remembered choices when the server echoes this Builder's submitted criteria.
    if (initialError || activeDialog !== null || configurationId !== (selectedConfiguration?.id ?? null)
      || serializeSlipCriteria(appliedCriteria).toString() !== serializeSlipCriteria(criteria).toString()) setMarketDraft(initialMarketDraft());
    setReuse(initialReuse ?? criteria.reuse);
    const choice = configurationId ? { id: configurationId } : null;
    setSelectedConfiguration(choice);
    setDraftConfiguration(choice);
    setError(initialError);
    const issue = issueGroup(initialError);
    setDialogState(issue === "markets" ? "markets" : issue ? "advanced" : null);
    setClearedResult(null);
    setFeedbackKey(value => value + 1);
  }
  const removeConfiguration = useCallback((id: string) => {
    setSelectedConfiguration(current => current?.id === id ? null : current);
    setDraftConfiguration(current => current?.id === id ? null : current);
    const url = new URL(window.location.href);
    if (url.searchParams.get("configuration") === id) {
      url.searchParams.delete("configuration");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  const updateConfigurationRevision = useCallback((id: string, previousRevision: number, revision: number) => {
    const update = (current: ConfigurationChoice | null) => current?.id === id && (current.revision ?? previousRevision) === previousRevision
      ? { id, revision } : current;
    setDraftConfiguration(update); setSelectedConfiguration(update);
  }, []);
  const loadConfiguration = useCallback((configuration: SlipConfiguration | null) => {
    if (!configuration) { setDraftConfiguration(null); return true; }
    const day = currentDateInZone(deviceZone);
    let next: SlipCriteria;
    try {
      const applied = datedSlipConfiguration(configuration, day, deviceZone);
      next = slipConfigurationCriteria(applied.parameters, day);
    } catch (error) {
      if (error instanceof SlipCriteriaError || error instanceof RangeError) return false;
      throw error;
    }
    const choice = { id: configuration.id, revision: configuration.revision };
    setKickoffZone(next.interval?.zone);
    setDraft(criteriaDraft(next)); setMarketDraft(slipMarketFilterDraft(next)); setReuse(next.reuse);
    setDraftConfiguration(choice);
    setError(null); setFeedbackKey(value => value + 1);
    marketSnapshot.current = null; resetPending.current = false;
    return true;
  }, [deviceZone]);
  useEffect(() => {
    if (!error) return;
    const frame = requestAnimationFrame(() => {
      if ("message" in error) formRef.current?.querySelector<HTMLInputElement>(`[data-slip-numeric-field="${error.field}"]`)?.focus();
      else errorRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [error, activeDialog]);
  const showJoint = jointEstimates || criteria.totalProbMin !== undefined || criteria.totalProbMax !== undefined
    || initialInputs.totalProbMin !== undefined || initialInputs.totalProbMax !== undefined || Boolean(draft.totalProbMin || draft.totalProbMax);
  const invalidMarkets = error?.field === "markets" || error?.field === "outcomes";
  const allAutomatic = resetCriteria.markets.every(family => marketDraft.markets.includes(family) && marketDraft.automatic.includes(family));
  const activeOutcomes = activeSlipMarketOutcomes(marketDraft);
  const marketsSummary = slipMarketFilterSummary(messages, marketDraft.markets, activeOutcomes, marketDraft.automaticTeamGoals);
  const errorGroup = issueGroup(error);
  const marketsTitle = messages.text("slips.dialog.markets"), filtersTitle = messages.text("filters.title");
  const issueDialog = (group: CriteriaGroup | null) => group === "markets" ? "markets" : group ? "advanced" : null;
  function changed(fields: readonly typeof slipInputFields[number][]) {
    return fields.some((name) => isNumericRange(name)
      ? rangeValue(name, draft[name], resetCriteria) !== rangeValue(name, undefined, resetCriteria) : draft[name] !== resetDraft[name]);
  }
  const advancedCount = Number(!!draft.availability) + Number(changed(["oddsMin", "oddsMax"])) + Number(changed(["probMin", "probMax"]))
    + Number(changed(["totalProbMin", "totalProbMax"])) + Number(changed(groupFields.kickoff)) + Number(reuse) + Number(!allAutomatic)
    + Number(changed(["slips"])) + Number(changed(["totalMin", "totalMax"])) + Number(changed(["teamsMin", "teamsMax"]));
  function openDialog(group: BuilderDialog) {
    if (activeDialog === null) {
      setFeedbackKey((current) => current + 1);
      snapshot.current = { draft, marketDraft, reuse, kickoffZone };
      setDraftConfiguration(selectedConfiguration);
    }
    if (group === "markets") marketSnapshot.current = marketDraft;
    setDialogState(group);
  }
  function clearDialogIssue(dialog: BuilderDialog) {
    setError(current => {
      const group = issueGroup(current);
      return group && (dialog === "advanced" || group === "markets") ? null : current;
    });
  }
  function cancelDialog(group: BuilderDialog) {
    const previous = group === "advanced" ? snapshot.current?.marketDraft : marketSnapshot.current;
    if (previous) setMarketDraft(previous);
    if (group === "advanced") {
      setFeedbackKey((current) => current + 1);
      if (snapshot.current) {
        setDraft(snapshot.current.draft); setReuse(snapshot.current.reuse); setKickoffZone(snapshot.current.kickoffZone);
      }
      setDraftConfiguration(selectedConfiguration);
      snapshot.current = null;
      resetPending.current = false;
    }
    clearDialogIssue(group);
    marketSnapshot.current = null;
    setDialogState(group === "advanced" ? null : "advanced");
  }
  function validateCriteria(parameters: URLSearchParams, requireKickoff: boolean): { criteria: SlipCriteria } | { issue: BuilderIssue } {
    if (requireKickoff && missingKickoff) {
      return { issue: { field: missingKickoff, code: missingKickoff.startsWith("time") ? "invalid-time-range" : "invalid-date-range" } };
    }
    const numeric = commitNumericParameters(parameters);
    if (numeric) return { issue: { field: numeric.field, message: slipNumberErrorMessage(messages, numeric.result) } };
    try {
      setSlipMarketFilterParameters(parameters, marketDraft);
      return { criteria: generatedSlipCriteria(parseSlipCriteria(parameters, today)) };
    } catch (issue) {
      if (!(issue instanceof SlipCriteriaError)) throw issue;
      return { issue: isNumericRange(issue.field) ? { field: issue.field, message: messages.text("slips.guard.range") }
        : { field: issue.field, code: issue.code } };
    }
  }
  function applyDialog(group: BuilderDialog) {
    const parameters = serializeSlipCriteria(resetCriteria);
    if (group === "advanced") {
      if (draft.availability) parameters.set("availability", draft.availability);
      for (const name of slipInputFields) parameters.set(name, draft[name] ?? "");
      setExactKickoff(parameters, draft, kickoffZone ?? publicPolicy.reportingTimeZone);
    }
    parameters.set("reuse", reuse ? "1" : "0"); parameters.set("build", "1");
    const validation = validateCriteria(parameters, group === "advanced");
    if ("issue" in validation) {
      setError(validation.issue);
      if (group === "advanced" && issueGroup(validation.issue) === "markets") openDialog("markets");
      return;
    }
    clearDialogIssue(group);
    if (group === "advanced") {
      setAppliedCriteria(validation.criteria);
      try { sessionStorage.setItem("goal-hint:auto-builder", JSON.stringify({ draft, parameters: serializeSlipCriteria(validation.criteria).toString(), reuse })); }
      catch { /* Storage is optional. */ }
      setKickoffZone(validation.criteria.interval?.zone);
      setSelectedConfiguration(draftConfiguration);
      setFeedbackKey((current) => current + 1); snapshot.current = null;
      const params = serializeSlipCriteria(validation.criteria);
      const changedPreset = draftConfiguration?.id !== selectedConfiguration?.id ||
        !!draftConfiguration && params.toString() !== serializeSlipCriteria(appliedCriteria).toString();
      if (changedPreset || resetPending.current) {
        setClearedResult(receivedResult);
        if (draftConfiguration) params.set("configuration", draftConfiguration.id);
        if (changedPreset || window.location.search) window.history.replaceState(null, "", `${action}?${params}`);
      }
      resetPending.current = false;
    }
    marketSnapshot.current = null;
    setDialogState(group === "advanced" ? null : "advanced");
  }
  function resetDialog(group: BuilderDialog) {
    if (group === "advanced") {
      try { sessionStorage.removeItem("goal-hint:auto-builder-url"); } catch { /* Storage is optional. */ }
      setFeedbackKey((current) => current + 1);
      setKickoffZone(undefined); setDraft(resetDraft); setReuse(resetCriteria.reuse);
      setDraftConfiguration(null);
      resetPending.current = true;
    }
    setMarketDraft(slipMarketFilterDraft(resetCriteria));
    clearDialogIssue(group);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || entryState !== "ready" || premiumOnly) return;
    const parameters = new URLSearchParams();
    new FormData(event.currentTarget).forEach((value, key) => { if (typeof value === "string") parameters.append(key, value); });
    const configuration = parameters.get("configuration");
    parameters.delete("configuration");
    const validation = validateCriteria(parameters, true);
    if ("issue" in validation) {
      setError(validation.issue);
      const group = issueDialog(issueGroup(validation.issue));
      if (group) openDialog(group);
      else { snapshot.current = null; marketSnapshot.current = null; setDialogState(null); }
      return;
    }
    const next = serializeSlipCriteria(validation.criteria);
    if (next.toString() !== serializeSlipCriteria(appliedCriteria).toString()) setAppliedCriteria(validation.criteria);
    if (slipConfigurationIdSchema.safeParse(configuration).success) next.set("configuration", configuration!);
    next.set("build", "1"); setError(null); setFeedbackKey((current) => current + 1); trackEvent("slip_build");
    const href = `${action}?${next}`;
    try { sessionStorage.setItem("goal-hint:auto-builder-url", href); } catch { /* Storage is optional. */ }
    startTransition(() => {
      if (`${window.location.pathname}${window.location.search}` === href) router.refresh();
      else router.push(href, { scroll: false });
    });
  }

  function updateField(name: typeof slipInputFields[number], value: string) {
    setDraft((current) => ({ ...current, [name]: value }));
    setError((current) => current && (current.field === name
      || isDateTimeField(name) && current.field.toString().startsWith(name.startsWith("date") ? "date" : "time")
      || isNumericRange(name) && current.field.toString().replace(/(?:Min|Max)$/u, "") === name.replace(/(?:Min|Max)$/u, "")) ? null : current);
  }
  function errorMessage(group: CriteriaGroup | null) {
    return error && "code" in error && errorGroup === group ? <CriteriaError id={errorId} ref={errorRef} tabIndex={-1} role="alert">{messages.text(`slips.error.${error.code}`)}</CriteriaError> : null;
  }
  const data = result?.data, generated = result?.state === "generated" && data !== null && data !== undefined;
  const slips = data?.slips;
  const pageCount = Math.ceil((slips?.length ?? 0) / slipPageSize);
  const page = Math.min(pagination.page, Math.max(1, pageCount));
  const shownSlips = useMemo(() => slips?.slice(0, page * slipPageSize) ?? [], [slips, page]);
  const shareCriteria = generated ? serializeSlipCriteria(criteria).toString() : "";
  const emptyState = result?.state === "generated" ? "data-unavailable" : result?.state;
  const kickoffNoteId = `${prefix}-kickoff-window`;
  const accessRequired = <UnlockPanel locale={locale} signedIn={signedIn} returnTo={action} target="builder" />;
  const { targets, limits: limitsFields, kickoff: kickoffFields, reuse: reuseField } = renderSlipCriteriaFields({
    locale, prefix, draft, resetDraft, error, errorId, feedbackKey, enhanced, showJoint, reuse,
    ...(kickoffZone ? { timeZone: kickoffZone, interval: true } : {}),
    onFieldChange: updateField,
    onKickoffChange: (endpoint, day, minute) => {
      setDraft(current => ({ ...current, [`date${endpoint}`]: day, [`time${endpoint}`]: minute }));
      setError(current => issueGroup(current) === "kickoff" ? null : current);
    },
    onReuseChange: setReuse,
    resetKickoffOnFeedback: true,
  });
  const kickoffContents = <>{kickoffFields}
    <Note id={kickoffNoteId} data-builder-kickoff-window-note>{messages.text("slips.kickoffWindowHint")}</Note>
    {enhanced && <Note>
      {messages.text("slipConfigs.timeZone", { zone: (kickoffZone ?? publicPolicy.reportingTimeZone).replaceAll("_", " ") })}
    </Note>}{errorMessage("kickoff")}</>;

  return <SlipStack data-slip-builder-page aria-busy={pending}>
    {!hideChrome && <SlipBuilderChrome locale={locale} showAccount={showAccount} />}
    <BuilderPanel data-slip-builder-toolbar aria-label={messages.text("slips.summary.label")}>
      <CriteriaForm id={formId} data-enhanced={enhanced} action={action} method="get" ref={formRef} onSubmit={submit} noValidate>
        <input type="hidden" name="build" value="1" />
        {selectedConfiguration && <input type="hidden" name="configuration" value={selectedConfiguration.id} />}
        <FiltersDialog id={advancedId} locale={locale} group="advanced" open={activeDialog !== null} closeLabel={messages.text("filters.close")}
          onReset={() => resetDialog("advanced")} onCancel={() => cancelDialog("advanced")} onApply={() => applyDialog("advanced")}>
          <FilterDialogContent>
            {signedIn && <FilterDialogSection hidden={!enhanced}>
              <SavedSlipConfigurations id={savedFiltersId} locale={locale} currentParameters={currentParameters} appliedId={selectedConfiguration?.id}
                choice={draftConfiguration} onLoad={loadConfiguration} onRemoved={removeConfiguration} onRevisionChanged={updateConfigurationRevision}
                pending={pending} />
            </FilterDialogSection>}
            <FilterDialogSection>{targets}{errorMessage("targets")}</FilterDialogSection>
            <FilterDialogSection><FieldGroup data-criteria-field="limits">
              <VisuallyHidden as="legend">{messages.text("slips.dialog.limits")}</VisuallyHidden>
              {limitsFields}{errorMessage("limits")}
            </FieldGroup></FilterDialogSection>
            <FilterDialogSection><FilterSection data-criteria-field="kickoff" aria-describedby={kickoffNoteId}>
              {kickoffContents}
            </FilterSection></FilterDialogSection>
            <FilterDialogSection><AvailabilitySelect value={draft.availability}
              onChange={value => setDraft(current => ({ ...current, availability: value ?? "" }))} /></FilterDialogSection>
            <FilterDialogSection>{reuseField}</FilterDialogSection>
            <FilterDialogSection hidden={!enhanced}>
              <MarketFilterControl data-criteria-trigger="markets" dialogId={marketsId} open={marketsOpen}
                summary={marketsSummary} aria-invalid={invalidMarkets || undefined} onClick={() => openDialog("markets")}>
                {marketsTitle}
              </MarketFilterControl>
            </FilterDialogSection>
            {!enhanced && <ButtonLink href={action} variant="secondary" prefetch={false}>
              <ResetIcon />{messages.text("feed.filters.resetFilters")}
            </ButtonLink>}
          </FilterDialogContent>
        </FiltersDialog>
        <SlipMarketPickerDialog id={marketsId} locale={locale} messages={messages} open={marketsOpen} enhanced={enhanced}
          draft={marketDraft} activeOutcomes={activeOutcomes} error={errorMessage("markets")} invalidField={error?.field} errorId={errorId}
          onMarketToggle={family => setMarketDraft(current => toggleSlipMarket(current, family))}
          onAutomaticChange={(family, checked, side) => setMarketDraft(current => setSlipMarketGroupAutomatic(current, family, checked, side))}
          onOutcomesChange={(family, selections, checked, side) =>
            setMarketDraft(current => setSlipMarketGroupOutcomes(current, family, selections, checked, side))}
          onReset={() => resetDialog("markets")} onCancel={() => cancelDialog("markets")} onApply={() => applyDialog("markets")} />
        {errorMessage(null)}
        <SettingsLayout>
          <SlipCriteriaSummary locale={locale} criteria={appliedCriteria}
            showJoint={jointEstimates || appliedCriteria.totalProbMin !== undefined || appliedCriteria.totalProbMax !== undefined} />
          <BuilderOptions data-slip-builder-options>
            <div data-slip-criteria-options hidden={!enhanced}>
              <BuilderFilters data-criteria-trigger="advanced" dialogId={advancedId} open={activeDialog !== null}
                count={advancedCount} aria-label={advancedCount ? messages.plural("filters.active", advancedCount) : filtersTitle}
                aria-invalid={!!errorGroup || undefined}
                disabled={pending} onClick={() => openDialog("advanced")}>
                {filtersTitle}
              </BuilderFilters>
            </div>
            <div data-criteria-actions data-toolbar-group="actions">
              {entryState === "access-unavailable" ? <BuildButton data-slip-access-action type="button" disabled={pending} onClick={recheckAccess}>
                <ResetIcon />{messages.text("feed.retry")}
              </BuildButton> : premiumOnly ? <BuildLink data-slip-access-action href={subscriptionHref(signedIn, action)} prefetch={false}>
                <LockIcon /><SlipBuildActionLabel locale={locale} restricted />
              </BuildLink> : <BuildButton data-slip-access-action type="submit" disabled={pending}>
                <SlipIcon /><SlipBuildActionLabel locale={locale} restricted={false} />
              </BuildButton>}
            </div>
          </BuilderOptions>
        </SettingsLayout>
      </CriteriaForm>
    </BuilderPanel>
    <Results ref={resultsRef} data-slip-state={entryState === "ready" ? result?.state ?? "idle" : entryState} aria-busy={pending} aria-label={messages.text("slips.generated")}>
      {generated && <BuilderFeedback role="status" data-slip-build-feedback><p>{messages.plural(
        data.slips.length < criteria.slips ? "slips.generatedFewer" : "slips.generatedCount", data.slips.length,
        { requested: messages.number(criteria.slips) })}</p></BuilderFeedback>}
      {entryState === "access-unavailable" ? <BuilderFeedback role="alert"><p>{messages.text("account.unavailable")}</p></BuilderFeedback>
        : premiumOnly || pending && !generated ? null : generated ? <>
        {!criteria.availability && <AvailabilityWarning picks={shownSlips.flatMap(slip => slip.selections)} />}
        <SlipMatchRefreshProvider slips={shownSlips} enabled={!pending} onAccessRevoked={recheckAccess} accessFallback={accessRequired}
          {...(result.matchStates ? { initialStates: result.matchStates } : {})}>
        <SlipList data-slip-list>{shownSlips.map((slip, index) => {
          const estimatedProbability = data.jointProbabilities?.[slip.id];
          return <BuilderResultCard key={slip.id} slip={slip} index={index} locale={locale} {...(result.matchStates ? { matchStates: result.matchStates } : {})}
            publishedAt={result.asOf}
            shareCriteria={shareCriteria} useDefaultPrice={criteria.availability === "supported"}
            {...(estimatedProbability !== undefined ? { estimatedProbability } : {})} />;
        })}</SlipList>
        </SlipMatchRefreshProvider>
        <ShowMore messages={messages} hasMore={page < pageCount} disabled={pending} scope={result}
          onShowMore={() => setPagination({ result, page: page + 1 })} />
        {pageCount > 1 && <Note>{messages.text("history.showing", { first: messages.number(1), last: messages.number(shownSlips.length), total: messages.number(data.slips.length) })}</Note>}
      </> : <BuilderFeedback>{emptyState ? <EmptyState headingLevel={3} title={messages.text(`slips.state.${emptyState}.title`)}
        description={messages.text(`slips.state.${emptyState}.description`)} /> : <p>{messages.text("slips.emptyPrompt")}</p>}</BuilderFeedback>}
      {result?.searchLimited && <Note>{messages.text("slips.limited")}</Note>}
      {result?.partialCoverage && <Note>{messages.text("slips.partial")}</Note>}
      {result && <Note>{messages.text(desktop ? "slips.generatedAt" : "slips.asOf", { time: messages.reportingInstant(utcInstantFromEpochMilliseconds(result.asOf)) })}</Note>}
      {entryState === "ready" && !result && !providerOdds && <Note>{messages.text("slips.oddsNotice")}</Note>}
      <VisuallyHidden role="status" aria-live="polite">{pending ? messages.text("slips.building") : ""}</VisuallyHidden>
    </Results>
  </SlipStack>;
}
