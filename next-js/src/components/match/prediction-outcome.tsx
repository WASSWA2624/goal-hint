import type { ComponentPropsWithoutRef } from "react";
import { marketDisplayPick, predictionDescription, type MarketDisplayContext } from "@/domain/prediction-label";
import type { Messages } from "@/i18n/messages";

/** A universal display component: server callers retain their formatter without crossing a client boundary. */
export function PredictionOutcome({ messages, selection, context, ...props }: Omit<ComponentPropsWithoutRef<"span">, "children"> & {
  messages: Messages; selection: string; context?: MarketDisplayContext;
}) {
  const label = marketDisplayPick(messages, selection, context);
  const description = predictionDescription(messages, selection, context);
  return <span {...props} title={description} aria-label={description}>{label}</span>;
}
