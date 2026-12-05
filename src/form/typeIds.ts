import type { QuestionType } from "./types.js";

/**
 * Google's numeric item types inside FB_PUBLIC_LOAD_DATA_ (item[3]).
 *
 * This is undocumented. Each entry notes how it was verified; see
 * CONTRIBUTING.md before changing anything here.
 */
export const RAW_TYPE = {
  SHORT_TEXT: 0, // verified against live forms (2026-12)
  PARAGRAPH: 1, // verified against live forms (2026-12)
  MULTIPLE_CHOICE: 2, // verified against live forms (2026-12)
  DROPDOWN: 3,
  CHECKBOXES: 4, // verified against live forms (2026-12)
  LINEAR_SCALE: 5, // verified against live forms (2026-12)
  TITLE_AND_DESCRIPTION: 6, // verified against live forms (2026-12)
  GRID: 7, // multiple-choice grid and checkbox grid share this type
  PAGE_BREAK: 8, // verified against live forms (2026-12)
  DATE: 9,
  TIME: 10,
  IMAGE: 11, // verified against live forms (2026-12)
  VIDEO: 12,
  FILE_UPLOAD: 13,
  RATING: 18,
} as const;

/** Items that carry no answer and are skipped (page breaks are handled separately). */
export const DISPLAY_ONLY_TYPES: ReadonlySet<number> = new Set([
  RAW_TYPE.TITLE_AND_DESCRIPTION,
  RAW_TYPE.IMAGE,
  RAW_TYPE.VIDEO,
]);

/** Simple one-to-one mappings. Grids are resolved in the parser (MC vs checkbox flag). */
export const SIMPLE_TYPES: Readonly<Record<number, QuestionType>> = {
  [RAW_TYPE.SHORT_TEXT]: "short_text",
  [RAW_TYPE.PARAGRAPH]: "paragraph",
  [RAW_TYPE.MULTIPLE_CHOICE]: "multiple_choice",
  [RAW_TYPE.DROPDOWN]: "dropdown",
  [RAW_TYPE.CHECKBOXES]: "checkboxes",
  [RAW_TYPE.LINEAR_SCALE]: "linear_scale",
  [RAW_TYPE.DATE]: "date",
  [RAW_TYPE.TIME]: "time",
  [RAW_TYPE.FILE_UPLOAD]: "file_upload",
  [RAW_TYPE.RATING]: "rating",
};

/** Special navigation values used by page breaks (item[5]) and options (option[2]). */
export const RAW_NAV = {
  CONTINUE: -2, // verified against live forms (2026-12)
  SUBMIT: -3, // verified against live forms (2026-12)
} as const;

/** FB_PUBLIC_LOAD_DATA_[1][10][6]. Verified: 1 and 3 on live forms; 2 seen alongside "Record my email". */
export const RAW_EMAIL_COLLECTION: Readonly<
  Record<number, "none" | "verified" | "respondent_input">
> = {
  1: "none",
  2: "verified",
  3: "respondent_input",
};
