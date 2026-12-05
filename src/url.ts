/** URL helpers for Google Forms links. Pure; no network. */

const FORMS_HOSTS = new Set(["docs.google.com", "forms.gle", "forms.google.com"]);

export class FormUrlError extends Error {
  override name = "FormUrlError";
}

/**
 * Validates a user-supplied form link and returns the URL to fetch.
 *
 * Accepts:
 * - https://docs.google.com/forms/d/e/<publicId>/viewform
 * - https://docs.google.com/forms/d/<id>/viewform (Google redirects to the /d/e/ form)
 * - https://docs.google.com/forms/u/0/d/e/<publicId>/viewform (account-scoped)
 * - .../formResponse and .../edit (rewritten to /viewform)
 * - https://forms.gle/<code> (short link, followed by fetch)
 */
export function normalizeFormUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new FormUrlError(`Not a valid URL: ${input}`);
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:") throw new FormUrlError(`Unsupported protocol: ${url.protocol}`);
  if (!FORMS_HOSTS.has(url.hostname)) {
    throw new FormUrlError(
      `Not a Google Forms link (host ${url.hostname}). Expected docs.google.com/forms/... or forms.gle/...`,
    );
  }

  if (url.hostname === "forms.gle") {
    if (url.pathname.length <= 1) throw new FormUrlError("forms.gle link has no code.");
    url.search = "";
    url.hash = "";
    return url;
  }

  const m = /^\/forms(?:\/u\/\d+)?\/d\/(e\/)?([A-Za-z0-9_-]+)/.exec(url.pathname);
  if (!m?.[2]) throw new FormUrlError(`Not a Google Form URL: ${input}`);
  const out = new URL(`https://docs.google.com/forms/d/${m[1] ?? ""}${m[2]}/viewform`);
  // Pre-filled links carry entry.* params. We ignore them: answers come from the assistant.
  return out;
}

/** Extracts the public form id from a /forms/d/e/<id>/... URL, if present. */
export function publicIdFromUrl(url: string | URL): string | undefined {
  const u = typeof url === "string" ? new URL(url) : url;
  return /\/forms(?:\/u\/\d+)?\/d\/e\/([A-Za-z0-9_-]+)/.exec(u.pathname)?.[1];
}

export function viewFormUrl(formId: string): string {
  return `https://docs.google.com/forms/d/e/${formId}/viewform`;
}

export function formResponseUrl(formId: string): string {
  return `https://docs.google.com/forms/d/e/${formId}/formResponse`;
}

function tryUrl(url: string | URL): URL | undefined {
  if (typeof url !== "string") return url;
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

/** True when a fetch/navigation landed on Google's sign-in page. */
export function isSignInUrl(url: string | URL): boolean {
  const u = tryUrl(url);
  return !!u && (u.hostname === "accounts.google.com" || u.pathname.startsWith("/ServiceLogin"));
}

/** True when the form owner has stopped accepting responses. */
export function isClosedFormUrl(url: string | URL): boolean {
  return tryUrl(url)?.pathname.endsWith("/closedform") ?? false;
}
