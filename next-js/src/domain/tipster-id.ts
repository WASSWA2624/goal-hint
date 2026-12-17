import { z } from "zod";

export const tipsterIdSchema = z.string().regex(/^[A-Z]{2}(?:000[1-9]|00[1-9]\d|0[1-9]\d{2}|[1-9]\d{3})$/u);
export type TipsterId = z.infer<typeof tipsterIdSchema>;

const firstSequence = 1;
const lastSequence = 9_999;
const alphabetSize = 26;
const maximumTipsterIds = alphabetSize ** 2 * lastSequence;

export function nextTipsterId(previous: TipsterId | null): TipsterId | null {
  if (previous === null) return "AA0001";
  const parsed = tipsterIdSchema.parse(previous);
  const first = parsed.charCodeAt(0) - 65;
  const second = parsed.charCodeAt(1) - 65;
  const number = Number(parsed.slice(2));
  const ordinal = (first * alphabetSize + second) * lastSequence + number;
  if (ordinal >= maximumTipsterIds) return null;
  const next = ordinal + 1;
  const group = Math.floor((next - firstSequence) / lastSequence);
  const suffix = (next - firstSequence) % lastSequence + firstSequence;
  return `${String.fromCharCode(65 + Math.floor(group / alphabetSize))}${String.fromCharCode(65 + group % alphabetSize)}${String(suffix).padStart(4, "0")}`;
}

export function tipsterReferralPath(id: string): string {
  return `/r/${tipsterIdSchema.parse(id)}`;
}

export function tipsterSlipReferralPath(id: string, slipCode: string): string {
  if (!/^TS[A-F0-9]{16}$/u.test(slipCode)) throw new RangeError("A valid Tipster Slip code is required.");
  return `${tipsterReferralPath(id)}?slip=${encodeURIComponent(slipCode)}`;
}
