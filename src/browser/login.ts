import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import type { Paths } from "../paths.js";
import { CHROME_NOT_FOUND_HELP, findBrowser } from "./chrome.js";
import { hasGoogleSession, launchPersistent } from "./context.js";

const SIGN_IN_URL =
  "https://accounts.google.com/ServiceLogin?continue=https%3A%2F%2Fdocs.google.com%2Fforms%2F";

/**
 * `gforms-mcp login`
 *
 * Opens a normal (non-automated) Chrome window on the dedicated profile so the
 * user can sign in to Google by hand. Google often refuses sign-in inside
 * automation-controlled browsers, so Playwright is deliberately NOT attached here;
 * it reuses the cookies later. Waits until the user closes the window.
 */
export async function runLogin(paths: Paths): Promise<void> {
  const browser = findBrowser();
  if (!browser) {
    process.stderr.write(`${CHROME_NOT_FOUND_HELP}\n`);
    process.exitCode = 1;
    return;
  }
  await mkdir(paths.browserProfile, { recursive: true });

  process.stderr.write(
    [
      "Opening a browser window with gforms-mcp's own profile (not your everyday Chrome profile).",
      "1. Sign in to the Google account you use for forms.",
      "2. Close the browser window when you're done. This command finishes then.",
      `Profile: ${paths.browserProfile}`,
      "",
    ].join("\n"),
  );

  const child = spawn(
    browser.path,
    [
      `--user-data-dir=${paths.browserProfile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      SIGN_IN_URL,
    ],
    { stdio: "ignore" },
  );
  await new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", () => resolve());
  });

  // Give Chrome a moment to release the profile lock, then verify.
  await new Promise((r) => setTimeout(r, 1500));
  try {
    const { context } = await launchPersistent(paths.browserProfile, { headless: true });
    const ok = await hasGoogleSession(context).finally(() => context.close());
    process.stderr.write(
      ok
        ? "Signed in. gforms-mcp can now open forms that require a Google account.\n"
        : "No Google session found. Run `npx gforms-mcp login` again and make sure you finish signing in before closing the window.\n",
    );
    if (!ok) process.exitCode = 1;
  } catch (err) {
    process.stderr.write(`Could not verify the login: ${(err as Error).message}\n`);
    process.exitCode = 1;
  }
}
