import type { BrowserContext, Page } from "playwright-core";
import type { BrowserPageLoader } from "../form/loadForm.js";
import { log } from "../log.js";
import type { Paths } from "../paths.js";
import { isSignInUrl } from "../url.js";
import { BrowserUnavailableError, launchPersistent } from "./context.js";

const IDLE_CLOSE_MS = 60_000;

/**
 * Owns the single persistent browser context.
 *
 * - Launched lazily, only when a form needs it.
 * - Visible when a person may need to see or finish the form; headless otherwise.
 * - Closed after a minute with no open pages, which releases the profile lock
 *   so `gforms-mcp login` / `doctor` can run.
 */
export class BrowserManager {
  private current?: { context: BrowserContext; headless: boolean };
  private launching?: Promise<{ context: BrowserContext; headless: boolean }>;
  private readonly openPages = new Set<Page>();
  private idleTimer?: NodeJS.Timeout;

  constructor(
    private readonly paths: Paths,
    private readonly idleMs = IDLE_CLOSE_MS,
  ) {}

  async newPage(opts: { visible: boolean }): Promise<Page> {
    this.cancelIdle();
    const { context } = await this.ensure(opts.visible);
    // Reuse the blank tab a persistent context opens with, to avoid a stray empty window.
    const blank = context.pages().find((p) => p.url() === "about:blank" && !this.openPages.has(p));
    const page = blank ?? (await context.newPage());
    this.openPages.add(page);
    page.once("close", () => {
      this.openPages.delete(page);
      this.scheduleIdle();
    });
    return page;
  }

  /** Loads a viewform page through the signed-in profile (for sign-in-required forms). */
  readonly loader: BrowserPageLoader = async (url) => {
    const page = await this.newPage({ visible: false });
    try {
      await page.goto(withEnglishUi(url), { waitUntil: "domcontentloaded", timeout: 30_000 });
      if (isSignInUrl(page.url())) {
        throw new BrowserUnavailableError(
          "This form requires a Google sign-in and the gforms-mcp browser profile isn't signed in. Ask the user to run `npx gforms-mcp login` in a terminal, then try again.",
        );
      }
      await page
        .waitForFunction(() => "FB_PUBLIC_LOAD_DATA_" in window, undefined, { timeout: 15_000 })
        .catch(() => {});
      return { html: await page.content(), finalUrl: page.url() };
    } finally {
      await page.close().catch(() => {});
    }
  };

  async close(): Promise<void> {
    this.cancelIdle();
    const cur = this.current;
    this.current = undefined;
    if (cur) await cur.context.close().catch(() => {});
  }

  private async ensure(visible: boolean): Promise<{ context: BrowserContext; headless: boolean }> {
    if (this.launching) await this.launching.catch(() => {});
    if (this.current) {
      if (!visible || !this.current.headless) return this.current;
      if (this.openPages.size > 0) {
        // Handing a person an invisible window would strand the draft (and lock the profile).
        throw new BrowserUnavailableError(
          "A visible browser window is needed, but a headless browser session is busy with another draft. Confirm or cancel the other draft, then try again.",
        );
      }
      await this.close(); // relaunch visible
    }
    this.launching = launchPersistent(this.paths.browserProfile, { headless: !visible }).then(
      ({ context }) => {
        const cur = { context, headless: !visible };
        context.once("close", () => {
          if (this.current === cur) this.current = undefined;
          this.openPages.clear();
        });
        this.current = cur;
        return cur;
      },
    );
    try {
      return await this.launching;
    } finally {
      this.launching = undefined;
    }
  }

  private scheduleIdle(): void {
    if (this.openPages.size > 0 || !this.current) return;
    this.cancelIdle();
    this.idleTimer = setTimeout(() => {
      if (this.openPages.size === 0) {
        log.debug("closing idle browser");
        void this.close();
      }
    }, this.idleMs);
    this.idleTimer.unref();
  }

  private cancelIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }
}

/** Forces Google's interface language to English (labels like "Next"/"Submit"). */
export function withEnglishUi(url: string): string {
  const u = new URL(url);
  u.searchParams.set("hl", "en");
  return u.toString();
}
