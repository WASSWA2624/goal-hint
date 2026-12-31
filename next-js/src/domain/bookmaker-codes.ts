import { z } from "zod";

const name = (limit: number) => z.string().max(200).transform(value => value.normalize("NFKC").trim().replace(/\s+/gu, " "))
  .pipe(z.string().min(1).max(limit).regex(/^[^\p{Cc}<>]+$/u));

export const bookmakerLogoMaxBytes = 2 * 1024 * 1024;
export const bookmakerLogoMaxSide = 2048;
export const keepsBookmaker = (item: { linkedSlips: number; manageBetCodesKey?: string | null }) =>
  item.linkedSlips > 0 || !!item.manageBetCodesKey;

export const bookmakerSchema = z.strictObject({
  name: name(100), shortName: name(32).nullable(), active: z.boolean(),
});

export function bookmakerNameKey(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("en").normalize("NFKC");
}

export const bookmakerBookingCode = z.string().min(1).max(128)
  .refine(value => value.trim() === value && !/[\p{Cc}\p{Cf}]/u.test(value));
export const slipBookmakerCodeSchema = z.strictObject({ bookmakerId: z.string().min(1).max(80), code: bookmakerBookingCode });
export const slipBookmakerCodesSchema = z.array(slipBookmakerCodeSchema).max(50)
  .refine(values => new Set(values.map(value => value.bookmakerId)).size === values.length);
export type SlipBookmakerCode = z.infer<typeof slipBookmakerCodeSchema>;

export type BookmakerOption = Readonly<{ id: string; name: string; shortName: string | null; logoUrl: string | null;
  manageBetCodesKey?: string | null; countries?: readonly string[]; global?: boolean; supportsBook?: boolean }>;
export type SlipBookmakerCodeView = BookmakerOption & Readonly<{ code: string }>;
