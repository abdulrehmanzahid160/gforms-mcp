import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { log } from "./log.js";

/** Only the form id and time are stored. Never answers. */
export interface SubmitLogEntry {
  formId: string;
  at: string;
}

export const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export class SubmitLog {
  constructor(
    private readonly path: string,
    private readonly now: () => number = Date.now,
  ) {}

  async entries(): Promise<SubmitLogEntry[]> {
    try {
      const data: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (!Array.isArray(data)) return [];
      return data.filter(
        (e): e is SubmitLogEntry =>
          typeof e === "object" &&
          e !== null &&
          typeof e.formId === "string" &&
          typeof e.at === "string",
      );
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT")
        log.warn(`submit log unreadable: ${(err as Error).message}`);
      return [];
    }
  }

  /** Most recent submission of this form within the window, if any. */
  async recent(
    formId: string,
    withinMs = DUPLICATE_WINDOW_MS,
  ): Promise<SubmitLogEntry | undefined> {
    const cutoff = this.now() - withinMs;
    return (await this.entries())
      .filter((e) => e.formId === formId && Date.parse(e.at) >= cutoff)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  }

  /** Serializes read-modify-write cycles so concurrent confirms don't lose entries. */
  private queue: Promise<void> = Promise.resolve();

  record(formId: string): Promise<void> {
    const at = new Date(this.now()).toISOString();
    const run = this.queue.then(() => this.append({ formId, at }));
    this.queue = run.catch(() => {});
    return run;
  }

  private async append(entry: SubmitLogEntry): Promise<void> {
    const cutoff = this.now() - RETENTION_MS;
    const kept = (await this.entries()).filter((e) => Date.parse(e.at) >= cutoff);
    kept.push(entry);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${randomUUID()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(kept, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.path);
  }
}

export function duplicateWarning(
  entry: SubmitLogEntry | undefined,
  now = Date.now(),
): string | undefined {
  if (!entry) return undefined;
  const hours = Math.max(0, (now - Date.parse(entry.at)) / 3_600_000);
  const minutes = Math.round(hours * 60);
  const ago =
    hours >= 1
      ? `${hours.toFixed(1)} hours`
      : minutes < 1
        ? "less than a minute"
        : `${minutes} minute${minutes === 1 ? "" : "s"}`;
  return `gforms-mcp already submitted this form ${ago} ago. Make sure the user really wants another response.`;
}
