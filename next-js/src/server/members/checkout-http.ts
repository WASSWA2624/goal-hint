import "server-only";
import { BodyDeadlineError, json, readLimitedBody, clientAddress } from "../http/private-http.ts";
import { memberRoute, getMemberServices, type MemberServicesSource } from "./member-http.ts";
import { flutterwaveCheckoutOrigin } from "./flutterwave-navigation.ts";

export function createCheckoutHandlers(services: MemberServicesSource = getMemberServices) {
  return {
    GET: memberRoute(async ({ request, services, member }) => {
      const query = new URL(request.url).searchParams;
      const scope = query.get("scope");
      if (scope === "shulekeeper-status") {
        if (member!.blocked) return json({ message: "Checkout is unavailable." }, 403);
        if (!services.checkout) return json({ message: "Checkout is unavailable." }, 503);
        const status = await services.checkout.checkShulekeeper(member!, query.get("payment") ?? "");
        return status.ok ? json(status.value) : json({ message: status.message }, 404);
      }
      const value = scope === "purchase" ? await services.checkout?.readPurchase(member!)
        : await services.checkout?.read(member!, query.get("payment") ?? undefined);
      return value ? json(value) : json({ message: "Checkout is unavailable." }, 503);
    }, { services, access: "account" }),
    POST: memberRoute(async ({ request, services, member }) => {
      if (member!.blocked || !services.checkout) return json({ message: "Checkout is unavailable." }, 403);
      const retired = () => json({ message: "Manual payments have ended. Choose an automatic payment method.", code: "payment-retired" }, 410);
      if (request.headers.get("content-type")?.startsWith("multipart/form-data")) return retired();
      if (!await services.checkout.allow(member!, clientAddress(request.headers))) return json({ message: "Too many checkout attempts. Try later." }, 429);
      let body: Record<string, unknown>;
      try {
        const raw = await readLimitedBody(request, 8 * 1024, { deadlineMs: 5_000 });
        if (!raw) return json({ message: "Checkout request is too large." }, 413);
        body = JSON.parse(new TextDecoder().decode(raw));
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
      } catch (error) {
        if (error instanceof BodyDeadlineError) return json({ message: "The checkout request timed out." }, 408);
        return json({ message: "Check your payment choices." }, 400);
      }
      let result;
      const id = typeof body.id === "string" && /^[a-f0-9-]{36}$/iu.test(body.id) ? body.id : "";
      const attempt = () => ({ selection: body.selection, requestKey: body.requestKey, quoteKey: body.quoteKey, network: body.network,
        origin: flutterwaveCheckoutOrigin(request, services.checkout!.flutterwaveMode, services.checkout!.flutterwaveHostedOrigin) });
      const start = () => ({ ...attempt(), confirmed: body.confirmed === true, returnTo: body.return });
      switch (body.action) {
        case "quote": result = await services.checkout.quote(member!, body.selection); break;
        case "start-flutterwave": result = await services.checkout.startFlutterwave(member!, start()); break;
        case "flutterwave-send-code": result = await services.checkout.sendFlutterwaveCode(member!, attempt(), body.phone); break;
        case "flutterwave-verify-code": result = await services.checkout.verifyFlutterwaveCode(member!, start(), { challengeId: body.challengeId, code: body.code }); break;
        case "flutterwave-change-number": result = await services.checkout.changeFlutterwaveNumber(member!, body.requestKey); break;
        case "check-flutterwave": result = await services.checkout.checkFlutterwave(member!, id); break;
        case "start-shulekeeper": result = await services.checkout.startShulekeeper(member!, { selection: body.selection,
          requestKey: body.requestKey, quoteKey: body.quoteKey, confirmed: body.confirmed === true,
        }); break;
        case "check-shulekeeper": result = await services.checkout.checkShulekeeper(member!, id); break;
        case "confirm":
          if (Object.hasOwn(body, "proof")) return retired();
          result = await services.checkout.confirm(member!, body.selection, String(body.requestKey ?? ""), String(body.quoteKey ?? ""), body.confirmed === true); break;
        case "check-evidence": case "attach": case "cancel": case "withdraw": case "reconfirm": return retired();
        default: return json({ message: "Unknown checkout action." }, 400);
      }
      return result.ok ? json(result.value) : result.code === "payment-retired" ? retired() : json({ message: result.message, code: result.code }, 409);
    }, { services, access: "account" }),
  };
}
