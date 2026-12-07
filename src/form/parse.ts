/**
 * Parser for Google Forms' embedded `FB_PUBLIC_LOAD_DATA_`.
 *
 * PURE MODULE: no network, browser or filesystem imports. It takes HTML (or the
 * already-extracted array) and returns a NormalizedForm. When Google changes the
 * format, this file and ./typeIds.ts should be the only things that need fixing.
 *
 * Every positional index into Google's arrays is named below, so a layout change
 * is a one-line fix. Indices marked "verified" were checked against live forms.
 */

import {
  DISPLAY_ONLY_TYPES,
  RAW_EMAIL_COLLECTION,
  RAW_NAV,
  RAW_TYPE,
  SIMPLE_TYPES,
} from "./typeIds.js";
import type {
  EmailCollection,
  GridRow,
  Navigation,
  NormalizedForm,
  Page,
  Question,
  TextValidation,
} from "./types.js";

// ---------------------------------------------------------------------------
// Raw layout
// ---------------------------------------------------------------------------

/** Positions inside FB_PUBLIC_LOAD_DATA_ (top level). */
const TOP = {
  FORM: 1, // verified
  FILE_NAME: 3, // verified: document title, used as a fallback title
  PUBLIC_PATH: 14, // verified: "e/<publicFormId>"
} as const;

/** Positions inside FB_PUBLIC_LOAD_DATA_[1]. */
const FORM = {
  DESCRIPTION: 0, // verified
  ITEMS: 1, // verified
  CONFIRMATION: 2, // verified: [message, ...flags]
  TITLE: 8, // verified
  SETTINGS: 10, // verified
} as const;

/** Positions inside FB_PUBLIC_LOAD_DATA_[1][10]. */
const SETTINGS = {
  EMAIL_COLLECTION: 6, // verified (see RAW_EMAIL_COLLECTION)
} as const;

/** Positions inside one item (question, section header, image, ...). */
const ITEM = {
  ID: 0, // verified
  TITLE: 1, // verified
  DESCRIPTION: 2, // verified
  TYPE: 3, // verified
  ENTRIES: 4, // verified: one entry per answer field (grid: one per row)
  PAGE_BREAK_NAV: 5, // verified: on page breaks, where the PREVIOUS page goes next
} as const;

/** Positions inside one entry (item[4][n]). */
const ENTRY = {
  ID: 0, // verified: the number used in `entry.<id>`
  OPTIONS: 1, // verified: [[label, ?, goTo, ?, isOther], ...]
  REQUIRED: 2, // verified: 1 | 0
  EXTRA: 3, // verified for scale: [minLabel, maxLabel]. Grid: [rowLabel]
  VALIDATION: 4, // verified: [[kind, operator, [args], message]]
  TIME_SETTINGS: 6, // time: [isDuration]
  DATE_SETTINGS: 7, // date: [includeTime, includeYear]
  GRID_SETTINGS: 11, // grid: [multiPerRow]
} as const;

/** Positions inside one option (entry[1][n]). */
const OPTION = {
  LABEL: 0, // verified
  GO_TO: 2, // verified: section item id, -2 continue, -3 submit
  IS_OTHER: 4, // verified: 1 for the "Other:" choice
} as const;

/** Text validation kinds we understand (entry[4][0][0]/[1]). */
const VALIDATION = {
  REGEX_KIND: 4, // verified
  REGEX_CONTAINS: 299, // verified (live form, "Contains")
  REGEX_MATCHES: 301, // verified (test form built with requireTextMatchesPattern)
} as const;

// ---------------------------------------------------------------------------
// Extraction from HTML
// ---------------------------------------------------------------------------

/** Key under which the "Other:" option's go-to-section is stored in `Question.branching`. */
export const OTHER_BRANCH_KEY = "__other_option__";

export class FormParseError extends Error {
  override name = "FormParseError";
}

const LOAD_DATA_RE = /FB_PUBLIC_LOAD_DATA_\s*=\s*([\s\S]*?);\s*<\/script>/;
const FBZX_RE = /name="fbzx"\s+value="([^"]*)"/;

/** Pulls the raw FB_PUBLIC_LOAD_DATA_ array out of a viewform page. */
export function extractLoadData(html: string): unknown[] {
  const match = LOAD_DATA_RE.exec(html);
  if (!match?.[1]) {
    throw new FormParseError(
      "FB_PUBLIC_LOAD_DATA_ not found in page. The form may be closed, require sign-in, or Google changed the page format.",
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(match[1]);
  } catch (err) {
    throw new FormParseError(`FB_PUBLIC_LOAD_DATA_ is not valid JSON: ${(err as Error).message}`);
  }
  if (!Array.isArray(data)) throw new FormParseError("FB_PUBLIC_LOAD_DATA_ is not an array.");
  return data;
}

/** The anti-duplicate token Google expects back on /formResponse. */
export function extractFbzx(html: string): string | undefined {
  return FBZX_RE.exec(html)?.[1];
}

export interface ParseOptions {
  /** Set by the caller when fetching hit a sign-in wall. */
  requiresSignIn?: boolean;
  /** Fallback form id (e.g. from the URL) if the data doesn't contain one. */
  formIdHint?: string;
}

export function parseFormHtml(html: string, opts: ParseOptions = {}): NormalizedForm {
  return normalizeForm(extractLoadData(html), opts);
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

type Raw = unknown;

const arr = (v: Raw): Raw[] | undefined => (Array.isArray(v) ? v : undefined);
const str = (v: Raw): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: Raw): number | undefined => (typeof v === "number" ? v : undefined);
const at = (v: Raw, i: number): Raw => arr(v)?.[i];
/** Empty strings become undefined so they're omitted from output. */
const text = (v: Raw): string | undefined => {
  const s = str(v)?.trim();
  return s ? s : undefined;
};

export function normalizeForm(data: unknown[], opts: ParseOptions = {}): NormalizedForm {
  const form = arr(data[TOP.FORM]);
  if (!form) throw new FormParseError("FB_PUBLIC_LOAD_DATA_[1] (form body) missing.");
  const items = arr(form[FORM.ITEMS]) ?? [];
  const warnings: string[] = [];

  const publicPath = str(data[TOP.PUBLIC_PATH]);
  const formId = publicPath?.replace(/^e\//, "") ?? opts.formIdHint;
  if (!formId) throw new FormParseError("Could not determine form id.");

  const emailRaw = num(at(form[FORM.SETTINGS], SETTINGS.EMAIL_COLLECTION));
  let emailCollection: EmailCollection = "none";
  if (emailRaw !== undefined) {
    emailCollection = RAW_EMAIL_COLLECTION[emailRaw] ?? "unknown";
    if (emailCollection === "unknown") {
      warnings.push(`Unrecognized email-collection setting ${emailRaw}.`);
    }
  }

  // First pass: page breaks → page index by section item id, page metadata.
  const sectionPage = new Map<number, number>();
  const pages: Page[] = [{ index: 0, next: { type: "next" } }];
  const pageBreakNav: Raw[] = []; // pageBreakNav[k] = raw nav stored on the break that starts page k+1
  for (const item of items) {
    if (num(at(item, ITEM.TYPE)) !== RAW_TYPE.PAGE_BREAK) continue;
    const index = pages.length;
    const id = num(at(item, ITEM.ID));
    if (id !== undefined) sectionPage.set(id, index);
    pageBreakNav.push(at(item, ITEM.PAGE_BREAK_NAV));
    pages.push({
      index,
      title: text(at(item, ITEM.TITLE)),
      description: text(at(item, ITEM.DESCRIPTION)),
      next: { type: "next" },
    });
  }
  const lastPage = pages.length - 1;

  const toNav = (raw: Raw): Navigation => {
    if (raw === null || raw === undefined || raw === RAW_NAV.CONTINUE) return { type: "next" };
    if (raw === RAW_NAV.SUBMIT) return { type: "submit" };
    if (typeof raw === "number") {
      const page = sectionPage.get(raw);
      if (page !== undefined) return { type: "page", page };
    }
    return { type: "unknown", raw };
  };

  // A page break stores where the page BEFORE it goes. The last page always submits.
  for (const page of pages) {
    page.next =
      page.index === lastPage ? { type: "submit" } : toNav(pageBreakNav[page.index] ?? null);
    if (page.next.type === "unknown") {
      warnings.push(`Page ${page.index} has an unrecognized navigation value.`);
    }
  }

  // Second pass: questions.
  const questions: Question[] = [];
  let page = 0;
  for (const item of items) {
    const rawType = num(at(item, ITEM.TYPE));
    if (rawType === RAW_TYPE.PAGE_BREAK) {
      page++;
      continue;
    }
    if (rawType === undefined || DISPLAY_ONLY_TYPES.has(rawType)) continue;
    const q = normalizeQuestion(item, rawType, page, toNav, warnings);
    if (q) questions.push(q);
  }

  return {
    formId,
    title: text(form[FORM.TITLE]) ?? text(data[TOP.FILE_NAME]) ?? "(untitled form)",
    description: text(form[FORM.DESCRIPTION]),
    // Verified-email forms load anonymously but stay read-only until the
    // respondent signs in (verified on live forms, 2026-12).
    requiresSignIn: (opts.requiresSignIn ?? false) || emailCollection === "verified",
    collectsEmail: emailCollection === "verified" || emailCollection === "respondent_input",
    emailCollection,
    pageCount: pages.length,
    pages,
    questions,
    confirmationMessage: text(at(form[FORM.CONFIRMATION], 0)),
    warnings,
  };
}

function normalizeQuestion(
  item: Raw,
  rawType: number,
  page: number,
  toNav: (raw: Raw) => Navigation,
  warnings: string[],
): Question | undefined {
  const id = num(at(item, ITEM.ID));
  const title = text(at(item, ITEM.TITLE)) ?? "(untitled question)";
  const entries = arr(at(item, ITEM.ENTRIES)) ?? [];
  const first = entries[0];
  if (id === undefined) {
    warnings.push(`Skipped an item without an id ("${title}").`);
    return undefined;
  }

  const base: Question = {
    questionId: String(id),
    title,
    description: text(at(item, ITEM.DESCRIPTION)),
    type: "unknown",
    required: num(at(first, ENTRY.REQUIRED)) === 1,
    page,
    rawType,
  };
  const entryId = num(at(first, ENTRY.ID));
  if (entryId !== undefined) base.entryId = String(entryId);

  if (rawType === RAW_TYPE.GRID) {
    return normalizeGrid(base, entries, warnings);
  }

  const type = SIMPLE_TYPES[rawType];
  if (!type) {
    warnings.push(
      `Question "${title}" has unknown type ${rawType}; it is listed as "unknown" and can't be filled automatically.`,
    );
    return { ...base, needsHuman: true };
  }
  const q: Question = { ...base, type };

  switch (type) {
    case "multiple_choice":
    case "dropdown":
    case "checkboxes": {
      const { options, allowsOther, branching } = readOptions(at(first, ENTRY.OPTIONS), toNav);
      q.options = options;
      if (allowsOther) q.allowsOther = true;
      // Branching only applies to single-choice questions; checkboxes never navigate.
      if (branching && type !== "checkboxes") q.branching = branching;
      break;
    }
    case "linear_scale":
    case "rating": {
      const { options } = readOptions(at(first, ENTRY.OPTIONS), toNav);
      q.options = options;
      const nums = options.map(Number).filter(Number.isFinite);
      if (nums.length > 0) {
        q.scale = {
          min: Math.min(...nums),
          max: Math.max(...nums),
          minLabel: text(at(at(first, ENTRY.EXTRA), 0)),
          maxLabel: text(at(at(first, ENTRY.EXTRA), 1)),
        };
      } else if (type === "rating") {
        warnings.push(`Rating question "${title}" has no readable scale.`);
      }
      break;
    }
    case "short_text":
    case "paragraph": {
      const validation = readValidation(at(first, ENTRY.VALIDATION));
      if (validation) q.validation = validation;
      break;
    }
    case "date": {
      const s = at(first, ENTRY.DATE_SETTINGS);
      q.date = { includeTime: num(at(s, 0)) === 1, includeYear: num(at(s, 1)) !== 0 };
      break;
    }
    case "time": {
      q.time = { duration: num(at(at(first, ENTRY.TIME_SETTINGS), 0)) === 1 };
      break;
    }
    case "file_upload":
      q.needsHuman = true;
      break;
  }
  return q;
}

function normalizeGrid(base: Question, entries: Raw[], warnings: string[]): Question {
  const rows: GridRow[] = [];
  let columns: string[] = [];
  let multiPerRow = false;
  for (const entry of entries) {
    const entryId = num(at(entry, ENTRY.ID));
    if (entryId === undefined) continue;
    rows.push({
      label: text(at(at(entry, ENTRY.EXTRA), 0)) ?? `Row ${rows.length + 1}`,
      entryId: String(entryId),
      required: num(at(entry, ENTRY.REQUIRED)) === 1,
    });
    if (columns.length === 0) {
      columns = (arr(at(entry, ENTRY.OPTIONS)) ?? [])
        .map((o) => str(at(o, OPTION.LABEL)))
        .filter((s): s is string => s !== undefined);
    }
    if (num(at(at(entry, ENTRY.GRID_SETTINGS), 0)) === 1) multiPerRow = true;
  }
  if (rows.length === 0) warnings.push(`Grid "${base.title}" has no rows.`);
  const { entryId: _unused, ...rest } = base;
  return {
    ...rest,
    type: multiPerRow ? "checkbox_grid" : "multiple_choice_grid",
    required: rows.some((r) => r.required),
    grid: { rows, columns, multiPerRow },
  };
}

function readOptions(
  raw: Raw,
  toNav: (raw: Raw) => Navigation,
): { options: string[]; allowsOther: boolean; branching?: Record<string, Navigation> } {
  const options: string[] = [];
  let allowsOther = false;
  let branching: Record<string, Navigation> | undefined;
  for (const o of arr(raw) ?? []) {
    const isOther = num(at(o, OPTION.IS_OTHER)) === 1;
    const label = isOther ? OTHER_BRANCH_KEY : str(at(o, OPTION.LABEL));
    if (label === undefined) continue;
    if (isOther) allowsOther = true;
    else options.push(label);
    const goTo = at(o, OPTION.GO_TO);
    if (goTo !== null && goTo !== undefined) {
      branching ??= {};
      branching[label] = toNav(goTo);
    }
  }
  return { options, allowsOther, branching };
}

function readValidation(raw: Raw): TextValidation | undefined {
  const rule = at(raw, 0);
  if (!rule) return undefined;
  const out: TextValidation = {};
  const message = text(at(rule, 3));
  if (message) out.message = message;
  const op = num(at(rule, 1));
  if (
    num(at(rule, 0)) === VALIDATION.REGEX_KIND &&
    (op === VALIDATION.REGEX_MATCHES || op === VALIDATION.REGEX_CONTAINS)
  ) {
    const pattern = str(at(at(rule, 2), 0));
    if (pattern) {
      out.pattern = pattern;
      out.patternMode = op === VALIDATION.REGEX_MATCHES ? "full" : "contains";
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
