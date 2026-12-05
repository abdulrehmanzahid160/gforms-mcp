import type { NormalizedForm } from "../form/types.js";
import { displayValue } from "./resolved.js";
import type { ValidationResult } from "./validate.js";

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ↵ ");

export interface SummaryOptions {
  /**
   * Pages gforms-mcp actually filled (needs-human drafts stop early). Answers on
   * other pages are shown as "enter in the browser" so the preview never
   * overstates what was filled.
   */
  filledPages?: number[];
}

/** Markdown question → answer table, grouped by page, for the user to review. */
export function renderSummary(
  form: NormalizedForm,
  result: ValidationResult,
  opts: SummaryOptions = {},
): string {
  const answers = new Map(result.answers.map((a) => [a.question.questionId, a]));
  const filled = opts.filledPages ? new Set(opts.filledPages) : undefined;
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
      else if (filled && !filled.has(page)) {
        answer = a ? `${answer} _(not filled: enter it in the browser)_` : answer;
      }
      lines.push(`| ${label} | ${answer} |`);
    }
  }
  return lines.join("\n");
}
