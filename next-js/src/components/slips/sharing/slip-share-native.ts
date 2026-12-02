import type { ReferralInvitation } from "../../../domain/referral-invitation.ts";
import { publicPolicy } from "../../../domain/public-policy.ts";
import type { NativeShareImage } from "../../members/invitation-share.ts";

export const nativeSlipImageRules = Object.freeze({ maximumFiles: 32, maximumFileBytes: 4 * 1024 * 1024, maximumTotalBytes: 12 * 1024 * 1024 });

/** Encoding happens during preparation, before the Share click needs user activation. */
export async function prepareNativeSlipImages(files: readonly File[]): Promise<readonly NativeShareImage[] | null> {
  if (!files.length || files.length > nativeSlipImageRules.maximumFiles || files.some(file => file.type !== "image/png" || file.size > nativeSlipImageRules.maximumFileBytes)
    || files.reduce((sum, file) => sum + file.size, 0) > nativeSlipImageRules.maximumTotalBytes) return null;
  const result: NativeShareImage[] = [];
  for (const file of files) {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",", 2)[1]!);
      reader.onerror = () => reject(new Error("Image preparation failed.")); reader.readAsDataURL(file);
    });
    result.push({ name: file.name, data });
  }
  return result;
}

/** Earlier native installs accept only the redirecting archive path for published slips. */
export function nativeSlipInvitation(link: ReferralInvitation, publishedSlipLinks?: boolean): ReferralInvitation {
  if (publishedSlipLinks || !link.url.startsWith(publicPolicy.origin)) return link;
  const path = link.url.slice(publicPolicy.origin.length);
  const legacyPath = path.replace(/^(\/[a-z]{2,3}(?:-[a-z0-9]{2,8})*)\/slips\/(\d{4}-\d{2}-\d{2}\/[1-9]\d{0,2})$/u, "$1/best-slips/$2");
  if (legacyPath === path) return link;
  const url = publicPolicy.origin + legacyPath;
  return { ...link, url, text: link.text.replace(link.url, url) };
}

export async function shareSlipImages(link: ReferralInvitation, files: File[], nativeFiles: readonly NativeShareImage[] | null): Promise<"handed-off" | "cancelled" | "failed" | "unsupported"> {
  try {
    const bridge = window.goalHintNativeShare;
    if (bridge?.shareFiles && nativeFiles) {
      const invitation = nativeSlipInvitation(link, bridge.publishedSlipLinks);
      if (invitation.text.length > 4096) return "unsupported";
      if (!bridge.readableReferences && nativeFiles.some(file => /^goal-hint-[0-9]{8}(?:-|\.)/u.test(file.name))) return "unsupported";
      return await bridge.shareFiles({ ...invitation, files: nativeFiles });
    }
    const data: ShareData = { title: link.title, text: link.text, files };
    if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function" || !navigator.canShare(data)) return "unsupported";
    await navigator.share(data); return "handed-off";
  } catch (error) { return error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "failed"; }
}
