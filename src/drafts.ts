import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { Page } from "playwright-core";
import { log } from "./log.js";

export const DRAFT_TTL_MS = 10 * 60 * 1000;

interface DraftBase {
  id: string;
  formId: string;
  formTitle: string;
  createdAt: number;
  expiresAt: number;
  screenshotPaths: string[];
}

export interface FastDraft extends DraftBase {
  mode: "fast";
  /** URL-encoded /formResponse body, ready to POST. */
  body: string;
  /** Text expected on the confirmation page, if the form has a custom one. */
  confirmationMessage?: string;
}

export interface BrowserDraft extends DraftBase {
  mode: "browser";
  /** The live page, stopped on the last page right before Submit. */
  page: Page;
  /** Whether the page is in a visible window (a person can take over). */
  visible: boolean;
  /** A person must finish this one in the browser window; it can't be confirmed. */
  needsHuman: boolean;
  /** Text expected on the confirmation page, if the form has a custom one. */
  confirmationMessage?: string;
}

export type Draft = FastDraft | BrowserDraft;
export type NewDraft =
  | Omit<FastDraft, "id" | "createdAt" | "expiresAt">
  | Omit<BrowserDraft, "id" | "createdAt" | "expiresAt">;

export type TakeResult =
  | { ok: true; draft: Draft }
  | { ok: false; reason: "unknown" | "used" | "cancelled" | "expired" };

/**
 * In-memory, single-use drafts with a 10-minute lifetime.
 *
 * `take()` removes the draft before the caller acts on it, so a draft can never
 * be submitted twice, even if submission fails halfway.
 */
export class DraftStore {
  private readonly drafts = new Map<string, Draft>();
  /** Recently retired ids, so the assistant gets a precise reason. Bounded. */
  private readonly retired = new Map<string, "used" | "cancelled" | "expired">();
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly ttlMs = DRAFT_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {
    this.timer = setInterval(() => void this.sweep(), 30_000);
    this.timer.unref();
  }

  create(input: NewDraft): Draft {
    const createdAt = this.now();
    const draft = {
      ...input,
      id: randomUUID(),
      createdAt,
      expiresAt: createdAt + this.ttlMs,
    } as Draft;
    this.drafts.set(draft.id, draft);
    return draft;
  }

  /** Removes and returns a draft for submission. Single use. */
  take(id: string): TakeResult {
    const draft = this.drafts.get(id);
    if (!draft) {
      const reason = this.retired.get(id);
      return { ok: false, reason: reason ?? "unknown" };
    }
    this.drafts.delete(id);
    if (draft.expiresAt <= this.now()) {
      this.retire(id, "expired");
      void disposeDraft(draft, "expired");
      return { ok: false, reason: "expired" };
    }
    this.retire(id, "used");
    return { ok: true, draft };
  }

  /** Puts a taken draft back (used only when a precondition fails before anything was sent). */
  restore(draft: Draft): void {
    this.retired.delete(draft.id);
    this.drafts.set(draft.id, draft);
  }

  async cancel(id: string): Promise<TakeResult> {
    const draft = this.drafts.get(id);
    if (!draft) return { ok: false, reason: this.retired.get(id) ?? "unknown" };
    this.drafts.delete(id);
    this.retire(id, "cancelled");
    await disposeDraft(draft);
    return { ok: true, draft };
  }

  get size(): number {
    return this.drafts.size;
  }

  async sweep(): Promise<void> {
    const now = this.now();
    for (const [id, draft] of this.drafts) {
      if (draft.expiresAt > now) continue;
      this.drafts.delete(id);
      this.retire(id, "expired");
      log.info(`draft ${id} expired`);
      await disposeDraft(draft, "expired");
    }
  }

  async disposeAll(): Promise<void> {
    clearInterval(this.timer);
    const all = [...this.drafts.values()];
    this.drafts.clear();
    await Promise.all(all.map((d) => disposeDraft(d)));
  }

  private retire(id: string, reason: "used" | "cancelled" | "expired"): void {
    this.retired.set(id, reason);
    if (this.retired.size > 200) {
      const oldest = this.retired.keys().next().value;
      if (oldest !== undefined) this.retired.delete(oldest);
    }
  }
}

/**
 * Deletes the draft's screenshots and closes its page. Never throws.
 * On expiry, a visible needs-human window stays open: the user may be mid-way through it.
 * "hand-over" keeps a visible window open on purpose (e.g. a CAPTCHA after Submit).
 */
export async function disposeDraft(
  draft: Draft,
  why: "expired" | "done" | "hand-over" = "done",
): Promise<void> {
  await Promise.all(draft.screenshotPaths.map((p) => rm(p, { force: true }).catch(() => {})));
  const keepWindow =
    draft.mode === "browser" &&
    draft.visible &&
    (why === "hand-over" || (why === "expired" && draft.needsHuman));
  if (draft.mode === "browser" && !keepWindow && !draft.page.isClosed()) {
    await draft.page.close().catch(() => {});
  }
}

export const DRAFT_REASON_TEXT: Record<"unknown" | "used" | "cancelled" | "expired", string> = {
  unknown: "No draft with that id. Call prepare_submission first.",
  used: "This draft was already used. Each draft can be submitted only once; prepare a new one if needed.",
  cancelled: "This draft was cancelled. Prepare a new one if needed.",
  expired:
    "This draft expired (drafts last 10 minutes). Prepare it again and get the user's confirmation.",
};
