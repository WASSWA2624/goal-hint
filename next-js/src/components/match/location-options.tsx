import { useMemo, type ComponentProps } from "react";
import { countryOptions, leagueOptions } from "@/domain/feed-presentation";
import type { MatchFeedResponse } from "@/domain/match-feed";
import { createMessages } from "@/i18n/messages";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { feedQueryRules } from "@/domain/feed-query";
import { LocationFields } from "./feed-filter-styles";
import { OptionLogo } from "./filter-parts";

/** Keep the toolbar on the applied countries while the dialog edits its own choices. */
export function useLocationOptions(leagues: MatchFeedResponse["leagues"], countries: readonly string[], locale: string,
  appliedCountries: readonly string[] = countries) {
  const countryList = useMemo(() => countryOptions(leagues)
    .map(option => ({ ...option, icon: <OptionLogo url={option.logoUrl} /> })), [leagues]);
  const scoped = useMemo(() => {
    const unknown = createMessages(locale).text("match.competitionUnknown");
    return (values: readonly string[]) => leagueOptions(leagues, unknown, values)
      .map(option => ({ ...option, icon: <OptionLogo url={option.logoUrl} /> }));
  }, [leagues, locale]);
  const leagueList = useMemo(() => scoped(countries), [countries, scoped]);
  const appliedLeagueList = useMemo(() => countries === appliedCountries ? leagueList : scoped(appliedCountries),
    [appliedCountries, countries, leagueList, scoped]);
  return { countryList, leagueList, appliedLeagueList };
}

type LocationKind = "countries" | "leagues";
type LocationConfirmation = NonNullable<ComponentProps<typeof SearchableSelect>["confirmation"]>;

export function LocationFilters({ messages, countries, leagues, countryList, leagueList, confirmation, noOptionsLabel, onChange }: {
  messages: ReturnType<typeof createMessages>; countries: readonly string[]; leagues: readonly string[];
  confirmation?: (kind: LocationKind) => LocationConfirmation;
  noOptionsLabel?: string | undefined;
  onChange: (kind: LocationKind, values: string[]) => void;
} & Pick<ReturnType<typeof useLocationOptions>, "countryList" | "leagueList">) {
  return <LocationFields data-location-fields>
    {(["countries", "leagues"] as const).map(kind => {
      const label = messages.text(`feed.filters.${kind}`);
      return <SearchableSelect key={kind} label={label} name={kind === "leagues" ? "league" : "country"}
        values={kind === "leagues" ? leagues : countries} options={kind === "leagues" ? leagueList : countryList}
        maximum={kind === "leagues" ? feedQueryRules.maximumLeagues : feedQueryRules.maximumCountries}
        allLabel={messages.text(kind === "leagues" ? "feed.filters.allLeagues" : "feed.filters.allCountries")}
        searchLabel={messages.text("feed.filters.findOption", { label })} emptyLabel={messages.text("feed.filters.noOptionMatches")}
        {...(noOptionsLabel && { noOptionsLabel })}
        {...(confirmation && { confirmation: confirmation(kind) })} onValuesChange={values => onChange(kind, values)} />;
    })}
  </LocationFields>;
}
