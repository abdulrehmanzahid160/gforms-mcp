import type { NormalizedForm } from "../form/types.js";
import { displayValue } from "./resolved.js";
import type { ValidationResult } from "./validate.js";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ↵ ");

/** Markdown question → answer table, grouped by page, for the user to review. */
export function renderSummary(form: NormalizedForm, result: ValidationResult): string {
  const answers = new Map(result.answers.map((a) => [a.question.questionId, a]));
  const lines: string[] = [];
  if (result.email) lines.push(`**Email recorded with the response:** ${result.email}`, "");
  lines.push("| Question | Answer |", "|---|---|");
  for (const page of result.pageHistory) {
    if (form.pageCount > 1) {
      const title = form.pages[page]?.title;
      lines.push(`| **Page ${page + 1}${title ? `: ${cell(title)}` : ""}** | |`);
    }
    for (const q of form.questions) {
      if (q.page !== page) continue;
      const a = answers.get(q.questionId);
      const label = `${cell(q.title)}${q.required ? " *" : ""}`;
      let answer = a ? cell(displayValue(a.value)) : "_(blank)_";
      if (q.needsHuman) answer = "_(you fill this in the browser)_";
      lines.push(`| ${label} | ${answer} |`);
    }
  }
  return lines.join("\n");
}
