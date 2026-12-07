import type { ReactNode, SVGProps } from "react";

export type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

/**
 * Decorative 24px stroke icons; adjacent text or accessible names carry meaning.
 * A shared module (no "use client"): Server Components render plain SVG instead of client references.
 */
export function Icon({ children, ...props }: IconProps & { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth={2}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>{children}</svg>;
}

export const UserIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></Icon>;
export const GlobeIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></Icon>;
export const TrophyIcon = (props: IconProps) => <Icon {...props}><path d="M8 3h8v6a4 4 0 0 1-8 0V3ZM8 5H4v2a4 4 0 0 0 4 4M16 5h4v2a4 4 0 0 1-4 4M12 13v7M8 21h8" /></Icon>;
export const GridIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /></Icon>;
export const MonitorIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="4" width="18" height="12" /><path d="M12 16v4M8 20h8" /></Icon>;
export const BellIcon = (props: IconProps) => <Icon {...props}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></Icon>;
export const StarIcon = (props: IconProps) => <Icon {...props}><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" /></Icon>;
export const SearchIcon = (props: IconProps) => <Icon {...props}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icon>;
export const MoonIcon = (props: IconProps) => <Icon {...props}><path d="M20.5 14a8.5 8.5 0 0 1-10.5-10.5A8.5 8.5 0 1 0 20.5 14Z" /></Icon>;
export const SunIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></Icon>;
export const CloseIcon = (props: IconProps) => <Icon {...props}><path d="M6 6l12 12M18 6 6 18" /></Icon>;
export const MaximizeIcon = (props: IconProps) => <Icon {...props}><rect x="5" y="5" width="14" height="14" /></Icon>;
export const RestoreIcon = (props: IconProps) => <Icon {...props}><rect x="5" y="9" width="10" height="10" /><path d="M9 9V5h10v10h-4" /></Icon>;
export const TrashIcon = (props: IconProps) => <Icon {...props}><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" /></Icon>;
export const ChevronDownIcon = (props: IconProps) => <Icon {...props}><path d="m6 9 6 6 6-6" /></Icon>;
export const ChevronLeftIcon = (props: IconProps) => <Icon {...props}><path d="m15 6-6 6 6 6" /></Icon>;
export const ChevronRightIcon = (props: IconProps) => <Icon {...props}><path d="m9 6 6 6-6 6" /></Icon>;
export const CalendarIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="5" width="18" height="16" /><path d="M7 3v4M17 3v4M3 11h18" /></Icon>;
export const ClockIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Icon>;
export const SlidersIcon = (props: IconProps) => <Icon {...props}><path d="M4 7h4M12 7h8M4 17h8M16 17h4M8 4v6M16 14v6" /></Icon>;
export const CheckIcon = (props: IconProps) => <Icon {...props}><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>;
export const SortIcon = (props: IconProps) => <Icon {...props}><path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5" /></Icon>;
export const FilterIcon = (props: IconProps) => <Icon {...props}><path d="M4 5h16l-6.5 7.5V19l-3 1.5v-8L4 5Z" /></Icon>;
export const ResetIcon = (props: IconProps) => <Icon {...props}><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" /></Icon>;
export const RepeatIcon = (props: IconProps) => <Icon {...props}>
  <path d="M3 11a9 9 0 0 1 15.4-5.4L21 8m0-4v4h-4M21 13a9 9 0 0 1-15.4 5.4L3 16m0 4v-4h4" />
</Icon>;
export const InfoIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5h.01" /></Icon>;
export const CircleMinusIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></Icon>;
export const ChipIcon = (props: IconProps) => <Icon {...props}><rect x="6" y="6" width="12" height="12" rx="1" /><path d="M9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3m-11-5h4v4h-4z" /></Icon>;
export const PlugIcon = (props: IconProps) => <Icon {...props}><path d="M9 3v6m6-6v6M7 9h10v3a5 5 0 0 1-5 5v4m0-4a5 5 0 0 1-5-5V9Z" /></Icon>;
export const SparklesIcon = (props: IconProps) => <Icon {...props}><path d="M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9L11 3Zm7 12v6m-3-3h6m-2-15v4m-2-2h4" /></Icon>;
export const HelpIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 5 .5c0 1.5-2.5 2-2.5 3.5M12 16.5h.01" /></Icon>;
export const ShieldIcon = (props: IconProps) => <Icon {...props}><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Z" /></Icon>;
export const ShieldCheckIcon = (props: IconProps) => <Icon {...props}>
  <path d="M12 3c-2.2 1.8-4.5 2.8-8 3v4c0 5 3 8.6 8 11 5-2.4 8-6 8-11V6c-3.5-.2-5.8-1.2-8-3Z" />
  <path d="m8.5 12 2.2 2.2 4.8-4.6" />
</Icon>;
export const DocumentIcon = (props: IconProps) => <Icon {...props}><path d="M14 3H5v18h14V8l-5-5ZM14 3v5h5M8 12h8M8 16h8" /></Icon>;
export const MailIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="5" width="18" height="14" /><path d="m3 6 9 7 9-7" /></Icon>;
export const HomeIcon = (props: IconProps) => <Icon {...props}><path d="M4 11.5 12 5l8 6.5V20h-5v-5H9v5H4v-8.5Z" /></Icon>;
export const DashboardIcon = (props: IconProps) => <Icon {...props}><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" /></Icon>;
export const LiveIcon = (props: IconProps) => <Icon {...props}>
  <circle cx="12" cy="12" r="2.5" /><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 16.2a6 6 0 0 0 0-8.4M5 5a10 10 0 0 0 0 14M19 19a10 10 0 0 0 0-14" />
</Icon>;
/** Finished matches: a completed check. */
export const ResultsIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.75 2.75L16.5 9.5" /></Icon>;
/** A selection slip: square paper with compact checked rows. */
export const SlipIcon = (props: IconProps) => <Icon {...props}><path d="M5 3h14v18H5zM8 8h.01M11 8h5M8 12h.01M11 12h5M8 16h.01M11 16h5" /></Icon>;
export const WrenchIcon = (props: IconProps) => <Icon {...props}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-8 8l-7 7a2.1 2.1 0 0 1-3-3l7-7a6 6 0 0 1 8-8l-3.8 3.8Z" /></Icon>;
export const GearIcon = (props: IconProps) => <Icon {...props}>
  <path d="M10 2.5h4l.6 2.7c.6.2 1.2.5 1.8.8L19 5l2 3.4-2.1 1.8a7.4 7.4 0 0 1 0 3.6l2.1 1.8-2 3.4-2.6-1a7.6 7.6 0 0 1-1.8.8l-.6 2.7h-4l-.6-2.7a7.6 7.6 0 0 1-1.8-.8L5 19l-2-3.4 2.1-1.8a7.4 7.4 0 0 1 0-3.6L3 8.4 5 5l2.6 1a7.6 7.6 0 0 1 1.8-.8L10 2.5Z" />
  <circle cx="12" cy="12" r="3" />
</Icon>;
export const MoreIcon = (props: IconProps) => <Icon {...props}><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></Icon>;
/** Get access page: copy a wallet number, call/chat for help, paste an SMS, attach a screenshot. */
export const CopyIcon = (props: IconProps) => <Icon {...props}><rect x="9" y="9" width="12" height="12" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></Icon>;
export const PhoneIcon = (props: IconProps) => <Icon {...props}><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z" /></Icon>;
export const ChatIcon = (props: IconProps) => <Icon {...props}><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5Z" /></Icon>;
export const WhatsAppIcon = (props: IconProps) => <Icon {...props}><path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l1.9-5.4A8.5 8.5 0 1 1 21 11.5Z" /><path d="m8.2 7.2 1.6 2.5-1.1 1.2a8.6 8.6 0 0 0 4.4 4.1l1.1-1.3 2.5 1.4c-.2 1.6-1.5 2.3-3 1.8-3.5-1-6.4-3.7-7.5-7.1-.4-1.3.5-2.6 2-2.6Z" /></Icon>;
export const TelegramIcon = (props: IconProps) => <Icon {...props}><path d="m21.5 3-4 18-6.3-5-3.6 3 .6-6L3 11 21.5 3Z" /><path d="m8.2 13 9-6-6 9" /></Icon>;
export const GroupIcon = (props: IconProps) => <Icon {...props}><circle cx="9" cy="8" r="3" /><path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M17 15a5 5 0 0 1 4 5v1" /></Icon>;
export const ClipboardIcon = (props: IconProps) => <Icon {...props}><rect x="8" y="2" width="8" height="4" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /></Icon>;
export const ImageIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="3" width="18" height="18" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></Icon>;
export const CameraIcon = (props: IconProps) => <Icon {...props}><path d="M3 7h4l2-3h6l2 3h4v14H3Z" /><circle cx="12" cy="13" r="4" /></Icon>;
export const GiftIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="8" width="18" height="4" /><path d="M12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5" /></Icon>;
export const SignOutIcon = (props: IconProps) => <Icon {...props}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></Icon>;
export const SignInIcon = (props: IconProps) => <Icon {...props}><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" /></Icon>;
export const UserPlusIcon = (props: IconProps) => <Icon {...props}><circle cx="9" cy="8" r="4" /><path d="M2 21v-2a7 7 0 0 1 14 0v2M19 8v6M16 11h6" /></Icon>;
export const DialpadIcon = (props: IconProps) => <Icon {...props}><path d="M6 5h.01M12 5h.01M18 5h.01M6 11h.01M12 11h.01M18 11h.01M6 17h.01M12 17h.01M18 17h.01" strokeWidth={3} /></Icon>;
export const LockIcon = (props: IconProps) => <Icon {...props}><rect x="4" y="11" width="16" height="10" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>;
export const KeyIcon = (props: IconProps) => <Icon {...props}><circle cx="7.5" cy="15.5" r="5.5" /><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3" /></Icon>;
export const CardIcon = (props: IconProps) => <Icon {...props}><rect x="3" y="5" width="18" height="14" /><path d="M3 10h18M7 15h4" /></Icon>;
export const WalletIcon = (props: IconProps) => <Icon {...props}><path d="M3 7a2 2 0 0 1 2-2h13v2M3 7h18v12H3Zm18 4h-5a2 2 0 0 0 0 4h5m-4-2h.01" /></Icon>;
export const TicketIcon = (props: IconProps) => <Icon {...props}><path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4V7ZM14 7v10" /></Icon>;
export const LayersIcon = (props: IconProps) => <Icon {...props}><path d="m12 3 9 5-9 5-9-5 9-5ZM3 13l9 5 9-5" /></Icon>;
export const LayersStackIcon = (props: IconProps) => <Icon {...props}>
  <path d="M12 3 21 8l-9 5-9-5 9-5ZM6.6 10 3 12l9 5 9-5-3.6-2M6.6 14 3 16l9 5 9-5-3.6-2" />
</Icon>;
export const AlignLeftIcon = (props: IconProps) => <Icon {...props}><path d="M4 5h16M4 10h10M4 15h16M4 20h10" /></Icon>;
export const AlignCenterIcon = (props: IconProps) => <Icon {...props}><path d="M4 5h16M7 10h10M4 15h16M7 20h10" /></Icon>;
export const AlignRightIcon = (props: IconProps) => <Icon {...props}><path d="M4 5h16M10 10h10M4 15h16M10 20h10" /></Icon>;
export const AlignJustifyIcon = (props: IconProps) => <Icon {...props}><path d="M4 5h16M4 10h16M4 15h16M4 20h16" /></Icon>;
export const ListIcon = (props: IconProps) => <Icon {...props}><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></Icon>;
export const ChartIcon = (props: IconProps) => <Icon {...props}><path d="M4 20V4M4 20h16M9 16v-5M14 16V8M19 16v-3" /></Icon>;
export const BarChartIcon = (props: IconProps) => <Icon {...props}>
  <path d="M5 20v-4m4.7 4v-8m4.6 8V8m4.7 12V4" />
</Icon>;
export const MarketChartIcon = (props: IconProps) => <Icon {...props}>
  <path d="M3 21h18" />
  <rect x="4" y="13" width="3" height="5" rx="1.5" />
  <rect x="10.5" y="3" width="3" height="15" rx="1.5" />
  <rect x="17" y="9" width="3" height="9" rx="1.5" />
</Icon>;
export const TargetIcon = (props: IconProps) => <Icon {...props}>
  <path d="M10.5 3a9 9 0 1 0 10.1 10.3M10.8 7a5 5 0 1 0 6.2 6.2M12 12l7.5-7.5m0-2v2h2" />
</Icon>;
export const ScaleIcon = (props: IconProps) => <Icon {...props}>
  <path d="M12 4v16m-4 0h8M4 7h16M6 7l-3 7h6L6 7Zm12 0-3 7h6l-3-7ZM3 14a3 3 0 0 0 6 0m6 0a3 3 0 0 0 6 0" />
</Icon>;
export const SoccerBallIcon = (props: IconProps) => <Icon {...props}>
  <circle cx="12" cy="12" r="9" />
  <path fill="currentColor" stroke="none" d="m12 8.5 3.3 2.4-1.3 3.9h-4l-1.3-3.9L12 8.5Z" />
  <path strokeWidth={1.5} d="M12 8.5V3m3.3 7.9 5.2-1.7M14 14.8l3.2 4.5M10 14.8l-3.2 4.5m1.9-8.4L3.5 9.2" />
</Icon>;
export const ArrowUpIcon = (props: IconProps) => <Icon {...props}><path d="M12 19V5M6 11l6-6 6 6" /></Icon>;
export const ArrowDownIcon = (props: IconProps) => <Icon {...props}><path d="M12 5v14M6 13l6 6 6-6" /></Icon>;
export const PencilIcon = (props: IconProps) => <Icon {...props}><path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" /></Icon>;
export const PlusIcon = (props: IconProps) => <Icon {...props}><path d="M12 5v14M5 12h14" /></Icon>;
export const ExpandIcon = (props: IconProps) => <Icon {...props}><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" /></Icon>;
export const DownloadIcon = (props: IconProps) => <Icon {...props}><path d="M12 4v11M7 10l5 5 5-5M4 20h16" /></Icon>;
/** Platform silhouettes inherit the active theme, keeping their shapes legible in both modes. */
export const AndroidIcon = (props: IconProps) => <Icon {...props}>
  <path d="m7 7-2-3m12 3 2-3" strokeWidth={1.5} />
  <path fill="currentColor" stroke="none" fillRule="evenodd" d="M3 16a9 9 0 0 1 18 0H3Zm5.5-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" />
</Icon>;
export const WindowsIcon = (props: IconProps) => <Icon {...props}>
  <path fill="currentColor" stroke="none" d="M3 5.5 10.5 4.5V11H3Zm9-1.2L21 3v8h-9ZM3 12.5h7.5V19L3 18Zm9 0h9V21l-9-1.3Z" />
</Icon>;
export const ShareIcon = (props: IconProps) => <Icon {...props}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4" /></Icon>;
export const AlertIcon = (props: IconProps) => <Icon {...props}><path d="M12 3 2 20h20L12 3ZM12 10v4M12 17h.01" /></Icon>;
export const EyeIcon = (props: IconProps) => <Icon {...props}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></Icon>;
