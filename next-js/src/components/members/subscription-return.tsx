"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { ButtonLink } from "@/components/ui/controls";
import { AppLoading } from "@/components/navigation/navigation-progress";
import { prepareSubscriptionReturn } from "./subscription-origin";

/** This view is rendered only after the server confirms access. */
export function SubscriptionReturn({ destination }: { destination: string }) {
  const router = useRouter(), started = useRef<string | null>(null);
  useEffect(() => {
    if (started.current === destination) return;
    started.current = destination;
    prepareSubscriptionReturn(destination);
    router.replace(destination);
  }, [destination, router]);
  return <><AppLoading /><ButtonLink href={destination} prefetch={false} replace>Continue</ButtonLink></>;
}
