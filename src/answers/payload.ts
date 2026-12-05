/**
 * Builds the URL-encoded body Google's /formResponse endpoint expects. PURE.
 *
 * Field names (as sent by the viewform page itself):
 * - entry.<id>=<value>                     text, choice, scale (repeated for checkboxes)
 * - entry.<id>=__other_option__ + entry.<id>.other_option_response=<text>
 * - entry.<rowEntryId>=<column>            one per grid row (repeated for checkbox grids)
 * - entry.<id>_year/_month/_day/_hour/_minute     date (and date+time)
 * - entry.<id>_hour/_minute(/_second)              time / duration
 * - entry.<id>_sentinel=                   sent for every choice question shown
 * - emailAddress, fvv, pageHistory, fbzx, partialResponse, submissionTimestamp
 */

import type { NormalizedForm } from "../form/types.js";
import type { ValidationResult } from "./validate.js";

export const OTHER_OPTION = "__other_option__";

const CHOICE_TYPES = new Set([
  "multiple_choice",
  "dropdown",
  "checkboxes",
  "linear_scale",
  "rating",
]);

export interface PayloadInput {
  form: NormalizedForm;
  validation: ValidationResult;
  fbzx: string;
}

export function buildPayload({ form, validation, fbzx }: PayloadInput): URLSearchParams {
  const p = new URLSearchParams();
  const visited = new Set(validation.pageHistory);

  for (const { question: q, value: v } of validation.answers) {
    const key = `entry.${q.entryId}`;
    switch (v.kind) {
      case "text":
        p.append(key, v.text);
        break;
      case "choice":
        p.append(key, v.choice);
        break;
      case "other":
        p.append(key, OTHER_OPTION);
        p.append(`${key}.other_option_response`, v.text);
        break;
      case "multi":
        for (const c of v.choices) p.append(key, c);
        if (v.other !== undefined) {
          p.append(key, OTHER_OPTION);
          p.append(`${key}.other_option_response`, v.other);
        }
        break;
      case "grid":
        for (const row of v.rows)
          for (const col of row.columns) p.append(`entry.${row.entryId}`, col);
        break;
      case "date":
        if (v.year !== undefined) p.append(`${key}_year`, String(v.year));
        p.append(`${key}_month`, String(v.month));
        p.append(`${key}_day`, String(v.day));
        if (v.hour !== undefined) {
          p.append(`${key}_hour`, pad(v.hour));
          p.append(`${key}_minute`, pad(v.minute ?? 0));
        }
        break;
      case "time":
        p.append(`${key}_hour`, pad(v.hour));
        p.append(`${key}_minute`, pad(v.minute));
        if (v.second !== undefined) p.append(`${key}_second`, pad(v.second));
        break;
    }
  }

  // The real page sends an empty sentinel for each choice question it shows.
  for (const q of form.questions) {
    if (visited.has(q.page) && CHOICE_TYPES.has(q.type) && q.entryId) {
      p.append(`entry.${q.entryId}_sentinel`, "");
    }
  }

  if (validation.email) p.append("emailAddress", validation.email);
  p.append("fvv", "1");
  p.append("partialResponse", JSON.stringify([null, null, fbzx]));
  p.append("pageHistory", validation.pageHistory.join(","));
  p.append("fbzx", fbzx);
  return p;
}

const pad = (n: number) => String(n).padStart(2, "0");
