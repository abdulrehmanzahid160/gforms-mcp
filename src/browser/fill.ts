/**
 * Fills a live Google Form page by page and stops right before Submit.
 *
 * DOM anchors (verified on live forms, 2026-12):
 * - Each question container has data-params="%.@.[<questionId>,..."
 * - Radios:      [role=radio][data-value="<option>"], "Other" = data-value="__other_option__"
 * - Checkboxes:  [role=checkbox][data-answer-value="<option>"]
 * - Text:        input[type=text] / textarea inside the container
 * - Buttons:     role=button named "Next" / "Submit" (UI pinned to English)
 * Dropdown, grid, date and time anchors are best effort until verified against
 * the all-types test form; failures surface as clear errors, never silent skips.
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "playwright-core";
import type { ResolvedAnswer } from "../answers/resolved.js";
import type { ValidationResult } from "../answers/validate.js";
import type { NormalizedForm, Question } from "../form/types.js";
import { isSignInUrl } from "../url.js";
import { BrowserUnavailableError } from "./context.js";
import { withEnglishUi } from "./manager.js";

export class FillError extends Error {
  override name = "FillError";
}

export interface FillOptions {
  form: NormalizedForm;
  validation: ValidationResult;
  viewUrl: string;
  screenshotDir: string;
  draftId: string;
}

export interface Screenshot {
  page: number;
  path: string;
}

export interface FillResult {
  status: "ready" | "needs_human";
  screenshots: Screenshot[];
  warnings: string[];
  /** What the person has to do in the open window (needs_human only). */
  humanInstructions?: string;
}

const OTHER = "__other_option__";
const STEP_TIMEOUT = 15_000;
const SUBMIT_TIMEOUT = 30_000;

/** CSS attribute-value string literal. */
const css = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export function questionLocator(page: Page, questionId: string): Locator {
  return page.locator(`[data-params^=${css(`%.@.[${questionId},`)}]`).first();
}

export async function fillForm(page: Page, opts: FillOptions): Promise<FillResult> {
  const { form, validation } = opts;
  const warnings: string[] = [];
  const screenshots: Screenshot[] = [];
  await mkdir(opts.screenshotDir, { recursive: true });

  await page.goto(withEnglishUi(opts.viewUrl), { waitUntil: "domcontentloaded", timeout: 30_000 });
  if (isSignInUrl(page.url())) {
    throw new BrowserUnavailableError(
      "The form asked for a Google sign-in. Ask the user to run `npx gforms-mcp login`, then prepare again.",
    );
  }
  await page.locator("form").first().waitFor({ timeout: STEP_TIMEOUT });

  const byPage = new Map<number, ResolvedAnswer[]>();
  for (const a of validation.answers) {
    byPage.set(a.question.page, [...(byPage.get(a.question.page) ?? []), a]);
  }
  const human = new Set(validation.needsHuman.map((q) => q.questionId));
  const history = validation.pageHistory;

  for (let i = 0; i < history.length; i++) {
    const pageIndex = history[i] as number;
    await expectFormPage(page, form, pageIndex);

    if (await hasCaptcha(page)) {
      screenshots.push(await shoot(page, opts, pageIndex));
      return {
        status: "needs_human",
        screenshots,
        warnings,
        humanInstructions:
          "The form shows a CAPTCHA. gforms-mcp doesn't solve CAPTCHAs: complete it in the open browser window, finish the form there, and click Submit yourself.",
      };
    }

    if (i === 0 && validation.email) await fillEmail(page, validation.email);
    for (const a of byPage.get(pageIndex) ?? []) {
      await fillQuestion(page, a);
    }
    warnings.push(...(await visibleErrors(page, form)));

    const humanHere = form.questions.filter((q) => q.page === pageIndex && human.has(q.questionId));
    if (humanHere.length > 0) {
      await questionLocator(page, humanHere[0]?.questionId ?? "")
        .scrollIntoViewIfNeeded()
        .catch(() => {});
      screenshots.push(await shoot(page, opts, pageIndex));
      return {
        status: "needs_human",
        screenshots,
        warnings,
        humanInstructions: `Please finish in the open browser window: ${humanHere
          .map((q) => `"${q.title}" (${q.type.replace("_", " ")})`)
          .join(
            ", ",
          )}. Then review the remaining pages and click Submit yourself. Everything else on this page is already filled in.`,
      };
    }

    screenshots.push(await shoot(page, opts, pageIndex));
    if (i < history.length - 1) {
      await goNext(page, form, history[i + 1] as number);
    }
  }

  const submit = page.getByRole("button", { name: "Submit", exact: true });
  if ((await submit.count()) === 0) {
    throw new FillError(
      "Reached the expected last page but there is no Submit button. The form's sections may differ from what was parsed.",
    );
  }
  return { status: "ready", screenshots, warnings };
}

/** Clicks Submit on a prepared page and waits for Google's confirmation page. */
export async function submitPreparedPage(
  page: Page,
): Promise<{ ok: true; message: string } | { ok: false; reason: string }> {
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  if ((await submit.count()) === 0) {
    return { ok: false, reason: "The Submit button is no longer on the page." };
  }
  // Don't rely on the URL: after "Next" on a multi-page form it already ends in
  // /formResponse. Instead, wait for a new document without question containers
  // (the confirmation page), or for validation errors on the current one.
  let navigated = false;
  const onNav = (frame: { parentFrame(): unknown }) => {
    if (!frame.parentFrame()) navigated = true;
  };
  page.on("framenavigated", onNav);
  try {
    await submit.first().click();
    const deadline = Date.now() + SUBMIT_TIMEOUT;
    while (Date.now() < deadline) {
      await page.waitForTimeout(300);
      const state = await page
        .evaluate(() => {
          if (document.readyState === "loading") return "loading";
          const hasQuestions = !!document.querySelector('[data-params^="%.@.["]');
          const errors = [...document.querySelectorAll('[role="alert"]')]
            .map((a) => a.textContent?.trim() ?? "")
            .filter(Boolean);
          return hasQuestions ? (errors.length ? `errors:${errors.join("; ")}` : "form") : "done";
        })
        .catch(() => "loading"); // execution context replaced mid-navigation
      if (state === "done" && navigated) {
        return { ok: true, message: await confirmationText(page) };
      }
      if (state.startsWith("errors:") && !navigated) {
        return { ok: false, reason: `Google rejected the response: ${state.slice(7)}` };
      }
    }
    return {
      ok: false,
      reason: navigated
        ? "The page changed but no confirmation appeared. Check the form before trying again."
        : "Nothing happened after clicking Submit.",
    };
  } finally {
    page.off("framenavigated", onNav);
  }
}

async function confirmationText(page: Page): Promise<string> {
  const text = await page
    .evaluate(() => {
      // The confirmation page shows the form title as a heading, then the message.
      const headings = [...document.querySelectorAll('[role="heading"]')].map(
        (h) => h.textContent?.trim() ?? "",
      );
      const message = document.querySelector(".vHW8K")?.textContent?.trim();
      return [message, ...headings].filter(Boolean) as string[];
    })
    .catch(() => [] as string[]);
  return text.length > 0 ? [...new Set(text)].join(" — ") : "Your response has been recorded.";
}

// ---------------------------------------------------------------------------

async function expectFormPage(page: Page, form: NormalizedForm, pageIndex: number): Promise<void> {
  const first = form.questions.find((q) => q.page === pageIndex);
  if (first) {
    try {
      await questionLocator(page, first.questionId).waitFor({ timeout: STEP_TIMEOUT });
    } catch {
      throw new FillError(
        `Expected page ${pageIndex + 1} (starting with "${first.title}") but it didn't appear. The live form may differ from the parsed one.`,
      );
    }
  }
  await waitForHydration(page);
}

/**
 * The server-rendered page ships its controls disabled (aria-disabled="true",
 * `disabled` on inputs) until Google's scripts take over. Clicking earlier is lost.
 */
async function waitForHydration(page: Page): Promise<void> {
  const state = await page
    .waitForFunction(
      () => {
        // Forms that need a signed-in respondent stay disabled behind this notice.
        if (/you must be signed in/i.test(document.body?.textContent ?? "")) return "signin";
        const disabled = document.querySelector(
          'form [role="radio"][aria-disabled="true"], form [role="checkbox"][aria-disabled="true"], form textarea[disabled], form input[disabled]:not([type="hidden"])',
        );
        return disabled ? false : "ready";
      },
      undefined,
      { timeout: STEP_TIMEOUT },
    )
    .then((h) => h.jsonValue() as Promise<string>)
    .catch(() => "timeout"); // Some controls may legitimately stay disabled; fills report real problems.
  if (state === "signin") {
    throw new BrowserUnavailableError(
      "This form only accepts signed-in respondents, and the gforms-mcp browser profile isn't signed in. Ask the user to run `npx gforms-mcp login` in a terminal, then prepare again.",
    );
  }
}

async function goNext(page: Page, form: NormalizedForm, nextIndex: number): Promise<void> {
  const next = page.getByRole("button", { name: "Next", exact: true });
  if ((await next.count()) === 0)
    throw new FillError("No Next button found on a page that should have one.");
  const nextFirst = form.questions.find((q) => q.page === nextIndex);
  const loaded = page.waitForEvent("load", { timeout: STEP_TIMEOUT }).then(
    () => true,
    () => false,
  );
  const appeared = nextFirst
    ? questionLocator(page, nextFirst.questionId)
        .waitFor({ timeout: STEP_TIMEOUT })
        .then(
          () => true,
          () => false,
        )
    : loaded;
  await next.first().click();
  if (!(await Promise.race([loaded, appeared])) && !(await appeared)) {
    const errs = await visibleErrors(page, form);
    throw new FillError(
      errs.length > 0
        ? `The form didn't accept this page: ${errs.join("; ")}`
        : "Clicking Next didn't move to the next page.",
    );
  }
}

async function hasCaptcha(page: Page): Promise<boolean> {
  return (await page.locator('iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]').count()) > 0;
}

async function visibleErrors(page: Page, form: NormalizedForm): Promise<string[]> {
  const out: string[] = [];
  for (const q of form.questions) {
    const c = questionLocator(page, q.questionId);
    if ((await c.count()) === 0) continue;
    const texts = await c
      .locator('[role="alert"]')
      .allInnerTexts()
      .catch(() => [] as string[]);
    for (const t of texts.map((x) => x.trim()).filter(Boolean)) out.push(`"${q.title}": ${t}`);
  }
  return out;
}

async function shoot(page: Page, opts: FillOptions, pageIndex: number): Promise<Screenshot> {
  const path = join(opts.screenshotDir, `${opts.draftId}-page${pageIndex + 1}.jpg`);
  await page.screenshot({ path, fullPage: true, type: "jpeg", quality: 70 });
  return { page: pageIndex, path };
}

async function fillEmail(page: Page, email: string): Promise<void> {
  const input = page.locator('input[type="email"]').first();
  if ((await input.count()) === 0)
    throw new FillError("The form collects email but no email field was found.");
  await input.fill(email);
}

// ---------------------------------------------------------------------------
// Per-type fillers
// ---------------------------------------------------------------------------

async function fillQuestion(page: Page, answer: ResolvedAnswer): Promise<void> {
  const q = answer.question;
  const c = questionLocator(page, q.questionId);
  if ((await c.count()) === 0)
    throw new FillError(`Question "${q.title}" isn't on the current page.`);
  await c.scrollIntoViewIfNeeded().catch(() => {});
  const v = answer.value;
  try {
    switch (v.kind) {
      case "text":
        await fillText(c, q, v.text);
        return;
      case "choice":
        if (q.type === "dropdown") await pickDropdown(page, c, v.choice);
        else await clickChecked(c.locator(`[role="radio"][data-value=${css(v.choice)}]`), v.choice);
        return;
      case "other":
        await clickChecked(c.locator(`[role="radio"][data-value=${css(OTHER)}]`), "Other");
        await otherInput(c).fill(v.text);
        return;
      case "multi":
        for (const choice of v.choices) {
          await clickChecked(
            c.locator(`[role="checkbox"][data-answer-value=${css(choice)}]`),
            choice,
          );
        }
        if (v.other !== undefined) {
          await clickChecked(
            c.locator(`[role="checkbox"][data-answer-value=${css(OTHER)}]`),
            "Other",
          );
          await otherInput(c).fill(v.other);
        }
        return;
      case "grid":
        for (const row of v.rows) {
          for (const col of row.columns) await clickGridCell(c, q, row.label, col);
        }
        return;
      case "date":
        await fillDate(page, c, v);
        return;
      case "time":
        await fillTime(page, c, v.hour, v.minute, v.second, q.time?.duration ?? false);
        return;
    }
  } catch (err) {
    if (err instanceof FillError) throw new FillError(`"${q.title}": ${err.message}`);
    throw new FillError(`"${q.title}": ${(err as Error).message.split("\n")[0]}`);
  }
}

async function fillText(c: Locator, q: Question, text: string): Promise<void> {
  const field =
    q.type === "paragraph"
      ? c.locator("textarea").first()
      : c.locator('input:not([type="hidden"])').first();
  if ((await field.count()) === 0) throw new FillError("text field not found");
  await field.fill(text);
}

function otherInput(c: Locator): Locator {
  return c.locator('input[type="text"], input:not([type])').last();
}

async function clickChecked(target: Locator, label: string): Promise<void> {
  const el = target.first();
  if ((await el.count()) === 0) throw new FillError(`option "${label}" not found on the page`);
  for (let attempt = 0; attempt < 2; attempt++) {
    if ((await el.getAttribute("aria-checked")) === "true") return;
    await el.click();
    // Google updates aria-checked asynchronously after the click handler runs.
    const checked = await el
      .page()
      .waitForFunction(
        (node) => node?.getAttribute("aria-checked") === "true",
        await el.elementHandle(),
        {
          timeout: 3000,
        },
      )
      .then(
        () => true,
        () => false,
      );
    if (checked) return;
  }
  throw new FillError(`option "${label}" didn't stay selected`);
}

async function pickDropdown(page: Page, c: Locator, choice: string): Promise<void> {
  const box = c.locator('[role="listbox"]').first();
  if ((await box.count()) === 0) throw new FillError("dropdown not found");
  await box.click();
  const option = page
    .locator(`[role="option"][data-value=${css(choice)}]`)
    .filter({ visible: true })
    .last();
  await option.waitFor({ timeout: 5000 }).catch(() => {
    throw new FillError(`dropdown option "${choice}" not found`);
  });
  await option.click();
  await page.waitForTimeout(400); // the popup animates closed
}

async function clickGridCell(c: Locator, q: Question, row: string, col: string): Promise<void> {
  const role = q.type === "checkbox_grid" ? "checkbox" : "radio";
  const groupRole = q.type === "checkbox_grid" ? "group" : "radiogroup";
  const inRow = c
    .locator(`[role="${groupRole}"][aria-label=${css(row)}]`)
    .locator(
      `[role="${role}"][data-value=${css(col)}], [role="${role}"][data-answer-value=${css(col)}]`,
    );
  if ((await inRow.count()) > 0) return clickChecked(inRow, `${row} → ${col}`);
  // Fallback: cells labelled "<column>, response for <row>".
  const labelled = c.locator(`[role="${role}"][aria-label=${css(`${col}, response for ${row}`)}]`);
  return clickChecked(labelled, `${row} → ${col}`);
}

async function fillDate(
  page: Page,
  c: Locator,
  v: { year?: number; month: number; day: number; hour?: number; minute?: number },
): Promise<void> {
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateInput = c.locator('input[type="date"]').first();
  if (v.year !== undefined && (await dateInput.count()) > 0) {
    await dateInput.fill(`${v.year}-${pad(v.month)}-${pad(v.day)}`);
  } else {
    const month = c.locator('input[aria-label*="Month"]').first();
    const day = c.locator('input[aria-label*="Day"]').first();
    if ((await month.count()) === 0 || (await day.count()) === 0) {
      throw new FillError("date fields not found");
    }
    await month.fill(pad(v.month));
    await day.fill(pad(v.day));
  }
  if (v.hour !== undefined) await fillTime(page, c, v.hour, v.minute ?? 0, undefined, false);
}

async function fillTime(
  page: Page,
  c: Locator,
  hour: number,
  minute: number,
  second: number | undefined,
  duration: boolean,
): Promise<void> {
  const pad = (n: number) => String(n).padStart(2, "0");
  const hourInput = c.locator('input[aria-label*="Hour"]').first();
  const minuteInput = c.locator('input[aria-label*="Minute"]').first();
  if ((await hourInput.count()) === 0 || (await minuteInput.count()) === 0) {
    throw new FillError("time fields not found");
  }
  const ampm = c.locator('[role="listbox"]').filter({ hasText: /AM|PM/ }).first();
  const twelveHour = !duration && (await ampm.count()) > 0;
  const shownHour = twelveHour ? ((hour + 11) % 12) + 1 : hour;
  await hourInput.fill(pad(shownHour));
  await minuteInput.fill(pad(minute));
  if (duration && second !== undefined) {
    const secondInput = c.locator('input[aria-label*="Second"]').first();
    if ((await secondInput.count()) > 0) await secondInput.fill(pad(second));
  }
  if (twelveHour) {
    const want = hour < 12 ? "AM" : "PM";
    await ampm.click();
    const option = page
      .locator(`[role="option"][data-value=${css(want)}]`)
      .filter({ visible: true })
      .last();
    await option.click();
    await page.waitForTimeout(300);
  }
}
