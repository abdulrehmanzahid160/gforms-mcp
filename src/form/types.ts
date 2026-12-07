/**
 * Public, normalized shape of a Google Form, as returned by `inspect_form`.
 *
 * This is the contract with the assistant, so it is deliberately independent
 * of Google's internal FB_PUBLIC_LOAD_DATA_ layout (see ./parse.ts for that).
 */

export const QUESTION_TYPES = [
  "short_text",
  "paragraph",
  "multiple_choice",
  "checkboxes",
  "dropdown",
  "linear_scale",
  "rating",
  "multiple_choice_grid",
  "checkbox_grid",
  "date",
  "time",
  "file_upload",
  "unknown",
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];

/** Where the form goes after a page (or after picking an option). */
export type Navigation =
  | { type: "next" }
  | { type: "submit" }
  | { type: "page"; page: number }
  /** A navigation value this version doesn't understand. Fast mode refuses to guess. */
  | { type: "unknown"; raw: unknown };

export interface ScaleInfo {
  min: number;
  max: number;
  minLabel?: string;
  maxLabel?: string;
}

export interface GridRow {
  label: string;
  entryId: string;
  required: boolean;
}

export interface GridInfo {
  rows: GridRow[];
  columns: string[];
  multiPerRow: boolean;
}

export interface DateInfo {
  includeYear: boolean;
  includeTime: boolean;
}

export interface TimeInfo {
  /** "Duration" (elapsed time, HH:MM:SS) rather than time of day. */
  duration: boolean;
}

export interface TextValidation {
  /** The creator's custom error text, a good hint for the expected format. */
  message?: string;
  /** Regex the answer must match, when the creator used "Regular expression → Matches". */
  pattern?: string;
  /** "full": the whole answer must match ("Matches"). "contains": a match anywhere ("Contains"). */
  patternMode?: "full" | "contains";
}

export interface Question {
  questionId: string;
  /** The `entry.<id>` submitted for this question. Grids use `grid.rows[].entryId` instead. */
  entryId?: string;
  title: string;
  description?: string;
  type: QuestionType;
  required: boolean;
  /** Choices for multiple choice / checkboxes / dropdown / scale / rating. "Other" is not listed here. */
  options?: string[];
  allowsOther?: boolean;
  scale?: ScaleInfo;
  grid?: GridInfo;
  date?: DateInfo;
  time?: TimeInfo;
  validation?: TextValidation;
  /**
   * Option label → where the form goes if that option is picked ("Go to section based on answer").
   * The "Other:" option, if it branches, is keyed "__other_option__".
   */
  branching?: Record<string, Navigation>;
  /** 0-based page (section) index. */
  page: number;
  /** True for question types that can never be automated (file upload). */
  needsHuman?: boolean;
  /** Google's raw numeric type, kept for debugging unknown types. */
  rawType: number;
}

export interface Page {
  index: number;
  title?: string;
  description?: string;
  /** Where the form goes after this page if no branching option overrides it. */
  next: Navigation;
}

export type EmailCollection = "none" | "verified" | "respondent_input" | "unknown";

export interface NormalizedForm {
  formId: string;
  title: string;
  description?: string;
  requiresSignIn: boolean;
  collectsEmail: boolean;
  emailCollection: EmailCollection;
  pageCount: number;
  pages: Page[];
  questions: Question[];
  confirmationMessage?: string;
  /** Things the parser noticed but couldn't fully interpret. */
  warnings: string[];
}
