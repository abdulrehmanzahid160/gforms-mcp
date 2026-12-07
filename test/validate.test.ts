import { describe, expect, it } from "vitest";
import { buildPayload } from "../src/answers/payload.js";
import { displayValue } from "../src/answers/resolved.js";
import { renderSummary } from "../src/answers/summary.js";
import { validateAnswers } from "../src/answers/validate.js";
import { normalizeForm, parseFormHtml } from "../src/form/parse.js";
import { fixture } from "./helpers.js";

const basic = parseFormHtml(fixture("handmade-basic.html"));
const multi = parseFormHtml(fixture("handmade-multipage.html"));

const basicRequired = [
  { questionId: "100", value: "Ada" },
  { questionId: "103", value: "A" },
  { questionId: "107", value: 3 },
];

const messages = (r: ReturnType<typeof validateAnswers>) =>
  r.errors.map((e) => e.message).join("\n");

describe("validateAnswers: single page", () => {
  it("accepts a valid set and resolves values", () => {
    const r = validateAnswers(basic, basicRequired, { email: "ada@example.com" });
    expect(r.ok).toBe(true);
    expect(r.pageHistory).toEqual([0]);
    expect(r.email).toBe("ada@example.com");
    expect(r.answers.map((a) => displayValue(a.value))).toEqual(["Ada", "A", "3"]);
  });

  it("reports unknown ids, duplicates, missing required and email", () => {
    const r = validateAnswers(basic, [
      { questionId: "999", value: "x" },
      { questionId: "100", value: "Ada" },
      { questionId: "100", value: "Again" },
    ]);
    expect(r.ok).toBe(false);
    const m = messages(r);
    expect(m).toMatch(/Unknown questionId/);
    expect(m).toMatch(/Answered more than once/);
    expect(m).toMatch(/Required but not answered/);
    expect(m).toMatch(/collects the respondent's email/);
  });

  it("rejects bad options and suggests Other", () => {
    const r = validateAnswers(
      basic,
      [...basicRequired.slice(0, 2), { questionId: "107", value: 9 }],
      {
        email: "a@b.co",
      },
    );
    expect(messages(r)).toMatch(/"9" is not an option/);
    const r2 = validateAnswers(
      basic,
      [basicRequired[0], { questionId: "103", value: "Q" }, basicRequired[2]].filter(
        Boolean,
      ) as never,
      { email: "a@b.co" },
    );
    expect(messages(r2)).toMatch(/Use \{"other": "..."\}/);
  });

  it("matches options case-insensitively with a warning", () => {
    const r = validateAnswers(
      basic,
      [basicRequired[0], { questionId: "103", value: " a " }, basicRequired[2]] as never,
      {
        email: "a@b.co",
      },
    );
    expect(r.ok).toBe(true);
    expect(r.warnings.join()).toMatch(/matched " a " to option "A"/);
  });

  it("handles checkboxes with Other, ordering and dedupe", () => {
    const r = validateAnswers(
      basic,
      [
        ...basicRequired,
        { questionId: "104", value: ["Reading", { other: "Chess" }, "Music", "Reading"] },
      ],
      { email: "a@b.co" },
    );
    expect(r.ok).toBe(true);
    const cb = r.answers.find((a) => a.question.questionId === "104");
    expect(cb?.value).toEqual({ kind: "multi", choices: ["Music", "Reading"], other: "Chess" });
  });

  it("treats empty optional answers as blank and empty required ones as errors", () => {
    const r = validateAnswers(basic, [...basicRequired, { questionId: "102", value: "  " }], {
      email: "a@b.co",
    });
    expect(r.ok).toBe(true);
    expect(r.answers.some((a) => a.question.questionId === "102")).toBe(false);
    const r2 = validateAnswers(
      basic,
      [{ questionId: "100", value: "" }, ...basicRequired.slice(1)],
      {
        email: "a@b.co",
      },
    );
    expect(messages(r2)).toMatch(/answer is empty/);
  });

  it("rejects answers that break the form's regex rule, before any browser opens", () => {
    const phone = (value: string) =>
      validateAnswers(basic, [...basicRequired, { questionId: "101", value }], { email: "a@b.co" });
    expect(messages(phone("12"))).toMatch(/doesn't pass the form's rule "Enter 10 digits."/);
    // "Matches" is a full match: extra characters around a valid number fail too.
    expect(messages(phone("x0123456789"))).toMatch(/doesn't pass/);
    expect(phone("0123456789").ok).toBe(true);
  });

  it("checks 'Contains' rules as a partial match", () => {
    const contains = {
      ...basic,
      questions: basic.questions.map((q) =>
        q.questionId === "101"
          ? { ...q, validation: { pattern: "[0-9]{3}", patternMode: "contains" as const } }
          : q,
      ),
    };
    const r = validateAnswers(
      contains,
      [...basicRequired, { questionId: "101", value: "call 555 now" }],
      {
        email: "a@b.co",
      },
    );
    expect(r.ok).toBe(true);
  });

  it("strips newlines from short text", () => {
    const r = validateAnswers(
      basic,
      [{ questionId: "100", value: "Ada\nL" }, ...basicRequired.slice(1)],
      {
        email: "a@b.co",
      },
    );
    expect(r.ok).toBe(true);
    expect(r.warnings.join("\n")).toMatch(/line breaks will be removed/);
    expect(displayValue(r.answers[0]!.value)).toBe("Ada L");
  });

  it("rejects bad email and type mismatches", () => {
    const r = validateAnswers(
      basic,
      [{ questionId: "100", value: ["x"] }, ...basicRequired.slice(1)],
      {
        email: "nope",
      },
    );
    const m = messages(r);
    expect(m).toMatch(/Expected a text answer/);
    expect(m).toMatch(/not a valid email/);
  });
});

describe("validateAnswers: sections and branching", () => {
  const attending = { questionId: "200", value: "Yes" };
  const meal = { questionId: "201", value: "Veg" };
  const morning = { questionId: "202", value: { Morning: "Good" } };
  const date = { questionId: "204", value: "2026-12-24" };

  it("follows 'No → submit' and ignores later required questions", () => {
    const r = validateAnswers(multi, [{ questionId: "200", value: "No" }, meal]);
    expect(r.ok).toBe(true);
    expect(r.pageHistory).toEqual([0]);
    expect(r.warnings.join()).toMatch(/"Meal" is on a section that is skipped/);
    expect(r.answers.map((a) => a.question.questionId)).toEqual(["200"]);
  });

  it("follows 'Yes → page 3' and skips page 2", () => {
    const r = validateAnswers(multi, [attending, date]);
    expect(r.pageHistory).toEqual([0, 2]);
    // The upload question on page 3 needs a person.
    expect(r.needsHuman.map((q) => q.title)).toEqual(["Upload ticket"]);
    expect(r.ok).toBe(true);
  });

  it("refuses to fill file uploads and unknown types", () => {
    const r = validateAnswers(multi, [attending, date, { questionId: "206", value: "file.pdf" }]);
    expect(messages(r)).toMatch(/can't be filled automatically/);
  });

  it("validates grids", () => {
    const g = (value: unknown) => validateAnswers(multi, [{ questionId: "202", value } as never]);
    expect(messages(g({ Evening: "Good" }))).toMatch(/"Evening" is not a row/);
    expect(messages(g({ Morning: ["Bad", "OK"] }))).toMatch(/accepts only one column/);
    expect(messages(g({ Afternoon: "OK" }))).toMatch(/Row "Morning" is required/);
    expect(messages(g({ Morning: "Great" }))).toMatch(/"Great" is not an option/);
    expect(messages(g("Good"))).toMatch(/Expected an object of row → column/);
  });

  it("validates dates and times", () => {
    const d = (value: string) =>
      messages(validateAnswers(multi, [attending, { questionId: "204", value }]));
    expect(d("2026-02-30")).toMatch(/not a real date/);
    expect(d("12-24")).toMatch(/needs a year/);
    expect(d("2026-12-24 10:00")).toMatch(/date only/);
    expect(d("tomorrow")).toMatch(/Expected a date like "YYYY-MM-DD"/);
    const t = (value: string) =>
      validateAnswers(multi, [attending, date, { questionId: "205", value }]);
    expect(t("2:30 PM").answers.at(-1)?.value).toEqual({ kind: "time", hour: 14, minute: 30 });
    expect(t("12:05 am").answers.at(-1)?.value).toEqual({ kind: "time", hour: 0, minute: 5 });
    expect(messages(t("25:00"))).toMatch(/not a valid time of day/);
  });

  it("renders a page-grouped summary", () => {
    const r = validateAnswers(multi, [attending, meal, morning, date]);
    const md = renderSummary(multi, r);
    expect(md).toContain("| **Page 1** | |");
    expect(md).toContain("| **Page 3: Logistics** | |");
    expect(md).not.toContain("Page 2");
    expect(md).toContain("| Upload ticket | _(you fill this in the browser)_ |");
  });
});

describe("review regressions", () => {
  it("follows go-to-section on the Other option", () => {
    const data = [
      null,
      [
        null,
        [
          [
            1,
            "Q1",
            null,
            2,
            [
              [
                10,
                [
                  ["A", null, 900, null, 0],
                  ["", null, 901, null, 1],
                ],
                1,
              ],
            ],
          ],
          [900, "S2", null, 8, null, null],
          [2, "Q2", null, 0, [[20, null, 1]]],
          [901, "S3", null, 8, null, -3],
          [3, "Q3", null, 0, [[30, null, 1]]],
        ],
      ],
    ];
    const f = normalizeForm(data, { formIdHint: "x" });
    expect(f.questions[0]?.branching).toEqual({
      A: { type: "page", page: 1 },
      __other_option__: { type: "page", page: 2 },
    });
    const r = validateAnswers(f, [
      { questionId: "1", value: { other: "zzz" } },
      { questionId: "3", value: "x" },
    ]);
    expect(r.errors).toEqual([]);
    expect(r.pageHistory).toEqual([0, 2]);
  });

  it("rejects a grid row answered twice (case-insensitive keys)", () => {
    const r = validateAnswers(multi, [
      { questionId: "202", value: { Morning: "Good", morning: "Bad" } },
    ]);
    expect(messages(r)).toMatch(/answered more than once/);
  });

  it("marks answers on pages a needs-human draft didn't fill", () => {
    const r = validateAnswers(multi, [
      { questionId: "200", value: "Yes" },
      { questionId: "204", value: "2026-12-24" },
    ]);
    const md = renderSummary(multi, r, { filledPages: [0] });
    expect(md).toContain("2026-12-24 _(not filled: enter it in the browser)_");
    expect(md).toContain("| Attending? * | Yes |");
  });
});

describe("buildPayload", () => {
  it("encodes every answer kind the way the viewform page does", () => {
    const r = validateAnswers(
      basic,
      [
        { questionId: "100", value: "Ada" },
        { questionId: "102", value: "Line 1\nLine 2" },
        { questionId: "103", value: { other: "Z" } },
        { questionId: "104", value: ["Music", { other: "Chess" }] },
        { questionId: "107", value: "5" },
      ],
      { email: "ada@example.com" },
    );
    const p = buildPayload({ form: basic, validation: r, fbzx: "123" });
    expect([...p.entries()]).toEqual([
      ["entry.1000", "Ada"],
      ["entry.1002", "Line 1\nLine 2"],
      ["entry.1003", "__other_option__"],
      ["entry.1003.other_option_response", "Z"],
      ["entry.1004", "Music"],
      ["entry.1004", "__other_option__"],
      ["entry.1004.other_option_response", "Chess"],
      ["entry.1007", "5"],
      ["entry.1003_sentinel", ""],
      ["entry.1004_sentinel", ""],
      ["entry.1007_sentinel", ""],
      ["emailAddress", "ada@example.com"],
      ["fvv", "1"],
      ["partialResponse", '[null,null,"123"]'],
      ["pageHistory", "0"],
      ["fbzx", "123"],
    ]);
  });

  it("encodes grids, dates, times and pageHistory across sections", () => {
    const r = validateAnswers(multi, [
      { questionId: "200", value: "Yes" },
      { questionId: "204", value: "2026-01-05" },
      { questionId: "205", value: "09:30" },
    ]);
    const p = buildPayload({ form: multi, validation: r, fbzx: "z" });
    expect(p.get("pageHistory")).toBe("0,2");
    expect(p.get("entry.2040_year")).toBe("2026");
    expect(p.get("entry.2040_month")).toBe("1");
    expect(p.get("entry.2040_day")).toBe("5");
    expect(p.get("entry.2050_hour")).toBe("09");
    expect(p.get("entry.2050_minute")).toBe("30");
    // Page 2 wasn't visited: no sentinel for its dropdown.
    expect(p.has("entry.2001_sentinel")).toBe(false);

    const g = validateAnswers(multi, [
      { questionId: "200", value: "Yes" },
      { questionId: "204", value: "2026-01-05" },
    ]);
    g.answers.push({
      question: multi.questions.find((q) => q.questionId === "203")!,
      value: {
        kind: "grid",
        rows: [{ entryId: "2030", label: "Morning", columns: ["Mon", "Tue"] }],
      },
    });
    expect(buildPayload({ form: multi, validation: g, fbzx: "z" }).getAll("entry.2030")).toEqual([
      "Mon",
      "Tue",
    ]);
  });
});
