import { buildPayload } from "../answers/payload.js";
import type { ValidationResult } from "../answers/validate.js";
import type { FastDraft, NewDraft } from "../drafts.js";
import type { LoadedForm } from "../form/loadForm.js";
import { extractLoadData } from "../form/parse.js";
import type { NormalizedForm } from "../form/types.js";
import { formResponseUrl, isSignInUrl } from "../url.js";
import { USER_AGENT } from "../version.js";

export interface ModeChoice {
  mode: "fast" | "browser";
  reason?: string;
}

/** Fast mode (plain HTTP POST) is used only when nothing requires a real browser. */
export function chooseMode(
  form: NormalizedForm,
  validation: ValidationResult,
  loaded: LoadedForm,
  requested: "auto" | "browser",
): ModeChoice {
  if (requested === "browser") return { mode: "browser", reason: "browser mode requested" };
  if (form.requiresSignIn) return { mode: "browser", reason: "the form requires sign-in" };
  if (form.emailCollection === "verified" || form.emailCollection === "unknown") {
    return { mode: "browser", reason: "the form records the signed-in account's email" };
  }
  if (validation.needsHuman.length > 0) {
    return {
      mode: "browser",
      reason: "a question needs a person (file upload or unsupported type)",
    };
  }
  if (validation.navigationUnknown) {
    return { mode: "browser", reason: "the section navigation couldn't be predicted" };
  }
  if (!loaded.fbzx) return { mode: "browser", reason: "the page had no fbzx token" };
  return { mode: "fast" };
}

export function prepareFast(
  form: NormalizedForm,
  validation: ValidationResult,
  loaded: LoadedForm,
): NewDraft {
  if (!loaded.fbzx) throw new Error("fbzx token missing; fast mode unavailable.");
  return {
    mode: "fast",
    formId: form.formId,
    formTitle: form.title,
    body: buildPayload({ form, validation, fbzx: loaded.fbzx }).toString(),
    confirmationMessage: form.confirmationMessage,
    screenshotPaths: [],
  };
}

export type SubmitOutcome = { ok: true; message: string } | { ok: false; reason: string };

/** POSTs a fast-mode draft and checks that Google answered with its confirmation page. */
export async function submitFast(draft: FastDraft): Promise<SubmitOutcome> {
  const body = new URLSearchParams(draft.body);
  body.set("submissionTimestamp", String(Date.now()));
  let res: Response;
  let html: string;
  try {
    res = await fetch(formResponseUrl(draft.formId), {
      method: "POST",
      redirect: "follow",
      headers: {
        "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
        "user-agent": USER_AGENT,
        "accept-language": "en-US,en;q=0.9",
      },
      body,
      signal: AbortSignal.timeout(30_000),
    });
    // Reading the body can also time out; it's still "after sending".
    html = await res.text();
  } catch (err) {
    return {
      ok: false,
      reason: `Network error while submitting: ${(err as Error).message}. The response may or may not have been recorded. Check the form before trying again.`,
    };
  }
  return interpretSubmitResponse(res.status, res.url, html, draft.confirmationMessage);
}

/** Pure: decides whether a /formResponse reply is a success. Exported for tests. */
export function interpretSubmitResponse(
  status: number,
  finalUrl: string,
  html: string,
  expectedMessage?: string,
): SubmitOutcome {
  if (finalUrl && isSignInUrl(finalUrl)) {
    return { ok: false, reason: "Google asked for a sign-in. This form needs browser mode." };
  }
  if (status === 400) {
    return {
      ok: false,
      reason:
        "Google rejected the submission (HTTP 400): usually a required answer is missing, an option doesn't match, or an answer breaks the form's validation rules.",
    };
  }
  if (status >= 400) return { ok: false, reason: `Google returned HTTP ${status}.` };

  // "Submit another response" links carry usp=form_confirm: the strongest signal.
  if (html.includes("usp=form_confirm")) {
    return { ok: true, message: expectedMessage ?? "Your response has been recorded." };
  }
  // Google re-renders the form (with FB_PUBLIC_LOAD_DATA_) when it doesn't accept a
  // response. That JSON also contains the confirmation text, so check this first.
  let formAgain = false;
  try {
    extractLoadData(html);
    formAgain = true;
  } catch {
    formAgain = false;
  }
  if (formAgain) {
    return {
      ok: false,
      reason: "Google returned the form instead of a confirmation; the response was not accepted.",
    };
  }
  const confirmed =
    (expectedMessage !== undefined && html.includes(escapeHtml(expectedMessage))) ||
    /Your response has been recorded/i.test(html);
  if (!confirmed) {
    return {
      ok: false,
      reason:
        "Google's reply didn't look like a confirmation page. The response may not have been recorded; check before retrying.",
    };
  }
  return { ok: true, message: expectedMessage ?? "Your response has been recorded." };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
