import { env } from "cloudflare:workers";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cloudflareAccessIdentity } from "@/lib/cloudflare-access";

export type ChatGPTUser = {
  userId: string;
  displayName: string;
  email: string;
  fullName: string | null;
};

const USER_ID_HEADER = "oai-authenticated-user-id";
const USER_EMAIL_HEADER = "oai-authenticated-user-email";
const USER_FULL_NAME_HEADER = "oai-authenticated-user-full-name";
const USER_FULL_NAME_ENCODING_HEADER =
  "oai-authenticated-user-full-name-encoding";
const PERCENT_ENCODED_UTF8 = "percent-encoded-utf-8";
const SIGN_IN_PATH = "/signin-with-chatgpt";
const SIGN_OUT_PATH = "/signout-with-chatgpt";
const CALLBACK_PATH = "/callback";

export const usesCloudflareAccess = () => env.PANEL_AUTH_PROVIDER === "cloudflare-access";

export async function getChatGPTUser(): Promise<ChatGPTUser | null> {
  const requestHeaders = await headers();
  const cloudflare = usesCloudflareAccess();
  const verified = cloudflare ? await cloudflareAccessIdentity(
    requestHeaders.get("cf-access-jwt-assertion"), env.CF_ACCESS_TEAM_URL, env.CF_ACCESS_AUDIENCE
  ) : null;
  const email = cloudflare ? verified?.email : requestHeaders.get(USER_EMAIL_HEADER)?.trim();
  if (!email) return null;

  // Use one account ID for the configured owner across Sites identity header variants.
  const ownerEmail = env.PANEL_OWNER_EMAIL?.trim().toLowerCase();
  const ownerAccountId = env.PANEL_OWNER_ACCOUNT_ID?.trim();
  const userId = ownerAccountId && email.toLowerCase() === ownerEmail
    ? ownerAccountId
    : cloudflare ? verified?.userId : requestHeaders.get(USER_ID_HEADER);
  if (!userId) return null;

  const encodedFullName = cloudflare ? null : requestHeaders.get(USER_FULL_NAME_HEADER);
  const fullName =
    encodedFullName &&
    requestHeaders.get(USER_FULL_NAME_ENCODING_HEADER) === PERCENT_ENCODED_UTF8
      ? safeDecodeURIComponent(encodedFullName)
      : null;

  return {
    userId,
    displayName: fullName ?? email,
    email,
    fullName,
  };
}

export async function requireChatGPTUser(
  returnTo: string,
): Promise<ChatGPTUser> {
  const user = await getChatGPTUser();
  if (user) return user;

  redirect(chatGPTSignInPath(returnTo));
}

export function chatGPTSignInPath(returnTo: string): string {
  const safeReturnTo = safeRelativeReturnPath(returnTo);
  if (usesCloudflareAccess()) return safeReturnTo;
  return `${SIGN_IN_PATH}?return_to=${encodeURIComponent(safeReturnTo)}`;
}

export function chatGPTSignOutPath(returnTo = "/"): string {
  const safeReturnTo = safeRelativeReturnPath(returnTo);
  if (usesCloudflareAccess()) return "/cdn-cgi/access/logout";
  return `${SIGN_OUT_PATH}?return_to=${encodeURIComponent(safeReturnTo)}`;
}

function safeRelativeReturnPath(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//")) return "/";

  let url: URL;
  try {
    url = new URL(value, "https://app.local");
  } catch {
    return "/";
  }
  if (url.origin !== "https://app.local") return "/";
  if (isReservedAuthPath(url.pathname)) return "/";

  return `${url.pathname}${url.search}${url.hash}`;
}

function isReservedAuthPath(pathname: string): boolean {
  return (
    pathname === SIGN_IN_PATH ||
    pathname === SIGN_OUT_PATH ||
    pathname === CALLBACK_PATH
  );
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}
