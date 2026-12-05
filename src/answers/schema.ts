import { z } from "zod";

/** `{ "other": "text" }` selects the "Other:" choice with that text. */
export const OtherValue = z.object({ other: z.string() }).strict();

/**
 * Answer value shapes, by question type:
 * - short_text / paragraph: "text"
 * - multiple_choice / dropdown: "Option" or { other: "text" }
 * - checkboxes: ["A", "B", { other: "text" }]
 * - linear_scale / rating: 4 or "4"
 * - multiple_choice_grid: { "Row label": "Column" }
 * - checkbox_grid: { "Row label": ["Col A", "Col B"] }
 * - date: "YYYY-MM-DD" (or "MM-DD" without year; add " HH:MM" when the date includes time)
 * - time: "HH:MM" 24-hour, or "HH:MM:SS" for durations
 */
export const AnswerValue = z.union([
  z.string(),
  z.number(),
  OtherValue,
  z.array(z.union([z.string(), OtherValue])),
  z.record(z.string(), z.union([z.string(), z.array(z.string())])),
]);

export const AnswerInput = z.object({
  questionId: z
    .union([z.string(), z.number()])
    .transform(String)
    .describe("questionId from inspect_form."),
  value: AnswerValue.describe(
    'Answer. Text: "..."; choice: "Option" or {"other":"..."}; checkboxes: ["A",{"other":"..."}]; scale: 4; grid: {"Row":"Col"} or {"Row":["Col"]}; date: "YYYY-MM-DD" (+" HH:MM" if it has time); time: "HH:MM" (duration "HH:MM:SS").',
  ),
});

export type AnswerValue = z.infer<typeof AnswerValue>;
export type AnswerInput = z.infer<typeof AnswerInput>;
