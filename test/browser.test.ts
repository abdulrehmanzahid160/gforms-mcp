/**
 * Offline browser tests against a mock site that imitates Google Forms' DOM
 * (test/fixtures/mock-site). Exercises hydration waits, multi-page navigation,
 * every filler, screenshots and submit detection without touching Google.
 * Skipped when no Chrome/Chromium is installed.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { validateAnswers } from "../src/answers/validate.js";
import { findBrowser } from "../src/browser/chrome.js";
import { fillForm, submitPreparedPage } from "../src/browser/fill.js";
import { BrowserManager } from "../src/browser/manager.js";
import type { NormalizedForm } from "../src/form/types.js";
import { getPaths } from "../src/paths.js";

const site = (file: string) =>
  pathToFileURL(join(import.meta.dirname, "fixtures", "mock-site", file)).toString();

const form: NormalizedForm = {
  formId: "mock",
  title: "Mock Form",
  requiresSignIn: false,
  collectsEmail: false,
  emailCollection: "none",
  pageCount: 2,
  pages: [
    { index: 0, next: { type: "next" } },
    { index: 1, next: { type: "submit" } },
  ],
  warnings: [],
  questions: [
    {
      questionId: "1",
      entryId: "11",
      title: "Name",
      type: "short_text",
      required: true,
      page: 0,
      rawType: 0,
    },
    {
      questionId: "2",
      entryId: "12",
      title: "Pick one",
      type: "multiple_choice",
      required: true,
      options: ["A", "B"],
      allowsOther: true,
      page: 0,
      rawType: 2,
    },
    {
      questionId: "3",
      entryId: "13",
      title: "Pick many",
      type: "checkboxes",
      required: false,
      options: ["X", "Y"],
      page: 0,
      rawType: 4,
    },
    {
      questionId: "4",
      entryId: "14",
      title: "About",
      type: "paragraph",
      required: false,
      page: 0,
      rawType: 1,
    },
    {
      questionId: "5",
      entryId: "15",
      title: "Meal",
      type: "dropdown",
      required: true,
      options: ["Veg", "Fish"],
      page: 1,
      rawType: 3,
    },
    {
      questionId: "6",
      title: "Rate",
      type: "multiple_choice_grid",
      required: false,
      grid: {
        rows: [{ label: "Morning", entryId: "16", required: false }],
        columns: ["Bad", "Good"],
        multiPerRow: false,
      },
      page: 1,
      rawType: 7,
    },
    {
      questionId: "7",
      entryId: "17",
      title: "Day",
      type: "date",
      required: false,
      date: { includeYear: true, includeTime: false },
      page: 1,
      rawType: 9,
    },
    {
      questionId: "8",
      entryId: "18",
      title: "Time",
      type: "time",
      required: false,
      time: { duration: false },
      page: 1,
      rawType: 10,
    },
    {
      questionId: "9",
      title: "Days",
      type: "checkbox_grid",
      required: false,
      grid: {
        rows: [
          { label: "Week 1", entryId: "19", required: false },
          { label: "Week 2", entryId: "20", required: false },
        ],
        columns: ["Mon", "Tue"],
        multiPerRow: true,
      },
      page: 1,
      rawType: 7,
    },
  ],
};

const executable = findBrowser();
let browser: Browser;
let page: Page;
let shots: string;

describe.skipIf(!executable)("browser filling (mock Google Forms DOM)", () => {
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: executable?.path, headless: true });
  });
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach(async () => {
    shots = mkdtempSync(join(tmpdir(), "gforms-mcp-shots-"));
    page = await browser.newPage();
    return async () => {
      await page.close();
      rmSync(shots, { recursive: true, force: true });
    };
  });

  it("fills every page, screenshots each, stops before Submit, then submits", {
    timeout: 60_000,
  }, async () => {
    const validation = validateAnswers(form, [
      { questionId: "1", value: "Ada" },
      { questionId: "2", value: { other: "Zed" } },
      { questionId: "3", value: ["Y"] },
      { questionId: "4", value: "Hello\nthere" },
      { questionId: "5", value: "Fish" },
      { questionId: "6", value: { Morning: "Good" } },
      { questionId: "7", value: "2026-12-24" },
      { questionId: "8", value: "14:30" },
      { questionId: "9", value: { "Week 1": ["Mon", "Tue"], "Week 2": ["Tue"] } },
    ]);
    expect(validation.errors).toEqual([]);

    const result = await fillForm(page, {
      form,
      validation,
      viewUrl: site("page1.html"),
      screenshotDir: shots,
      draftId: "test",
    });
    expect(result.status).toBe("ready");
    expect(result.screenshots.map((s) => s.page)).toEqual([0, 1]);

    // Stopped on page 2 with everything filled, nothing submitted yet.
    expect(page.url()).toContain("page2.html");
    expect(await page.locator('[role="listbox"]').first().getAttribute("data-selected")).toBe(
      "Fish",
    );
    expect(
      await page.locator('[role="radio"][data-value="Good"]').getAttribute("aria-checked"),
    ).toBe("true");
    expect(await page.locator('input[type="date"]').inputValue()).toBe("2026-12-24");
    expect(await page.locator('input[aria-label="Hour"]').inputValue()).toBe("02");
    expect(await page.locator('input[aria-label="Minute"]').inputValue()).toBe("30");
    expect(await page.locator('[role="listbox"]').nth(1).getAttribute("data-selected")).toBe("PM");
    // Checkbox grid, keyed by row entry id: the leftover-clearing pass must not untick these.
    const cell = (row: string, col: string) =>
      page
        .locator(`[data-field-id="${row}"][data-answer-value="${col}"]`)
        .getAttribute("aria-checked");
    expect([
      await cell("19", "Mon"),
      await cell("19", "Tue"),
      await cell("20", "Mon"),
      await cell("20", "Tue"),
    ]).toEqual(["true", "true", "false", "true"]);

    const submitted = await submitPreparedPage(page);
    expect(submitted).toEqual({
      ok: true,
      message: "Thanks! Your response was recorded. — Mock Form",
    });
  });

  it("fills radios with Other text and checkboxes on page 1", { timeout: 30_000 }, async () => {
    const onePage: NormalizedForm = {
      ...form,
      pageCount: 1,
      pages: [{ index: 0, next: { type: "submit" } }],
      questions: form.questions.filter((q) => q.page === 0),
    };
    const validation = validateAnswers(onePage, [
      { questionId: "1", value: "Ada" },
      { questionId: "2", value: { other: "Zed" } },
      { questionId: "3", value: ["X", "Y"] },
    ]);
    // page1 has a Next button, not Submit, so the last-page check fails, after filling.
    await expect(
      fillForm(page, {
        form: onePage,
        validation,
        viewUrl: site("page1.html"),
        screenshotDir: shots,
        draftId: "t2",
      }),
    ).rejects.toThrow(/no Submit button/);
    expect(await page.locator('input[type="text"]').first().inputValue()).toBe("Ada");
    expect(await page.locator('[data-value="__other_option__"]').getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(await page.locator('input[aria-label="Other response"]').inputValue()).toBe("Zed");
    expect(await page.locator('[data-answer-value="X"]').getAttribute("aria-checked")).toBe("true");
    expect(await page.locator('[data-answer-value="Y"]').getAttribute("aria-checked")).toBe("true");
  });

  it("reports validation errors when Google rejects the submit", { timeout: 60_000 }, async () => {
    await page.goto(`${site("page2.html")}?reject=1`);
    await page.waitForTimeout(600); // let the mock hydrate
    const res = await submitPreparedPage(page);
    expect(res).toEqual({
      ok: false,
      reason: "Google rejected the response: This is a required question. Nothing was recorded.",
    });
  });

  it("asks for a person when a file upload is on the path", { timeout: 30_000 }, async () => {
    // Replace "Name" (page 1) with a required file upload.
    const f: NormalizedForm = {
      ...form,
      questions: [
        {
          questionId: "1",
          title: "Upload",
          type: "file_upload",
          required: true,
          needsHuman: true,
          page: 0,
          rawType: 13,
        },
        ...form.questions.slice(1),
      ],
    };
    const validation = validateAnswers(f, [
      { questionId: "2", value: "A" },
      { questionId: "5", value: "Veg" },
    ]);
    expect(validation.needsHuman.map((q) => q.title)).toEqual(["Upload"]);
    const res = await fillForm(page, {
      form: f,
      validation,
      viewUrl: site("page1.html"),
      screenshotDir: shots,
      draftId: "t3",
    });
    expect(res.status).toBe("needs_human");
    expect(res.humanInstructions).toMatch(/"Upload" \(file upload\)/);
    expect(page.url()).toContain("page1.html"); // stopped there; nothing advanced
  });
  it("never reports success for a page that isn't a confirmation", {
    timeout: 60_000,
  }, async () => {
    await page.goto(`${site("page2.html")}?elsewhere=1`);
    await page.waitForTimeout(600);
    const res = await submitPreparedPage(page);
    expect(res.ok).toBe(false);
    expect(res).toMatchObject({
      reason: expect.stringMatching(/may or may not have been recorded/),
    });
  });

  it("clears progress Google restored from an earlier attempt", { timeout: 30_000 }, async () => {
    const onePage: NormalizedForm = {
      ...form,
      pageCount: 1,
      pages: [{ index: 0, next: { type: "submit" } }],
      questions: form.questions
        .filter((q) => q.page === 0)
        .map((q) => (q.questionId === "2" ? { ...q, required: false } : q)),
    };
    const validation = validateAnswers(onePage, [
      { questionId: "1", value: "Ada" },
      { questionId: "3", value: ["Y"] },
    ]);
    await fillForm(page, {
      form: onePage,
      validation,
      viewUrl: `${site("page1.html")}?prefill=1`,
      screenshotDir: shots,
      draftId: "t4",
    }).catch(() => {}); // page1 has Next, not Submit; we only care about the page state
    expect(await page.locator('[data-answer-value="X"]').getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(await page.locator('[data-answer-value="Y"]').getAttribute("aria-checked")).toBe("true");
    expect(await page.locator("textarea").inputValue()).toBe("");
    expect(await page.locator('[role="radio"][aria-checked="true"]').count()).toBe(0);
  });

  it("follows the live form when branching can't be predicted", { timeout: 60_000 }, async () => {
    const unpredictable: NormalizedForm = {
      ...form,
      pages: [
        { index: 0, next: { type: "unknown", raw: -99 } },
        { index: 1, next: { type: "submit" } },
      ],
    };
    const validation = validateAnswers(unpredictable, [
      { questionId: "1", value: "Ada" },
      { questionId: "2", value: "A" },
      { questionId: "5", value: "Veg" },
    ]);
    expect(validation.navigationUnknown).toBe(true);
    expect(validation.pageHistory).toEqual([0]);
    const res = await fillForm(page, {
      form: unpredictable,
      validation,
      viewUrl: site("page1.html"),
      screenshotDir: shots,
      draftId: "t5",
    });
    expect(res.status).toBe("ready");
    expect(res.pagesFilled).toEqual([0, 1]);
    expect(await page.locator('[role="listbox"]').first().getAttribute("data-selected")).toBe(
      "Veg",
    );
  });
});

describe.skipIf(!executable)("BrowserManager", () => {
  it("refuses to hand a person an invisible window", { timeout: 60_000 }, async () => {
    const home = mkdtempSync(join(tmpdir(), "gforms-mcp-mgr-"));
    const manager = new BrowserManager(getPaths({ GFORMS_MCP_HOME: home }), 60_000);
    try {
      const busy = await manager.newPage({ visible: false });
      await expect(manager.newPage({ visible: true })).rejects.toThrow(
        /headless browser session is busy/,
      );
      await busy.close();
    } finally {
      await manager.close();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
