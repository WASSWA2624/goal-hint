import type { ReactNode } from "react";
import { PublicCommunications } from "@/components/communications/public-communications";

export default function SharedSlipLayout({ children }: { children: ReactNode }) {
  return <>{children}<PublicCommunications /></>;
}
