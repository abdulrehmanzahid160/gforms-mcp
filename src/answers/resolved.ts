import type { Question } from "../form/types.js";

/** An answer after validation: matched to exact option labels and parsed into parts. */
export type ResolvedValue =
  | { kind: "text"; text: string }
  | { kind: "choice"; choice: string }
  | { kind: "other"; text: string }
  | { kind: "multi"; choices: string[]; other?: string }
  | { kind: "grid"; rows: { entryId: string; label: string; columns: string[] }[] }
  | {
      kind: "date";
      year?: number;
      month: number;
      day: number;
      hour?: number;
      minute?: number;
    }
  | { kind: "time"; hour: number; minute: number; second?: number };

export interface ResolvedAnswer {
  question: Question;
  value: ResolvedValue;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Human-readable form of an answer, used in previews. */
export function displayValue(v: ResolvedValue): string {
  switch (v.kind) {
    case "text":
      return v.text;
    case "choice":
      return v.choice;
    case "other":
      return `Other: ${v.text}`;
    case "multi":
      return [...v.choices, ...(v.other !== undefined ? [`Other: ${v.other}`] : [])].join(", ");
    case "grid":
      return v.rows.map((r) => `${r.label} → ${r.columns.join(", ")}`).join("; ");
    case "date": {
      const date = `${v.year !== undefined ? `${v.year}-` : ""}${pad(v.month)}-${pad(v.day)}`;
      return v.hour !== undefined ? `${date} ${pad(v.hour)}:${pad(v.minute ?? 0)}` : date;
    }
    case "time":
      return `${pad(v.hour)}:${pad(v.minute)}${v.second !== undefined ? `:${pad(v.second)}` : ""}`;
  }
}
