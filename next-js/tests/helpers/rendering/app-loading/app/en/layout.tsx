import type { ReactNode } from "react";
import { Suspense } from "react";
import AppNavigationLayout from "@/app/[locale]/(app-navigation)/layout";
import { MetadataRecovery } from "@/components/navigation/metadata-recovery";

export default function Layout({ children }: { children: ReactNode }) {
  return <AppNavigationLayout params={Promise.resolve({ locale: "en" })}>
    {children}<Suspense fallback={null}><MetadataRecovery /></Suspense>
  </AppNavigationLayout>;
}
