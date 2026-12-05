import { isClosedFormUrl, isSignInUrl } from "../url.js";
import { USER_AGENT } from "../version.js";

export type FetchFormResult =
  | { kind: "ok"; html: string; finalUrl: string }
  | { kind: "signin"; finalUrl: string }
  | { kind: "closed"; finalUrl: string; message?: string }
  | { kind: "error"; finalUrl: string; status: number; message: string };

const TIMEOUT_MS = 20_000;

/**
 * Plain HTTP fetch of a viewform page (follows forms.gle and /d/<id> redirects).
 * No cookies are sent, so a form that requires sign-in redirects to accounts.google.com.
 */
export async function fetchFormPage(url: string | URL): Promise<FetchFormResult> {
  const res = await fetch(url, {
    redirect: "follow",
    headers: {
      "user-agent": USER_AGENT,
      "accept-language": "en-US,en;q=0.9",
      accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const finalUrl = res.url || String(url);

  if (isSignInUrl(finalUrl)) {
    await res.body?.cancel();
    return { kind: "signin", finalUrl };
  }
  if (isClosedFormUrl(finalUrl)) {
    const html = await res.text();
    return { kind: "closed", finalUrl, message: extractClosedMessage(html) };
  }
  if (!res.ok) {
    await res.body?.cancel();
    return {
      kind: "error",
      finalUrl,
      status: res.status,
      message:
        res.status === 404
          ? "Form not found (404). Check the link; the form may have been deleted."
          : `Google returned HTTP ${res.status}.`,
    };
  }
  return { kind: "ok", html: await res.text(), finalUrl };
}

/**
 * Best-effort extraction of the "no longer accepting responses" text.
 * Matches on the text rather than Google's obfuscated (and changing) class names.
 */
export function extractClosedMessage(html: string): string | undefined {
  const m = /<div[^>]*>((?:(?!<div)[\s\S]){0,2000}?accepting responses[\s\S]{0,500}?)<\/div>/.exec(
    html,
  );
  const textContent = m?.[1]
    ?.replace(/<br\s*\/?>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return textContent ? decodeEntities(textContent) : undefined;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
