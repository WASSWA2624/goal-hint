"use client";

import styled from "styled-components";
import { Button, ButtonLink } from "@/components/ui/controls";
import { awaitingCheckoutProof, checkoutRequestLabel, type CheckoutRequest } from "@/domain/checkout";
import { media } from "@/styles/theme";
import { CheckoutActions } from "./checkout-parts";

const Notice = styled.section`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
  h2, p { margin: 0; }
`;
const Actions = styled(CheckoutActions)`
  display: grid;
  ${media.desktop} { display: flex; }
`;

function existingNotice(request: CheckoutRequest) {
  if (awaitingCheckoutProof(request)) return "Your request needs payment proof.";
  if (request.status === "pending" || request.status === "provider-pending") return "You have a pending request.";
  if (request.status === "cancelled") return request.decisionActor === "member"
    ? "You have a cancelled request." : "Your request was cancelled.";
  if (request.status === "rejected") return request.method === "flw" ? "Your payment failed." : "Your payment was rejected.";
  return "Your payment needs attention.";
}

export function CheckoutRequestNotice({ request, href, current = false, busy, onNew }: {
  request: CheckoutRequest; href: string; current?: boolean; busy: boolean; onNew?: (() => void) | undefined;
}) {
  return <Notice data-checkout-status={request.status} data-checkout-request-notice aria-busy={busy}>
    {current ? <header role="status"><h2>{checkoutRequestLabel(request)}</h2></header> : <p role="status">{existingNotice(request)}</p>}
    <Actions>
      <ButtonLink href={href} variant="secondary" prefetch={false}>Manage</ButtonLink>
      {onNew && <Button type="button" variant="secondary" disabled={busy} onClick={onNew}>New purchase</Button>}
    </Actions>
  </Notice>;
}
