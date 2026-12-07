"use client";

import Link from "@/components/navigation/navigation-link";
import { useId, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import styled, { css } from "styled-components";
import { media } from "@/styles/theme";
import { createMessages } from "@/i18n/messages";
import { Icon } from "./icons";
import { filledAction, filledField } from "./filled-surfaces";
import { controlHeight } from "./control-layout";
import { FloatingField } from "./floating-field";

export type ButtonVariant = "primary" | "secondary" | "quiet";

export type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: ButtonVariant;
  size?: "normal" | "large";
};

export type ButtonLinkProps = ComponentPropsWithRef<typeof Link> & {
  variant?: ButtonVariant;
  size?: "normal" | "large";
};

type DocumentButtonLinkProps = ComponentPropsWithRef<"a"> & Pick<ButtonLinkProps, "variant" | "size">;

export type TextLinkProps = ComponentPropsWithRef<typeof Link>;
export type TextButtonProps = ComponentPropsWithRef<"button">;

type FieldContent = {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
};

export type TextInputProps = Omit<ComponentPropsWithRef<"input">, "children"> & FieldContent & {
  leading?: ReactNode;
  /** A control at the field's end, such as a Paste button. */
  trailing?: ReactNode;
};
export type SelectInputProps = ComponentPropsWithRef<"select"> & FieldContent & { fitOptions?: boolean };

/** Exported, like the field parts below, for `./phone-input`: PhoneInput lives apart so its phone metadata loads only with a phone field. */
export const focusTreatment = css`
  &:focus-visible {
    outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus};
    outline-offset: ${({ theme }) => theme.border.focusOffset};
  }
`;

/** Actions and fields share one height on every screen. */
const buttonTreatment = css<{ $variant: ButtonVariant; $large?: boolean }>`
  display: inline-flex;
  box-sizing: border-box;
  align-items: center;
  justify-content: center;
  gap: var(--gh-spacing-1_5);
  ${controlHeight}
  min-inline-size: ${({ theme }) => theme.control.compactHeight};
  max-inline-size: 100%;
  padding-block: ${({ theme }) => theme.space.xs};
  padding-inline: var(--gh-spacing-3);
  border: 0;
  border-radius: ${({ theme }) => theme.radius.control};
  font: inherit;
  font-size: ${({ theme }) => theme.typography.scale.body};
  font-weight: ${({ theme }) => theme.typography.weight.bold};
  line-height: var(--gh-leading-heading);
  text-align: center;
  text-decoration: none;
  white-space: normal;
  overflow-wrap: anywhere;
  cursor: pointer;
  ${media.desktop} {
    gap: ${({ theme }) => theme.space.sm};
    min-inline-size: ${({ theme }) => theme.control.minHeight};
    padding-inline: ${({ theme }) => theme.space.md};
    font-size: inherit;
  }

  ${({ theme, $variant }) => {
    switch ($variant) {
      case "secondary":
        return css`
          ${filledAction}
        `;
      case "quiet":
        return css`
          color: ${theme.color.link};
          background: ${theme.action.quietBackground};

          ${media.hover} {
            &:hover {
              color: ${theme.color.brandHover};
              background: ${theme.action.quietHoverBackground};
            }
          }
        `;
      default:
        return css`
          color: ${theme.color.onAction};
          background: ${theme.gradient.action};

          ${media.hover} {
            &:hover {
              background: ${theme.gradient.actionHover};
            }
          }
        `;
    }
  }}

  ${({ $large, theme }) => $large && css`
    min-inline-size: var(--gh-size-12);
    border-radius: ${theme.radius.surface};
    font-size: ${theme.typography.scale.body};
    ${media.desktop} { font-size: ${theme.typography.scale.body}; }
  `}
  ${focusTreatment}
`;

const ButtonControl = styled.button<{ $variant: ButtonVariant; $large?: boolean }>`
  ${buttonTreatment}

  &:disabled {
    color: ${({ theme }) => theme.color.disabledText};
    background: ${({ theme }) => theme.color.disabledSurface};
    cursor: not-allowed;
  }
`;

const ButtonAnchor = styled(Link)<{ $variant: ButtonVariant; $large?: boolean }>`
  ${buttonTreatment}
`;

const DocumentButtonAnchor = styled.a<{ $variant: ButtonVariant; $large?: boolean }>`
  ${buttonTreatment}
`;

const textActionTreatment = css`
  display: inline-flex;
  align-items: center;
  ${controlHeight}
  max-inline-size: 100%;
  color: ${({ theme }) => theme.color.link};
  font-weight: ${({ theme }) => theme.typography.weight.medium};
  text-decoration: underline;
  text-underline-offset: var(--gh-relativeSize-0_2);
  overflow-wrap: anywhere;

  ${media.hover} {
    &:hover { color: ${({ theme }) => theme.color.brandHover}; }
  }

  ${focusTreatment}
`;

const TextAnchor = styled(Link)`${textActionTreatment}`;

const TextButtonControl = styled.button`
  padding: 0;
  border: 0;
  border-radius: ${({ theme }) => theme.radius.none};
  background: transparent;
  font: inherit;
  text-align: start;
  cursor: pointer;
  ${textActionTreatment}

  &:disabled {
    color: ${({ theme }) => theme.color.disabledText};
    cursor: not-allowed;
  }
`;

export const Field = styled.div.attrs<{ "data-control-field"?: string }>({ "data-control-field": "" })`
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: ${({ theme }) => theme.space.xs};
  min-inline-size: 0;
  max-inline-size: 100%;
`;

export const FieldLabel = styled.label`
  color: ${({ theme }) => theme.color.text};
  font-size: ${({ theme }) => theme.typography.scale.body};
  font-weight: ${({ theme }) => theme.typography.weight.medium};
  line-height: var(--gh-leading-label);
  overflow-wrap: anywhere;
  ${media.desktop} { font-size: inherit; line-height: inherit; }
`;

/** Font size stays inherited; on iOS below desktop the global rule sets text fields to 16px and SelectControl adds its own, so focus never zooms. */
const inputTreatment = css<{ $invalid: boolean }>`
  display: block;
  box-sizing: border-box;
  inline-size: 100%;
  min-inline-size: 0;
  ${controlHeight}
  padding-block: var(--gh-spacing-1_5);
  padding-inline: ${({ theme }) => theme.space.sm};
  color: ${({ theme }) => theme.color.text};
  ${filledField}
  ${({ theme, $invalid }) => $invalid && css`
    &, &:hover, &:focus-within {
      color: ${theme.color.outcome.incorrect.text};
    }
  `}
  border-radius: ${({ theme }) => theme.radius.control};
  font: inherit;
  line-height: var(--gh-leading-heading);
  ${media.desktop} {
    padding-block: ${({ theme }) => theme.space.sm};
    line-height: ${({ theme }) => theme.typography.lineHeight.body};
  }

  &:disabled {
    color: ${({ theme }) => theme.color.disabledText};
    cursor: not-allowed;
  }

  ${focusTreatment}
`;

export const InputControl = styled.input<{ $invalid: boolean; $leading?: boolean; $trailing?: boolean }>`
  ${inputTreatment}
  ${({ $leading }) => $leading && css`padding-inline-start: var(--gh-spacing-9_5);`}
  ${({ $trailing }) => $trailing && css`padding-inline-end: var(--gh-spacing-23);`}
  &[data-phone-input] { font-size: var(--gh-font-section); letter-spacing: var(--gh-tracking-relaxed); }

  &::placeholder {
    color: ${({ theme }) => theme.color.mutedText};
    opacity: 1;
  }
  &[data-password-input]::-ms-reveal { display: none; }
`;
const PasswordToggle = styled(Button)`
  && {
    position: relative;
    inline-size: var(--gh-size-11); min-inline-size: var(--gh-size-11); min-block-size: 0; padding: 0;
    border: 0; border-radius: calc(${({ theme }) => theme.radius.control} - var(--gh-size-0_25)); background: transparent;
    color: ${({ theme }) => theme.color.link};
    &:disabled { color: ${({ theme }) => theme.color.disabledText}; }
  }
`;

const SelectControl = styled.select<{ $invalid: boolean }>`
  ${inputTreatment}
  padding-inline-end: ${({ theme }) => theme.space.lg};
  /* The global iOS rule covers text fields only; selects under 16px also zoom on focus. */
  @supports (-webkit-touch-callout: none) { ${media.belowDesktop} { font-size: var(--gh-font-section); } }
`;

export const FieldMessage = styled.div<{ $error?: boolean }>`
  color: ${({ theme, $error }) =>
    $error ? theme.color.outcome.incorrect.text : theme.color.mutedText};
  font-size: ${({ theme }) => theme.typography.scale.secondary};
  line-height: var(--gh-leading-compact);
  overflow-wrap: anywhere;
  ${media.desktop} {
    font-size: ${({ theme }) => theme.typography.size.small};
    line-height: ${({ theme }) => theme.typography.lineHeight.body};
  }
`;

type FieldAccessibility = Pick<
  ComponentPropsWithRef<"input">,
  "id" | "aria-describedby" | "aria-invalid"
> & Pick<FieldContent, "hint" | "error">;

export function hasContent(value: ReactNode): boolean {
  return value !== undefined && value !== null && value !== false && value !== "";
}

export function useFieldAccessibility(props: FieldAccessibility) {
  const generatedId = useId();
  const id = props.id || `gh-field-${generatedId}`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const hasHint = hasContent(props.hint);
  const hasError = hasContent(props.error);
  const invalid = hasError ? true : props["aria-invalid"];
  const descriptions = new Set(props["aria-describedby"]?.split(/\s+/).filter(Boolean));

  if (hasHint) descriptions.add(hintId);
  if (hasError) descriptions.add(errorId);

  return {
    id,
    hintId,
    errorId,
    hasHint,
    hasError,
    invalid,
    isInvalid: invalid !== undefined && invalid !== false && invalid !== "false",
    describedBy: descriptions.size > 0 ? [...descriptions].join(" ") : undefined,
  };
}

/** A native button: disabled controls leave the tab order; type defaults to button. */
export function Button({ variant = "primary", size = "normal", type = "button", ...props }: ButtonProps) {
  return <ButtonControl {...props} type={type} $variant={variant} $large={size === "large"} />;
}

/** Navigation retains native link semantics, including Next.js navigation behavior. */
export function ButtonLink({ variant = "primary", size = "normal", ...props }: ButtonLinkProps) {
  return <ButtonAnchor {...props} $variant={variant} $large={size === "large"} />;
}

/** Let the browser request a fresh document, even before hydration. */
export function DocumentButtonLink({ variant = "primary", size = "normal", ...props }: DocumentButtonLinkProps) {
  return <DocumentButtonAnchor {...props} $variant={variant} $large={size === "large"} />;
}

export function TextLink(props: TextLinkProps) {
  return <TextAnchor {...props} />;
}

/** Link-styled actions retain native button activation and disabled behavior. */
export function TextButton({ type = "button", ...props }: TextButtonProps) {
  return <TextButtonControl {...props} type={type} />;
}

export function TextInput({ label, hint, error, leading, trailing, type = "text", ...props }: TextInputProps) {
  const field = useFieldAccessibility({ ...props, hint, error });
  const [passwordVisible, setPasswordVisible] = useState(false);
  const password = type === "password";
  const toggleLabel = password ? createMessages().text(passwordVisible ? "account.hidePassword" : "account.showPassword") : "";
  const control = <InputControl {...props} id={field.id} type={password && passwordVisible ? "text" : type} aria-describedby={field.describedBy}
    aria-invalid={field.invalid} $invalid={field.isInvalid} $leading={hasContent(leading)} $trailing={hasContent(trailing)}
    spellCheck={password ? false : props.spellCheck} autoCapitalize={password ? "none" : props.autoCapitalize}
    {...(password ? { "data-password-input": true, "data-analytics-ignore": true } : {})} />;

  return (
    <Field>
      <FloatingField label={label} leading={leading} trailing={password || hasContent(trailing) ? <>
        {password && <PasswordToggle type="button" variant="quiet" disabled={props.disabled} data-analytics-ignore
          aria-label={toggleLabel}
          aria-controls={field.id} aria-pressed={passwordVisible} onClick={() => setPasswordVisible((visible) => !visible)}>
          <Icon><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{passwordVisible && <path d="m3 3 18 18" />}</Icon>
        </PasswordToggle>}
        {trailing}
      </> : undefined}>{control}</FloatingField>
      {field.hasHint && <FieldMessage id={field.hintId}>{hint}</FieldMessage>}
      {field.hasError && (
        <FieldMessage id={field.errorId} $error>
          {error}
        </FieldMessage>
      )}
    </Field>
  );
}

export function SelectInput({ label, hint, error, children, fitOptions = false, ...props }: SelectInputProps) {
  const field = useFieldAccessibility({ ...props, hint, error });

  return (
    <Field>
      <FloatingField label={label} enhanceSelect fitSelectOptions={fitOptions}><SelectControl
        {...props}
        id={field.id}
        aria-describedby={field.describedBy}
        aria-invalid={field.invalid}
        $invalid={field.isInvalid}
      >
        {children}
      </SelectControl></FloatingField>
      {field.hasHint && <FieldMessage id={field.hintId}>{hint}</FieldMessage>}
      {field.hasError && (
        <FieldMessage id={field.errorId} $error>
          {error}
        </FieldMessage>
      )}
    </Field>
  );
}


const Segments = styled.fieldset`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--gh-spacing-1);
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  > legend { padding: 0; margin-block-end: var(--gh-spacing-1_5); font-weight: ${({ theme }) => theme.typography.weight.medium}; }
  > label { position: relative; min-inline-size: 0; }
  > label:first-of-type > span { border-start-start-radius: ${({ theme }) => theme.radius.control}; border-end-start-radius: ${({ theme }) => theme.radius.control}; }
  > label:last-of-type > span { border-start-end-radius: ${({ theme }) => theme.radius.control}; border-end-end-radius: ${({ theme }) => theme.radius.control}; }
  input { position: absolute; opacity: 0; inline-size: var(--gh-size-0_25); block-size: var(--gh-size-0_25); }
  span {
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    ${controlHeight}
    padding: var(--gh-spacing-2);
    border: 0;
    color: ${({ theme }) => theme.color.text};
    background: ${({ theme }) => theme.color.brandSoft};
    font-size: ${({ theme }) => theme.typography.scale.body};
    cursor: pointer;
  }
  label + label > span { border-inline-start: 0; }
  input:checked + span { color: ${({ theme }) => theme.color.onAction}; background: ${({ theme }) => theme.gradient.action}; }
  input:focus-visible + span { outline: ${({ theme }) => theme.border.focusWidth} solid ${({ theme }) => theme.color.focus}; outline-offset: calc(-1 * var(--gh-size-0_75)); }
  &:disabled span { cursor: not-allowed; opacity: var(--gh-opacity-60); }
`;

/** Labelled single-choice buttons, with native radio keyboard and form behavior. */
export function SegmentedChoice<Value extends string>({ label, name, value, options, onValueChange, disabled = false }: {
  label: string; name?: string; value: Value; options: readonly { value: Value; label: string }[];
  onValueChange: (value: Value) => void; disabled?: boolean;
}) {
  const id = useId();
  return <Segments disabled={disabled}><legend>{label}</legend>
    {options.map((option) => <label key={option.value}>
      <input type="radio" name={name ?? id} value={option.value} checked={value === option.value} onChange={() => onValueChange(option.value)} />
      <span>{option.label}</span>
    </label>)}
  </Segments>;
}

/** Native file picker with the same labelled error and hint treatment as other fields. */
export function FileInput(props: Omit<TextInputProps, "type" | "value" | "defaultValue">) {
  return <TextInput {...props} type="file" />;
}
