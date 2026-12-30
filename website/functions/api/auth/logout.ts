import { isSecure, redirectWithCookies } from "../../_lib/http";
import { clearAuthHintCookie, clearSessionCookie } from "../../_lib/session";

export const onRequestGet = async (context: any): Promise<Response> => {
  const url = new URL(context.request.url);
  const rawReturnTo = url.searchParams.get("returnTo") || "/";
  const returnTo = rawReturnTo.startsWith("/") && !rawReturnTo.startsWith("//") ? rawReturnTo : "/";
  const secure = isSecure(context.request);
  return redirectWithCookies(returnTo, [clearSessionCookie(secure), clearAuthHintCookie(secure)]);
};
