import type { ComponentType } from "react";
import { BellIcon, CardIcon, ChartIcon, GiftIcon, GridIcon, KeyIcon, LayersIcon, ListIcon, SlidersIcon, TicketIcon, TrophyIcon, UserIcon, type IconProps } from "@/components/ui/icons";
import type { AdminSection } from "@/domain/admin-navigation";

export const adminSectionIcons: Record<AdminSection, ComponentType<IconProps>> = {
  overview: GridIcon, payments: CardIcon, codes: TicketIcon, users: UserIcon, referrals: GiftIcon,
  "password-requests": KeyIcon, communications: BellIcon, plans: LayersIcon, settings: SlidersIcon, audit: ListIcon, analytics: ChartIcon,
  tipsters: TrophyIcon, bookmakers: TicketIcon,
};
