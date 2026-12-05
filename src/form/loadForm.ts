import { normalizeFormUrl, publicIdFromUrl } from "../url.js";
import { fetchFormPage } from "./fetchForm.js";
import { extractFbzx, FormParseError, parseFormHtml } from "./parse.js";
import type { NormalizedForm } from "./types.js";

export type UnavailableReason = "closed" | "signin" | "http" | "parse";

export class FormUnavailableError extends Error {
  override name = "FormUnavailableError";
  constructor(
    readonly reason: UnavailableReason,
    message: string,
  ) {
    super(message);
  }
}

export interface LoadedForm {
  form: NormalizedForm;
  /** Anti-duplicate token required by /formResponse (fast mode). */
  fbzx?: string;
  /** How the page was obtained. */
  source: "fetch" | "browser";
  /** The resolved viewform URL. */
  viewUrl: string;
}

/** Fetches viewform HTML through the signed-in browser profile. Injected so this module stays testable. */
export type BrowserPageLoader = (url: string) => Promise<{ html: string; finalUrl: string }>;

export interface LoadFormOptions {
  browserLoader?: BrowserPageLoader;
}

/**
 * Resolves a form link to a parsed form.
 * 1. Plain fetch (fast, no browser).
 * 2. If Google redirects to sign-in, retry through the persistent browser profile.
 */
export async function loadForm(input: string, opts: LoadFormOptions = {}): Promise<LoadedForm> {
  const url = normalizeFormUrl(input);
  const fetched = await fetchFormPage(url);

  switch (fetched.kind) {
    case "ok":
      return fromHtml(fetched.html, fetched.finalUrl, "fetch", false);
    case "closed":
      throw new FormUnavailableError(
        "closed",
        fetched.message ?? "This form is no longer accepting responses.",
      );
    case "error":
      throw new FormUnavailableError("http", fetched.message);
    case "signin": {
      if (!opts.browserLoader) {
        throw new FormUnavailableError(
          "signin",
          "This form requires a Google sign-in. Run `npx gforms-mcp login` once to sign in with the dedicated browser profile.",
        );
      }
      const page = await opts.browserLoader(url.toString());
      return fromHtml(page.html, page.finalUrl, "browser", true);
    }
  }
}

function fromHtml(
  html: string,
  finalUrl: string,
  source: "fetch" | "browser",
  requiresSignIn: boolean,
): LoadedForm {
  try {
    const form = parseFormHtml(html, {
      requiresSignIn,
      formIdHint: publicIdFromUrl(finalUrl),
    });
    return { form, fbzx: extractFbzx(html), source, viewUrl: finalUrl };
  } catch (err) {
    if (err instanceof FormParseError) throw new FormUnavailableError("parse", err.message);
    throw err;
  }
}
