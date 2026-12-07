/**
 * Validates assistant-supplied answers against a parsed form. PURE: no I/O.
 * Runs before any browser is opened, so mistakes come back fast and cheap.
 */

import type { NormalizedForm, Question } from "../form/types.js";
import { computePath } from "./navigation.js";
import type { ResolvedAnswer, ResolvedValue } from "./resolved.js";
import type { AnswerInput, AnswerValue } from "./schema.js";

export interface Issue {
  questionId?: string;
  title?: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: Issue[];
  warnings: string[];
  /** Answers on the pages the respondent will actually see, in form order. */
  answers: ResolvedAnswer[];
  /** Pages visited, in order (Google's `pageHistory`). */
  pageHistory: number[];
  /** Branching couldn't be computed; only browser mode can follow it. */
  navigationUnknown: boolean;
  /** Questions on the visited path that a person must handle (file upload, unknown types). */
  needsHuman: Question[];
  /** Respondent email, when the form collects it via a typed field. */
  email?: string;
}

export interface ValidateOptions {
  email?: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class AnswerError extends Error {}

export function validateAnswers(
  form: NormalizedForm,
  input: AnswerInput[],
  opts: ValidateOptions = {},
): ValidationResult {
  const errors: Issue[] = [];
  const warnings: string[] = [];
  const questions = new Map(form.questions.map((q) => [q.questionId, q]));
  const seen = new Set<string>();
  const resolved: ResolvedAnswer[] = [];

  for (const { questionId, value } of input) {
    const q = questions.get(questionId);
    if (!q) {
      errors.push({
        questionId,
        message: `Unknown questionId. Valid ids: ${form.questions.map((x) => x.questionId).join(", ")}`,
      });
      continue;
    }
    if (seen.has(questionId)) {
      errors.push({ questionId, title: q.title, message: "Answered more than once." });
      continue;
    }
    seen.add(questionId);
    if (q.needsHuman) {
      errors.push({
        questionId,
        title: q.title,
        message: `"${q.type}" questions can't be filled automatically. Leave it out; the user will handle it in the browser.`,
      });
      continue;
    }
    try {
      const v = resolveValue(q, value, warnings);
      if (v) resolved.push({ question: q, value: v });
    } catch (err) {
      if (!(err instanceof AnswerError)) throw err;
      errors.push({ questionId, title: q.title, message: err.message });
    }
  }

  // Follow branching with the answers given, then check what's required on that path.
  const path = computePath(form, resolved);
  const visited = new Set(path.pages);
  let navigationUnknown = false;
  if (!path.ok) {
    if (path.reason === "loop") {
      errors.push({ message: `The form's sections loop with these answers (${path.detail}).` });
    } else {
      navigationUnknown = true;
      warnings.push(
        `${path.detail} The page path can't be predicted, so the form will be filled in the browser.`,
      );
    }
  }
  // If navigation is unknown, conservatively treat every page from there on as visited.
  const isVisited = (page: number) =>
    visited.has(page) || (navigationUnknown && page > Math.max(...path.pages));

  const answers = resolved.filter((a) => {
    if (isVisited(a.question.page)) return true;
    warnings.push(
      `"${a.question.title}" is on a section that is skipped with these answers, so it won't be submitted.`,
    );
    return false;
  });
  const answered = new Set(answers.map((a) => a.question.questionId));

  const needsHuman: Question[] = [];
  for (const q of form.questions) {
    if (!isVisited(q.page)) continue;
    if (q.needsHuman) {
      if (q.required || q.type === "file_upload") needsHuman.push(q);
      else warnings.push(`"${q.title}" (${q.type}) will be left blank.`);
      continue;
    }
    if (q.required && !answered.has(q.questionId)) {
      errors.push({
        questionId: q.questionId,
        title: q.title,
        message: "Required but not answered.",
      });
    }
  }

  let email: string | undefined;
  if (form.emailCollection === "respondent_input") {
    if (!opts.email) {
      errors.push({
        message: "This form collects the respondent's email. Pass `email` (e.g. from the profile).",
      });
    } else if (!EMAIL_RE.test(opts.email.trim())) {
      errors.push({ message: `"${opts.email}" is not a valid email address.` });
    } else {
      email = opts.email.trim();
    }
  } else if (opts.email && form.emailCollection === "verified") {
    warnings.push(
      "This form records the signed-in Google account's email; the `email` argument is ignored.",
    );
  } else if (opts.email) {
    warnings.push("This form doesn't collect email; the `email` argument is ignored.");
  }

  answers.sort((a, b) => form.questions.indexOf(a.question) - form.questions.indexOf(b.question));

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    answers,
    pageHistory: path.pages,
    navigationUnknown,
    needsHuman,
    email,
  };
}

// ---------------------------------------------------------------------------

function isEmpty(value: AnswerValue): boolean {
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === "object" && value !== null && !("other" in value)) {
    return Object.keys(value).length === 0;
  }
  return false;
}

/** Returns undefined for a deliberately blank optional answer. */
function resolveValue(
  q: Question,
  value: AnswerValue,
  warnings: string[],
): ResolvedValue | undefined {
  if (isEmpty(value)) {
    if (q.required) throw new AnswerError("Required but the answer is empty.");
    return undefined;
  }
  switch (q.type) {
    case "short_text":
    case "paragraph":
      return resolveText(q, value, warnings);
    case "multiple_choice":
    case "dropdown":
    case "linear_scale":
    case "rating":
      return resolveSingle(q, value, warnings);
    case "checkboxes":
      return resolveMulti(q, value, warnings);
    case "multiple_choice_grid":
    case "checkbox_grid":
      return resolveGrid(q, value, warnings);
    case "date":
      return resolveDate(q, value, warnings);
    case "time":
      return resolveTime(q, value);
    case "file_upload":
    case "unknown":
      throw new AnswerError(`"${q.type}" questions can't be filled automatically.`);
  }
}

function expectString(value: AnswerValue, what: string): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  throw new AnswerError(`Expected ${what}, got ${JSON.stringify(value)}.`);
}

function resolveText(q: Question, value: AnswerValue, warnings: string[]): ResolvedValue {
  const text = expectString(value, "a text answer");
  if (q.type === "short_text" && /[\r\n]/.test(text)) {
    warnings.push(`"${q.title}" is a short-answer field; line breaks will be removed.`);
  }
  const cleaned = q.type === "short_text" ? text.replace(/[\r\n]+/g, " ") : text;
  const pattern = q.validation?.pattern;
  if (pattern) {
    let re: RegExp | undefined;
    try {
      re = new RegExp(q.validation?.patternMode === "full" ? `^(?:${pattern})$` : pattern);
    } catch {
      // Google uses RE2; a pattern JS can't compile is just not checked.
    }
    // Google would reject this at Next/Submit; say so now, before any browser opens.
    if (re && !re.test(cleaned)) {
      throw new AnswerError(
        `"${cleaned}" doesn't pass the form's rule${q.validation?.message ? ` "${q.validation.message}"` : ""} (pattern ${pattern}).`,
      );
    }
  }
  return { kind: "text", text: cleaned };
}

/** Exact match first, then a unique trimmed case-insensitive match. */
function matchOption(
  q: Question,
  options: string[],
  raw: string,
  warnings: string[],
): string | undefined {
  if (options.includes(raw)) return raw;
  const norm = raw.trim().toLowerCase();
  const hits = options.filter((o) => o.trim().toLowerCase() === norm);
  if (hits.length === 1 && hits[0] !== undefined) {
    warnings.push(`"${q.title}": matched "${raw}" to option "${hits[0]}".`);
    return hits[0];
  }
  return undefined;
}

function noSuchOption(q: Question, raw: string, options: string[]): AnswerError {
  const other = q.allowsOther ? ' Use {"other": "..."} for a custom answer.' : "";
  return new AnswerError(
    `"${raw}" is not an option. Options: ${options.map((o) => JSON.stringify(o)).join(", ")}.${other}`,
  );
}

function resolveSingle(q: Question, value: AnswerValue, warnings: string[]): ResolvedValue {
  const options = q.options ?? [];
  if (typeof value === "object" && value !== null && !Array.isArray(value) && "other" in value) {
    if (!q.allowsOther) throw new AnswerError('This question has no "Other" option.');
    const text = String(value.other).trim();
    if (!text) throw new AnswerError('"Other" needs some text.');
    return { kind: "other", text };
  }
  if (Array.isArray(value)) {
    if (value.length !== 1) throw new AnswerError("Only one option can be chosen.");
    return resolveSingle(q, value[0] as AnswerValue, warnings);
  }
  const raw = expectString(value, "one option");
  const choice = matchOption(q, options, raw, warnings);
  if (choice === undefined) throw noSuchOption(q, raw, options);
  return { kind: "choice", choice };
}

function resolveMulti(q: Question, value: AnswerValue, warnings: string[]): ResolvedValue {
  const options = q.options ?? [];
  let list: (string | { other: string })[];
  if (Array.isArray(value)) list = value;
  else if (typeof value === "object" && "other" in value && typeof value.other === "string") {
    list = [{ other: value.other }];
  } else list = [expectString(value, "a list of options")];
  const choices: string[] = [];
  let other: string | undefined;
  for (const item of list) {
    if (typeof item === "object") {
      if (!q.allowsOther) throw new AnswerError('This question has no "Other" option.');
      if (other !== undefined) throw new AnswerError('"Other" given more than once.');
      other = item.other.trim();
      if (!other) throw new AnswerError('"Other" needs some text.');
      continue;
    }
    const choice = matchOption(q, options, item, warnings);
    if (choice === undefined) throw noSuchOption(q, item, options);
    if (!choices.includes(choice)) choices.push(choice);
  }
  // Keep the form's option order so payloads and previews are stable.
  choices.sort((a, b) => options.indexOf(a) - options.indexOf(b));
  return other === undefined ? { kind: "multi", choices } : { kind: "multi", choices, other };
}

function resolveGrid(q: Question, value: AnswerValue, warnings: string[]): ResolvedValue {
  const grid = q.grid;
  if (!grid) throw new AnswerError("Grid layout missing.");
  if (typeof value !== "object" || value === null || Array.isArray(value) || "other" in value) {
    throw new AnswerError(
      `Expected an object of row → column, e.g. {"${grid.rows[0]?.label ?? "Row"}": "${grid.columns[0] ?? "Column"}"}.`,
    );
  }
  const map = value as Record<string, string | string[]>;
  const rows: { entryId: string; label: string; columns: string[] }[] = [];
  const rowLabels = grid.rows.map((r) => r.label);
  const seenRows = new Set<string>();
  for (const [rawRow, rawCols] of Object.entries(map)) {
    const label = matchOption(q, rowLabels, rawRow, warnings);
    const row = grid.rows.find((r) => r.label === label);
    if (!row) {
      throw new AnswerError(
        `"${rawRow}" is not a row. Rows: ${rowLabels.map((r) => JSON.stringify(r)).join(", ")}.`,
      );
    }
    if (seenRows.has(row.entryId)) {
      throw new AnswerError(`Row "${row.label}" is answered more than once.`);
    }
    seenRows.add(row.entryId);
    const cols: string[] = typeof rawCols === "string" ? [rawCols] : rawCols;
    if (!grid.multiPerRow && cols.length > 1) {
      throw new AnswerError(`Row "${row.label}" accepts only one column.`);
    }
    const columns = cols
      .filter((c) => c.trim() !== "")
      .map((c) => {
        const col = matchOption(q, grid.columns, c, warnings);
        if (col === undefined) throw noSuchOption(q, c, grid.columns);
        return col;
      });
    if (columns.length > 0) rows.push({ entryId: row.entryId, label: row.label, columns });
  }
  for (const r of grid.rows) {
    if (r.required && !rows.some((x) => x.entryId === r.entryId)) {
      throw new AnswerError(`Row "${r.label}" is required.`);
    }
  }
  rows.sort(
    (a, b) =>
      grid.rows.findIndex((r) => r.entryId === a.entryId) -
      grid.rows.findIndex((r) => r.entryId === b.entryId),
  );
  return { kind: "grid", rows };
}

const DATE_RE = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?$/;

function resolveDate(q: Question, value: AnswerValue, warnings: string[]): ResolvedValue {
  const includeYear = q.date?.includeYear ?? true;
  const includeTime = q.date?.includeTime ?? false;
  const raw = expectString(value, "a date").trim();
  const m = DATE_RE.exec(raw);
  const example = `${includeYear ? "YYYY-" : ""}MM-DD${includeTime ? " HH:MM" : ""}`;
  if (!m) throw new AnswerError(`Expected a date like "${example}", got "${raw}".`);
  let year = m[1] !== undefined ? Number(m[1]) : undefined;
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = m[4] !== undefined ? Number(m[4]) : undefined;
  const minute = m[5] !== undefined ? Number(m[5]) : undefined;

  if (includeYear && year === undefined) {
    throw new AnswerError(`This date needs a year: "${example}".`);
  }
  if (!includeYear && year !== undefined) {
    warnings.push(`"${q.title}" has no year field; the year ${year} is dropped.`);
    year = undefined;
  }
  const check = new Date(Date.UTC(year ?? 2000, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new AnswerError(`"${raw}" is not a real date.`);
  }
  if (includeTime && hour === undefined) {
    throw new AnswerError(`This question needs a date and time: "${example}".`);
  }
  if (hour !== undefined) {
    if (!includeTime) throw new AnswerError(`This question takes a date only: "${example}".`);
    if (hour > 23 || (minute ?? 0) > 59) throw new AnswerError(`"${raw}" has an invalid time.`);
  }
  return hour !== undefined
    ? { kind: "date", year, month, day, hour, minute }
    : { kind: "date", year, month, day };
}

const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/;

function resolveTime(q: Question, value: AnswerValue): ResolvedValue {
  const duration = q.time?.duration ?? false;
  const raw = expectString(value, "a time").trim();
  const m = TIME_RE.exec(raw);
  if (!m) {
    throw new AnswerError(
      `Expected ${duration ? '"HH:MM:SS" (duration)' : '"HH:MM" (24-hour)'}, got "${raw}".`,
    );
  }
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  const second = m[3] !== undefined ? Number(m[3]) : undefined;
  const ampm = m[4]?.toLowerCase();
  if (minute > 59 || (second ?? 0) > 59) throw new AnswerError(`"${raw}" is not a valid time.`);
  if (duration) {
    if (ampm) throw new AnswerError("Durations don't take AM/PM.");
    if (hour > 72) throw new AnswerError("Durations can be at most 72 hours.");
    return { kind: "time", hour, minute, second: second ?? 0 };
  }
  if (ampm) {
    if (hour < 1 || hour > 12) throw new AnswerError(`"${raw}" is not a valid 12-hour time.`);
    hour = (hour % 12) + (ampm === "pm" ? 12 : 0);
  }
  if (hour > 23) throw new AnswerError(`"${raw}" is not a valid time of day.`);
  return { kind: "time", hour, minute };
}
