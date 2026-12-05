import { mkdir } from "node:fs/promises";
import { type BrowserContext, chromium } from "playwright-core";
import { log } from "../log.js";
import { type BrowserExecutable, CHROME_NOT_FOUND_HELP, findBrowser } from "./chrome.js";

export class BrowserUnavailableError extends Error {
  override name = "BrowserUnavailableError";
}

export interface LaunchOptions {
  headless: boolean;
}

/** Cookies that indicate an active Google session. */
const GOOGLE_SESSION_COOKIES = new Set(["SID", "__Secure-1PSID", "__Secure-3PSID"]);

/**
 * Launches the dedicated persistent profile. Only one process can hold a
 * Chrome user-data-dir at a time; a clear error is raised if it's in use.
 */
export async function launchPersistent(
  userDataDir: string,
  opts: LaunchOptions,
): Promise<{ context: BrowserContext; browser: BrowserExecutable }> {
  const browser = findBrowser();
  if (!browser) throw new BrowserUnavailableError(CHROME_NOT_FOUND_HELP);
  await mkdir(userDataDir, { recursive: true });
  try {
    const context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: browser.path,
      headless: opts.headless,
      viewport: { width: 900, height: 900 },
      // Google's UI text (Next/Submit, AM/PM pickers) follows the viewer's locale.
      // Pin it so selectors behave the same for everyone. Form content is unaffected.
      locale: "en-US",
    });
    log.debug(`launched ${browser.kind} (${opts.headless ? "headless" : "visible"})`);
    return { context, browser };
  } catch (err) {
    const msg = (err as Error).message;
    if (/user data directory is already in use|ProcessSingleton|SingletonLock/i.test(msg)) {
      throw new BrowserUnavailableError(
        "The gforms-mcp browser profile is already in use by another process (an open login window, or another gforms-mcp server). Close it and try again.",
      );
    }
    throw new BrowserUnavailableError(`Could not start ${browser.kind} at ${browser.path}: ${msg}`);
  }
}

export async function hasGoogleSession(context: BrowserContext): Promise<boolean> {
  const cookies = await context.cookies(["https://accounts.google.com", "https://docs.google.com"]);
  const now = Date.now() / 1000;
  return cookies.some(
    (c) => GOOGLE_SESSION_COOKIES.has(c.name) && (c.expires === -1 || c.expires > now),
  );
}
