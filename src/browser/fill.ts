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
import { isClosedFormUrl, isSignInUrl } from "../url.js";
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
  /** Pages actually filled, in order. For needs_human, later pages are left to the person. */
  pagesFilled: number[];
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
  const pagesFilled: number[] = [];
  await mkdir(opts.screenshotDir, { recursive: true });

  await page.goto(withEnglishUi(opts.viewUrl), { waitUntil: "domcontentloaded", timeout: 30_000 });
  if (isSignInUrl(page.url())) {
    throw new BrowserUnavailableError(
      "The form asked for a Google sign-in. Ask the user to run `npx gforms-mcp login`, then prepare again.",
    );
  }
  await page.locator("form").first().waitFor({ timeout: STEP_TIMEOUT });

  const answers = new Map(validation.answers.map((a) => [a.question.questionId, a]));
  const human = new Set(validation.needsHuman.map((q) => q.questionId));
  const history = validation.pageHistory;
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });

  let step = 0;
  let pageIndex: number | undefined = history[0];
  while (pageIndex !== undefined) {
    await expectFormPage(page, form, pageIndex);
    pagesFilled.push(pageIndex);

    if (await hasCaptcha(page)) {
      screenshots.push(await shoot(page, opts, pageIndex));
      return {
        status: "needs_human",
        screenshots,
        warnings,
        pagesFilled,
        humanInstructions:
          "The form shows a CAPTCHA. gforms-mcp doesn't solve CAPTCHAs: complete it in the open browser window, finish the form there, and click Submit yourself.",
      };
    }

    if (pagesFilled.length === 1 && validation.email) await fillEmail(page, validation.email);
    const onThisPage = form.questions.filter((q) => q.page === pageIndex);
    for (const q of onThisPage) {
      const a = answers.get(q.questionId);
      if (a) await fillQuestion(page, a);
    }
    // Google restores saved progress for signed-in users; make the page match the draft exactly.
    warnings.push(...(await resetLeftovers(page, onThisPage, answers)));
    warnings.push(...(await visibleErrors(page, form)));

    const humanHere = onThisPage.filter((q) => human.has(q.questionId));
    if (humanHere.length > 0) {
      await questionLocator(page, humanHere[0]?.questionId ?? "")
        .scrollIntoViewIfNeeded()
        .catch(() => {});
      screenshots.push(await shoot(page, opts, pageIndex));
      return {
        status: "needs_human",
        screenshots,
        warnings,
        pagesFilled,
        humanInstructions: `Please finish in the open browser window: ${humanHere
          .map((q) => `"${q.title}" (${q.type.replace("_", " ")})`)
          .join(
            ", ",
          )}. Then fill any later pages yourself and click Submit. Everything else on this page is already filled in.`,
      };
    }

    screenshots.push(await shoot(page, opts, pageIndex));

    if (step < history.length - 1) {
      step++;
      pageIndex = history[step] as number;
      await goNext(page, form, pageIndex);
      continue;
    }
    if ((await submit.count()) > 0) break;

    // The path couldn't be predicted from the data: follow the live form.
    if (validation.navigationUnknown && (await next.count()) > 0) {
      if (pagesFilled.length > form.pageCount) throw new FillError("The form's sections loop.");
      await goNextLive(page, form);
      pageIndex = await detectPage(page, form);
      if (pageIndex === undefined) {
        throw new FillError(
          "Couldn't tell which section the form moved to. Fill this form in the browser yourself.",
        );
      }
      step = history.length;
      continue;
    }
    throw new FillError(
      "Reached the expected last page but there is no Submit button. The form's sections may differ from what was parsed.",
    );
  }
  return { status: "ready", screenshots, warnings, pagesFilled };
}

export type SubmitResult =
  | { ok: true; message: string }
  /** `captcha`: Google showed a challenge after Submit; the page should stay open for a person. */
  | { ok: false; reason: string; captcha?: boolean };

const MAYBE_RECORDED =
  "The response may or may not have been recorded. Check the form (or your email receipt) before trying again.";

/**
 * Clicks Submit on a prepared page and waits for Google's confirmation page.
 *
 * Success requires a positive confirmation marker. Any other page (sign-in,
 * closed form, network error) is reported as uncertain, never as success.
 */
export async function submitPreparedPage(
  page: Page,
  expectedMessage?: string,
): Promise<SubmitResult> {
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  if ((await submit.count()) === 0) {
    return { ok: false, reason: "The Submit button is no longer on the page. Nothing was sent." };
  }
  // Don't rely on the URL: after "Next" on a multi-page form it already ends in
  // /formResponse. Track navigation of the main frame instead.
  let navigated = false;
  const onNav = (frame: { parentFrame(): unknown }) => {
    if (!frame.parentFrame()) navigated = true;
  };
  page.on("framenavigated", onNav);
  try {
    await submit.first().click();
    const deadline = Date.now() + SUBMIT_TIMEOUT;
    let settledAt: number | undefined;
    while (Date.now() < deadline) {
      await sleep(300);
      if (page.isClosed()) {
        return { ok: false, reason: `The browser window was closed. ${MAYBE_RECORDED}` };
      }
      const url = page.url();
      if (
        navigated &&
        (isSignInUrl(url) || isClosedFormUrl(url) || url.startsWith("chrome-error:"))
      ) {
        const what = isSignInUrl(url)
          ? "a sign-in page"
          : isClosedFormUrl(url)
            ? '"no longer accepting responses"'
            : "a network error";
        return {
          ok: false,
          reason: `Google showed ${what} instead of a confirmation. ${MAYBE_RECORDED}`,
        };
      }
      const state = await page
        .evaluate((expected) => {
          if (document.readyState === "loading") return { kind: "loading" as const };
          const hasQuestions = !!document.querySelector('[data-params^="%.@.["]');
          const errors = [...document.querySelectorAll('[role="alert"]')]
            .map((a) => a.textContent?.trim() ?? "")
            .filter(Boolean);
          const body = document.body?.textContent ?? "";
          const confirmed =
            !hasQuestions &&
            (!!document.querySelector('a[href*="usp=form_confirm"], .vHW8K') ||
              (expected !== undefined && body.includes(expected)) ||
              /Your response has been recorded/i.test(body));
          return { kind: "ready" as const, hasQuestions, errors, confirmed };
        }, expectedMessage)
        .catch(() => ({ kind: "loading" as const })); // context replaced mid-navigation
      if (state.kind === "loading") continue;
      if (state.confirmed && navigated) return { ok: true, message: await confirmationText(page) };
      if (!navigated && (await hasCaptcha(page))) {
        return {
          ok: false,
          captcha: true,
          reason:
            "Google asked for a CAPTCHA after Submit. Nothing is recorded yet: the user can solve it in the open browser window to finish the submission (gforms-mcp won't solve it).",
        };
      }
      if (!navigated && state.hasQuestions && state.errors.length > 0) {
        return {
          ok: false,
          reason: `Google rejected the response: ${state.errors.join("; ")}. Nothing was recorded.`,
        };
      }
      if (navigated && !state.hasQuestions) {
        // A new, non-form page without confirmation markers: give it a moment, then call it uncertain.
        settledAt ??= Date.now();
        if (Date.now() - settledAt > 3000) {
          return {
            ok: false,
            reason: `Google showed an unexpected page (${url}). ${MAYBE_RECORDED}`,
          };
        }
      }
    }
    return {
      ok: false,
      reason: navigated
        ? `The page changed but no confirmation appeared. ${MAYBE_RECORDED}`
        : `No confirmation appeared within ${SUBMIT_TIMEOUT / 1000}s. ${MAYBE_RECORDED}`,
    };
  } catch (err) {
    return { ok: false, reason: `${(err as Error).message.split("\n")[0]}. ${MAYBE_RECORDED}` };
  } finally {
    page.off("framenavigated", onNav);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

/** Clicks Next without knowing which section comes next (unpredictable branching). */
async function goNextLive(page: Page, form: NormalizedForm): Promise<void> {
  const loaded = page.waitForEvent("load", { timeout: STEP_TIMEOUT }).then(
    () => true,
    () => false,
  );
  await page.getByRole("button", { name: "Next", exact: true }).first().click();
  if (!(await loaded)) {
    const errs = await visibleErrors(page, form);
    throw new FillError(
      errs.length > 0
        ? `The form didn't accept this page: ${errs.join("; ")}`
        : "Clicking Next didn't move to the next page.",
    );
  }
}

/** Which parsed page is on screen, judged by the first question of each page. */
async function detectPage(page: Page, form: NormalizedForm): Promise<number | undefined> {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  for (const p of form.pages) {
    const first = form.questions.find((q) => q.page === p.index);
    if (first && (await questionLocator(page, first.questionId).count()) > 0) return p.index;
  }
  return undefined;
}

/**
 * Undoes selections and text the draft didn't ask for (e.g. progress Google
 * restored from an earlier, cancelled attempt). Returns warnings for anything
 * it couldn't clear.
 */
async function resetLeftovers(
  page: Page,
  questions: Question[],
  answers: Map<string, ResolvedAnswer>,
): Promise<string[]> {
  const warnings: string[] = [];
  for (const q of questions) {
    if (q.needsHuman) continue;
    const c = questionLocator(page, q.questionId);
    if ((await c.count()) === 0) continue;
    const v = answers.get(q.questionId)?.value;

    if (q.type === "checkboxes" || q.type === "checkbox_grid") {
      // Keys are "<rowEntryId>|<column>" for grids and "|<option>" for checkboxes.
      const wanted = new Set<string>();
      if (v?.kind === "multi") {
        for (const choice of v.choices) wanted.add(`|${choice}`);
        if (v.other !== undefined) wanted.add(`|${OTHER}`);
      } else if (v?.kind === "grid") {
        for (const row of v.rows)
          for (const col of row.columns) wanted.add(`${row.entryId}|${col}`);
      }
      const rowIdByLabel = new Map((q.grid?.rows ?? []).map((r) => [r.label, r.entryId]));
      // Only real answer cells (the page also has unlabelled duplicates for small screens).
      const boxes = c.locator(
        '[role="checkbox"][aria-checked="true"][data-answer-value], [role="checkbox"][aria-checked="true"][data-value]',
      );
      for (let i = (await boxes.count()) - 1; i >= 0; i--) {
        const box = boxes.nth(i);
        const cell = await box.evaluate((el) => ({
          value: el.getAttribute("data-answer-value") ?? el.getAttribute("data-value") ?? "",
          field: el.getAttribute("data-field-id"),
          label: el.getAttribute("aria-label"),
          group: el.closest('[role="group"]')?.getAttribute("aria-label") ?? null,
        }));
        let row = "";
        if (q.type === "checkbox_grid") {
          const labelRow = cell.label?.split(", response for ")[1];
          row =
            cell.field ??
            rowIdByLabel.get(labelRow ?? "") ??
            rowIdByLabel.get(cell.group ?? "") ??
            "";
          if (!row) continue; // can't tell which row: never untick what we can't identify
        }
        if (!wanted.has(`${row}|${cell.value}`)) {
          await box.click();
          await page.waitForTimeout(150);
        }
      }
      continue;
    }

    if (v) continue; // answered radios/text/dropdowns were just set to the draft's value

    if (
      q.type === "short_text" ||
      q.type === "paragraph" ||
      q.type === "date" ||
      q.type === "time"
    ) {
      const fields = c.locator('input:not([type="hidden"]), textarea');
      for (let i = 0; i < (await fields.count()); i++) {
        const f = fields.nth(i);
        if ((await f.inputValue().catch(() => "")) !== "") await f.fill("");
      }
      continue;
    }
    if ((await c.locator('[role="radio"][aria-checked="true"]').count()) > 0) {
      const clear = c.getByRole("button", { name: "Clear selection" });
      if ((await clear.count()) > 0) await clear.first().click();
      else warnings.push(`"${q.title}" still has a previous selection that couldn't be cleared.`);
    }
  }
  return warnings;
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

/**
 * True only for a CAPTCHA a person must solve right now.
 *
 * Google adds an *invisible* reCAPTCHA to form pages (a 0×0 anchor frame plus a
 * hidden challenge frame; verified 2026-12). It only shows a puzzle if Google gets
 * suspicious on Submit, so its mere presence isn't a CAPTCHA to hand over.
 */
async function hasCaptcha(page: Page): Promise<boolean> {
  return page
    .evaluate(() =>
      [...document.querySelectorAll('iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]')].some(
        (f) => {
          const r = f.getBoundingClientRect();
          const cs = getComputedStyle(f);
          return (
            r.width > 30 && r.height > 30 && cs.visibility !== "hidden" && cs.display !== "none"
          );
        },
      ),
    )
    .catch(() => false);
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
  await page.waitForTimeout(500); // let checkbox/radio animations settle so the preview is accurate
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
          for (const col of row.columns) await clickGridCell(c, q, row.entryId, row.label, col);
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

/**
 * Picks an option in a listbox (dropdowns, AM/PM). The popup's options live
 * inside the same question container (verified 2026-12), so the search is
 * scoped to it: other listboxes on the page show their selected option too.
 */
async function pickFromListbox(
  page: Page,
  c: Locator,
  box: Locator,
  choice: string,
  what: string,
): Promise<void> {
  if ((await box.count()) === 0) throw new FillError(`${what} not found`);
  const selected = await box
    .locator('[role="option"][aria-selected="true"]')
    .first()
    .getAttribute("data-value")
    .catch(() => null);
  if (selected === choice) return;
  await box.click();
  const option = c
    .locator(`[role="option"][data-value=${css(choice)}]`)
    .filter({ visible: true })
    .last();
  await option.waitFor({ timeout: 5000 }).catch(() => {
    throw new FillError(`${what} option "${choice}" not found`);
  });
  await option.click();
  await page.waitForTimeout(400); // the popup animates closed
}

async function pickDropdown(page: Page, c: Locator, choice: string): Promise<void> {
  await pickFromListbox(page, c, c.locator('[role="listbox"]').first(), choice, "dropdown");
}

/**
 * Grid cells carry data-field-id = the row's entry id and data-answer-value
 * (checkbox grid) or data-value (radio grid) = the column (verified 2026-12).
 * Row containers have no label, so the row id is the reliable anchor.
 */
async function clickGridCell(
  c: Locator,
  q: Question,
  rowEntryId: string,
  row: string,
  col: string,
): Promise<void> {
  const role = q.type === "checkbox_grid" ? "checkbox" : "radio";
  const byField = c.locator(
    `[role="${role}"][data-field-id=${css(rowEntryId)}][data-answer-value=${css(col)}], [role="${role}"][data-field-id=${css(rowEntryId)}][data-value=${css(col)}]`,
  );
  if ((await byField.count()) > 0) return clickChecked(byField, `${row} → ${col}`);
  // Fallbacks: cells labelled "<column>, response for <row>", or a labelled row group.
  const labelled = c.locator(`[role="${role}"][aria-label=${css(`${col}, response for ${row}`)}]`);
  if ((await labelled.count()) > 0) return clickChecked(labelled, `${row} → ${col}`);
  const groupRole = q.type === "checkbox_grid" ? "group" : "radiogroup";
  const inRow = c
    .locator(`[role="${groupRole}"][aria-label=${css(row)}]`)
    .locator(
      `[role="${role}"][data-value=${css(col)}], [role="${role}"][data-answer-value=${css(col)}]`,
    );
  return clickChecked(inRow, `${row} → ${col}`);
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
    await pickFromListbox(page, c, ampm, hour < 12 ? "AM" : "PM", "AM/PM");
  }
}
