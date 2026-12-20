"use client";

import { useState } from "react";
import { SettingsPaymentMethods } from "@/components/admin/settings-payment-methods";
import { defaultPaymentRoutes } from "@/domain/payment-markets";
import { SettingsCommunityEditor } from "@/components/admin/settings-community-editor";
import { SettingsSupportEditor } from "@/components/admin/settings-support-editor";
import { PlansEditor } from "@/components/admin/plans-editor";
import { TipsterSlipCard } from "@/components/slips/tipster-slip-card";
import { defaultCommunityLinks } from "@/domain/community";
import type { SupportContact } from "@/domain/support-contacts";
import { plans } from "../../fixture";

const date = "2026-01-15T12:00:00Z";
export default function MarketPreview() {
  const [routes, setRoutes] = useState(defaultPaymentRoutes);
  const [links, setLinks] = useState(defaultCommunityLinks);
  const [visible, setVisible] = useState(true);
  const [contacts, setContacts] = useState<readonly SupportContact[]>([{ id: "sample", phone: "256772123456", label: "Sample",
    enabled: true, network: "other", primary: false, calls: true, whatsapp: true }]);
  return <main>
    <TipsterSlipCard locale="en" signedIn onRefresh={() => {}} slip={{
      code: "TS0123456789ABCDEF", tipsterNickname: "Sample", tipsterCode: "Sample", joinedAt: date, publishedAt: date,
      priceUgx: 2000, locked: true, own: false, purchaseRequired: true, paymentStatus: null, canManageCodes: false,
      status: "pending", shareable: false, selectionCount: 1, totalOdds: 2, averageProbability: null,
      performance: { published: 1, won: 0, settledCount: 0, rating: null, winRate: null },
    }} />
    <SettingsPaymentMethods value={routes} disabled={false} onChange={setRoutes} />
    <SettingsSupportEditor contacts={contacts} disabled={false} onChange={setContacts} />
    <SettingsCommunityEditor value={links} visible={visible} disabled={false} onChange={setLinks} onVisibleChange={setVisible} />
    <PlansEditor initialPlans={plans.map(plan => ({ ...plan, country: "UG", currency: "UGX" }))} />
  </main>;
}
