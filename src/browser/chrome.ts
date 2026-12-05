import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

export type BrowserKind = "chrome" | "chromium";

export interface BrowserExecutable {
  kind: BrowserKind;
  path: string;
}

export const CHROME_NOT_FOUND_HELP = `Google Chrome was not found.
Install Chrome (recommended), or install Playwright's Chromium with:
  npx playwright install chromium
You can also point gforms-mcp at a browser with GFORMS_MCP_CHROME_PATH=/path/to/chrome.`;

function chromeCandidates(env: NodeJS.ProcessEnv): string[] {
  switch (process.platform) {
    case "win32":
      return [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA]
        .filter((d): d is string => Boolean(d))
        .map((d) => join(d, "Google", "Chrome", "Application", "chrome.exe"));
    case "darwin":
      return [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        join(homedir(), "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      ];
    default: {
      const fromPath = ["google-chrome-stable", "google-chrome"].flatMap((bin) => {
        try {
          return [execFileSync("which", [bin], { encoding: "utf8" }).trim()];
        } catch {
          return [];
        }
      });
      return [...fromPath, "/opt/google/chrome/chrome", "/usr/bin/google-chrome"];
    }
  }
}

/**
 * Finds the browser to use, in order:
 * 1. GFORMS_MCP_CHROME_PATH
 * 2. The user's installed Google Chrome
 * 3. Playwright's downloaded Chromium (`npx playwright install chromium`)
 */
export function findBrowser(env: NodeJS.ProcessEnv = process.env): BrowserExecutable | undefined {
  const override = env.GFORMS_MCP_CHROME_PATH;
  if (override) return existsSync(override) ? { kind: "chrome", path: override } : undefined;

  const chrome = chromeCandidates(env).find((p) => p && existsSync(p));
  if (chrome) return { kind: "chrome", path: chrome };

  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) return { kind: "chromium", path: bundled };
  } catch {
    // playwright-core throws if no browser registry entry exists
  }
  return undefined;
}
