import { VisuallyHidden } from "@/components/ui/visually-hidden";
import { createMessages } from "@/i18n/messages";

export { SubscribeLayout } from "./subscribe-styles";

export function SubscribeIntro({ locale }: { locale: string }) {
  return <VisuallyHidden as="h1">{createMessages(locale).text("subscribe.title")}</VisuallyHidden>;
}
