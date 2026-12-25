"use client";

import { useId, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { InvitationActions } from "@/components/members/invitation-actions";
import { shareInvitation } from "@/components/members/invitation-share";
import { getInvitationSessionSnapshot, getServerInvitationSessionSnapshot, subscribeMemberSession } from "@/components/members/member-session";
import { CriteriaDialog } from "@/components/ui/criteria-dialog";
import { publicInvitation, referralInvitation } from "@/domain/referral-invitation";
import { createMessages } from "@/i18n/messages";
import { ResponsiveNavigation } from "./responsive-navigation";

/** Both navigation layouts use the private session without changing the shared public HTML. */
export function SessionNavigation({ destinations, locale, ...props }:
  Omit<ComponentProps<typeof ResponsiveNavigation>, "onInviteFriends"> & { locale: string }) {
  const code = useSyncExternalStore(subscribeMemberSession, getInvitationSessionSnapshot, getServerInvitationSessionSnapshot);
  const links = useMemo(() => code === undefined ? null : code === null ? publicInvitation(locale) : referralInvitation(code, locale), [code, locale]);
  const dialogId = useId(), sharing = useRef(false);
  const [fallbackCode, setFallbackCode] = useState<string | null>();
  if (fallbackCode !== undefined && fallbackCode !== code) setFallbackCode(undefined);
  const m = createMessages(locale);

  async function inviteFriends() {
    if (!links || sharing.current || getInvitationSessionSnapshot() !== code) return;
    sharing.current = true;
    try {
      // The platform share call must begin in the activation that opened the menu action.
      if (await shareInvitation(links.invitation) === "failed" && getInvitationSessionSnapshot() === code) setFallbackCode(code);
    } finally { sharing.current = false; }
  }

  return <>
    <ResponsiveNavigation {...props} destinations={destinations} onInviteFriends={links ? inviteFriends : undefined} />
    {links && fallbackCode === code && createPortal(
      <CriteriaDialog id={dialogId} open title={m.text("referrals.invite")} closeLabel={m.text("referrals.close")}
        onCancel={() => setFallbackCode(undefined)} footer={null} hideFooter>
        <InvitationActions locale={locale} links={links} showDeviceShare={false} />
      </CriteriaDialog>, document.body)}
  </>;
}
