"use client";
import styled from "styled-components";
import { textFieldSurface } from "@/components/ui/filled-surfaces";
import type { SupportContactSettings } from "@/domain/support-contacts";
import { paymentSupportLinks, type PaymentSupportContext } from "@/domain/payment-support";
import { ChatIcon, ChevronLeftIcon, ChevronRightIcon, PhoneIcon } from "@/components/ui/icons";
import { media } from "@/styles/theme";
import { WizardActions } from "./payment-wizard";
import { Button, TextInput, focusTreatment } from "@/components/ui/controls";
import { CriteriaDialog, type CriteriaDialogProps } from "@/components/ui/criteria-dialog";
import { ActionLink, HelpTitle } from "./subscribe-styles";

export function CheckoutDialog(props: CriteriaDialogProps) {
  return <CriteriaDialog {...props} />;
}

export const CheckoutPanel = styled.section`
  display: grid; gap: var(--gh-spacing-3); inline-size: 100%; max-inline-size: var(--gh-size-160); min-inline-size: 0;
  margin-inline: auto; padding: var(--gh-spacing-4); border: 0;
  background: ${({ theme }) => theme.color.surface}; border-radius: ${({ theme }) => theme.radius.none};
  h2, h3, p { margin: 0; } form, fieldset { min-inline-size: 0; }
  form { display: grid; gap: var(--gh-spacing-3); } fieldset { margin: 0; padding: var(--gh-spacing-2_5); border: 0; }
  label { overflow-wrap: anywhere; } input, textarea, select { max-inline-size: 100%; }
  textarea { inline-size: 100%; resize: vertical; }
`;
const MaxButton = styled(Button)`
  && { min-inline-size: var(--gh-size-10); padding: 0 var(--gh-spacing-2); font-size: var(--gh-font-secondary); line-height: var(--gh-size-4_5); border-radius: ${({ theme }) => theme.radius.none}; }
`;
export function CheckoutFundingInput({ label, value, maximum, maxLabel, disabled = false, onValueChange }: {
  label: string; value: string; maximum: number; maxLabel: string; disabled?: boolean; onValueChange: (value: string) => void;
}) {
  return <TextInput label={label} type="number" inputMode="numeric" min={0} max={maximum} step={1} value={value} disabled={disabled}
    onChange={event => onValueChange(event.target.value)} trailing={<MaxButton type="button" variant="quiet" aria-label={maxLabel}
      disabled={disabled || maximum === 0 || value !== "" && Number(value) === maximum} onClick={() => onValueChange(String(maximum))}>Max</MaxButton>} />;
}
export const CheckoutActions = styled.div`
  display: flex; flex-wrap: wrap; gap: var(--gh-spacing-2); min-inline-size: 0;
  > button, > a { min-block-size: var(--form-control-height); }
`;
export function CheckoutStepActions({ onBack, onNext, disabled, advanceDisabled, label = "Next" }: {
  onBack: () => void; onNext?: () => void; disabled?: boolean; advanceDisabled?: boolean; label?: string;
}) {
  return <WizardActions>
    <Button type="button" variant="secondary" disabled={disabled} onClick={onBack}><ChevronLeftIcon />Back</Button>
    <Button type={onNext ? "button" : "submit"} disabled={disabled || advanceDisabled} onClick={onNext} data-pay-continue={!!onNext || undefined}>
      {label}{label === "Next" && <ChevronRightIcon />}
    </Button>
  </WizardActions>;
}
export const CheckoutMessage = styled.textarea`
  display: block; box-sizing: border-box; inline-size: 100%; min-inline-size: 0; min-block-size: var(--gh-size-22);
  padding: var(--gh-spacing-2_5); resize: vertical; font: inherit; font-size: var(--gh-font-reading); line-height: var(--gh-size-5_25);
  border: 0; border-radius: ${({ theme }) => theme.radius.control};
  color: ${({ theme }) => theme.color.text}; ${textFieldSurface}
  ${focusTreatment}
`;
const PaymentSupport = styled.section`
  display: grid; gap: var(--gh-spacing-2); min-inline-size: 0;
  margin-block-start: var(--gh-spacing-4); padding-block-start: var(--gh-spacing-3);
  border-block-start: ${({ theme }) => theme.border.thin} solid ${({ theme }) => theme.color.border};
  h3 { margin: 0; }
  > div { display: grid; gap: var(--gh-spacing-2); }
  ${media.desktop} { > div { display: flex; flex-wrap: wrap; } }
`;

export function CheckoutSupport({ settings, context }: {
  settings: SupportContactSettings; context: PaymentSupportContext;
}) {
  const links = paymentSupportLinks(settings, context);
  if (!links.whatsapp && !links.call && !links.text) return null;
  return <PaymentSupport aria-label="Payment support" data-checkout-support>
    <HelpTitle as="h3">Need help with your payment?</HelpTitle>
    <div>
      {links.whatsapp && <ActionLink href={links.whatsapp} variant="secondary" data-analytics-ignore><ChatIcon />WhatsApp admin</ActionLink>}
      {links.call && <ActionLink href={links.call} variant="secondary" data-analytics-ignore><PhoneIcon />Call admin</ActionLink>}
      {links.text && <ActionLink href={links.text} variant="secondary" data-analytics-ignore><ChatIcon />Text admin</ActionLink>}
    </div>
  </PaymentSupport>;
}
