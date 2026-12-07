import { describe, expect, it } from "vitest";
import {
  extractFbzx,
  extractLoadData,
  FormParseError,
  normalizeForm,
  parseFormHtml,
} from "../src/form/parse.js";
import type { Question } from "../src/form/types.js";
import { fixture } from "./helpers.js";

const byTitle = (qs: Question[], title: string): Question => {
  const q = qs.find((x) => x.title === title);
  if (!q) throw new Error(`no question titled ${title}`);
  return q;
};

describe("extractLoadData", () => {
  it("throws a FormParseError when the data is missing", () => {
    expect(() => extractLoadData("<html>no data</html>")).toThrow(FormParseError);
  });

  it("throws a FormParseError on malformed JSON", () => {
    expect(() => extractLoadData("<script>var FB_PUBLIC_LOAD_DATA_ = [1,2,;</script>")).toThrow(
      /not valid JSON/,
    );
  });

  it("extracts the fbzx token", () => {
    expect(extractFbzx(fixture("handmade-basic.html"))).toBe("-1111111111111111111");
    expect(extractFbzx("<html></html>")).toBeUndefined();
  });
});

describe("handmade-basic", () => {
  const form = parseFormHtml(fixture("handmade-basic.html"));

  it("matches snapshot", () => {
    expect(form).toMatchSnapshot();
  });

  it("reads form metadata", () => {
    expect(form.formId).toBe("1FAIpQLSfHANDMADEbasic000000000000000000000000000000000");
    expect(form.title).toBe("Handmade Basic Form");
    expect(form.emailCollection).toBe("respondent_input");
    expect(form.collectsEmail).toBe(true);
    expect(form.pageCount).toBe(1);
    expect(form.pages[0]?.next).toEqual({ type: "submit" });
    expect(form.confirmationMessage).toBe("Your response has been recorded.");
    expect(form.warnings).toEqual([]);
  });

  it("skips display-only items (title, image)", () => {
    expect(form.questions.map((q) => q.title)).not.toContain("Just a heading");
    expect(form.questions.every((q) => q.rawType !== 11 && q.rawType !== 6)).toBe(true);
  });

  it("reads text questions and regex validation", () => {
    const phone = byTitle(form.questions, "Phone");
    expect(phone).toMatchObject({
      type: "short_text",
      entryId: "1001",
      required: false,
      validation: { message: "Enter 10 digits.", pattern: "^[0-9]{10}$" },
    });
    expect(byTitle(form.questions, "About you").type).toBe("paragraph");
  });

  it("separates the Other option from regular options", () => {
    const section = byTitle(form.questions, "Section");
    expect(section.type).toBe("multiple_choice");
    expect(section.options).toEqual(["A", "B", "C"]);
    expect(section.allowsOther).toBe(true);
    expect(section.required).toBe(true);
    expect(section.branching).toBeUndefined();
    const interests = byTitle(form.questions, "Interests");
    expect(interests.type).toBe("checkboxes");
    expect(interests.allowsOther).toBe(true);
  });

  it("reads linear scale bounds and labels", () => {
    expect(byTitle(form.questions, "Satisfaction").scale).toEqual({
      min: 1,
      max: 5,
      minLabel: "Poor",
      maxLabel: "Great",
    });
  });
});

describe("handmade-multipage", () => {
  const form = parseFormHtml(fixture("handmade-multipage.html"));

  it("matches snapshot", () => {
    expect(form).toMatchSnapshot();
  });

  it("assigns pages and page navigation", () => {
    expect(form.pageCount).toBe(3);
    expect(form.pages.map((p) => p.title)).toEqual([undefined, "Details", "Logistics"]);
    expect(form.pages.map((p) => p.next)).toEqual([
      { type: "next" },
      { type: "next" },
      { type: "submit" },
    ]);
    expect(byTitle(form.questions, "Attending?").page).toBe(0);
    expect(byTitle(form.questions, "Meal").page).toBe(1);
    expect(byTitle(form.questions, "Arrival date").page).toBe(2);
  });

  it("resolves option branching to pages and submit", () => {
    expect(byTitle(form.questions, "Attending?").branching).toEqual({
      Yes: { type: "page", page: 2 },
      No: { type: "submit" },
    });
  });

  it("distinguishes multiple-choice and checkbox grids", () => {
    const mc = byTitle(form.questions, "Rate the sessions");
    expect(mc.type).toBe("multiple_choice_grid");
    expect(mc.entryId).toBeUndefined();
    expect(mc.required).toBe(true);
    expect(mc.grid).toEqual({
      rows: [
        { label: "Morning", entryId: "2020", required: true },
        { label: "Afternoon", entryId: "2021", required: false },
      ],
      columns: ["Bad", "OK", "Good"],
      multiPerRow: false,
    });
    const cb = byTitle(form.questions, "Which days?");
    expect(cb.type).toBe("checkbox_grid");
    expect(cb.grid?.multiPerRow).toBe(true);
  });

  it("reads date, time, upload, rating and dropdown", () => {
    expect(byTitle(form.questions, "Meal").type).toBe("dropdown");
    expect(byTitle(form.questions, "Arrival date").date).toEqual({
      includeTime: false,
      includeYear: true,
    });
    expect(byTitle(form.questions, "Arrival time").time).toEqual({ duration: false });
    expect(byTitle(form.questions, "Upload ticket")).toMatchObject({
      type: "file_upload",
      needsHuman: true,
    });
    expect(byTitle(form.questions, "Rate us").scale).toMatchObject({ min: 1, max: 5 });
  });

  it("flags unknown types instead of throwing", () => {
    expect(byTitle(form.questions, "Mystery widget")).toMatchObject({
      type: "unknown",
      rawType: 99,
      needsHuman: true,
    });
    expect(form.warnings.some((w) => w.includes("unknown type 99"))).toBe(true);
  });
});

/**
 * The real public test form (built by scripts/create-test-form.gs), saved with
 * `node scripts/dump-form.mjs <url> --save test/fixtures/all-types.html`.
 */
describe("all-types (real test form, 2026-12)", () => {
  const form = parseFormHtml(fixture("all-types.html"));
  const q = (title: string) => byTitle(form.questions, title);

  it("matches snapshot", () => {
    expect(form).toMatchSnapshot();
  });

  it("parses every question type without warnings", () => {
    expect(form.warnings).toEqual([]);
    expect(form.questions.map((x) => x.type).sort()).toEqual(
      [
        "checkbox_grid",
        "checkboxes",
        "date",
        "date",
        "dropdown",
        "linear_scale",
        "multiple_choice",
        "multiple_choice",
        "multiple_choice_grid",
        "paragraph",
        "rating",
        "short_text",
        "short_text",
        "short_text",
        "short_text",
        "time",
        "time",
      ].sort(),
    );
    expect(form.emailCollection).toBe("respondent_input");
    expect(form.requiresSignIn).toBe(false);
    expect(form.pageCount).toBe(3);
  });

  it("reads regex 'Matches' (301) as a full match", () => {
    expect(q("Phone").validation).toEqual({
      message: "Enter 10 digits.",
      pattern: "^[0-9]{10}$",
      patternMode: "full",
    });
  });

  it("reads grids, dates, times and rating", () => {
    expect(q("Rate sessions").grid?.multiPerRow).toBe(false);
    expect(q("Available days")).toMatchObject({
      type: "checkbox_grid",
      grid: { columns: ["Mon", "Tue", "Wed"], multiPerRow: true },
    });
    expect(q("Birthday").date).toEqual({ includeTime: false, includeYear: true });
    expect(q("Appointment").date).toEqual({ includeTime: true, includeYear: true });
    expect(q("Arrival time").time).toEqual({ duration: false });
    expect(q("Duration").time).toEqual({ duration: true });
    expect(q("Rate us").scale).toMatchObject({ min: 1, max: 5 });
    expect(q("City")).toMatchObject({
      type: "dropdown",
      options: ["Lahore", "Karachi", "Islamabad"],
    });
  });

  it("reads Other options and section branching", () => {
    expect(q("Favourite season").allowsOther).toBe(true);
    expect(q("Interests").allowsOther).toBe(true);
    expect(q("Section").branching).toEqual({
      A: { type: "next" },
      B: { type: "page", page: 1 },
      C: { type: "page", page: 2 },
    });
    expect(form.pages.map((p) => p.next)).toEqual([
      { type: "next" },
      { type: "submit" },
      { type: "submit" },
    ]);
  });
});

describe("normalizeForm robustness", () => {
  it("throws when the form body is missing", () => {
    expect(() => normalizeForm([null, null])).toThrow(FormParseError);
  });

  it("falls back to the id hint and the file name", () => {
    const form = normalizeForm(
      [null, [null, [], null, null, null, null, null, null, null], "/forms", "File"],
      {
        formIdHint: "abc",
      },
    );
    expect(form.formId).toBe("abc");
    expect(form.title).toBe("File");
    expect(form.questions).toEqual([]);
  });

  it("treats verified email collection as requiring sign-in", () => {
    const data = [
      null,
      [
        null,
        [],
        null,
        null,
        null,
        null,
        null,
        null,
        "T",
        null,
        [null, null, null, null, null, null, 2],
      ],
    ];
    const form = normalizeForm(data, { formIdHint: "x" });
    expect(form.emailCollection).toBe("verified");
    expect(form.collectsEmail).toBe(true);
    expect(form.requiresSignIn).toBe(true);
  });

  it("reports unknown navigation values", () => {
    const data = [
      null,
      [
        null,
        [
          [1, "Q", null, 2, [[10, [["X", null, 12345, null, 0]], 0]]],
          [2, "P", null, 8, null, -7],
        ],
      ],
    ];
    const form = normalizeForm(data, { formIdHint: "x" });
    expect(form.pages[0]?.next).toEqual({ type: "unknown", raw: -7 });
    expect(form.questions[0]?.branching).toEqual({ X: { type: "unknown", raw: 12345 } });
    expect(form.warnings.length).toBeGreaterThan(0);
  });
});
