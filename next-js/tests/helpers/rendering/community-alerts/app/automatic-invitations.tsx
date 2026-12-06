"use client";

import { useEffect } from "react";
import { configureAutomaticCommunications } from "@/components/ui/automatic-modal";

export function FixtureAutomaticInvitations() {
  useEffect(() => { configureAutomaticCommunications(true, 0); }, []);
  return null;
}
