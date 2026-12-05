import { existsSync } from "node:fs";
import { findBrowser } from "./browser/chrome.js";
import { hasGoogleSession, launchPersistent } from "./browser/context.js";
import type { Paths } from "./paths.js";
import { looksLikeExample, readProfile } from "./profile.js";
import { USER_AGENT, VERSION } from "./version.js";

export type CheckStatus = "ok" | "warn" | "fail" | "info";

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface DoctorOptions {
  /** Skip launching the browser (faster; used in tests). */
  skipBrowserLaunch?: boolean;
  /** Skip the network check. */
  offline?: boolean;
}

export async function runDoctor(paths: Paths, opts: DoctorOptions = {}): Promise<Check[]> {
  const checks: Check[] = [];

  const major = Number(process.versions.node.split(".")[0]);
  checks.push({
    name: "Node.js",
    status: major >= 20 ? "ok" : "fail",
    detail: `v${process.versions.node}${major >= 20 ? "" : " (gforms-mcp needs Node 20 or newer)"}`,
  });

  checks.push({ name: "Config dir", status: "info", detail: paths.configDir });

  checks.push(await checkProfile(paths));

  const browser = findBrowser();
  if (!browser) {
    checks.push({
      name: "Browser",
      status: "fail",
      detail:
        "Chrome not found. Install Google Chrome, or run `npx playwright install chromium`. Only needed for sign-in-required forms and file uploads.",
    });
  } else {
    checks.push({
      name: "Browser",
      status: browser.kind === "chrome" ? "ok" : "warn",
      detail:
        browser.kind === "chrome"
          ? `Google Chrome at ${browser.path}`
          : `Using Playwright Chromium at ${browser.path} (Google Chrome is recommended)`,
    });
  }

  checks.push(await checkLogin(paths, Boolean(browser) && !opts.skipBrowserLaunch));

  if (!opts.offline) checks.push(await checkNetwork());

  return checks;
}

async function checkProfile(paths: Paths): Promise<Check> {
  const name = "Profile";
  if (!existsSync(paths.profile)) {
    return {
      name,
      status: "warn",
      detail: `Not created yet. Run \`npx gforms-mcp init-profile\` (expected at ${paths.profile}).`,
    };
  }
  try {
    const profile = await readProfile(paths.profile);
    const fields = Object.keys(profile).filter((k) => k !== "notes");
    if (looksLikeExample(profile)) {
      return {
        name,
        status: "warn",
        detail: `${paths.profile} still contains the example values. Edit it with your details.`,
      };
    }
    return {
      name,
      status: fields.length > 0 ? "ok" : "warn",
      detail: `${fields.length} field(s): ${fields.join(", ") || "(none)"}. ${paths.profile}`,
    };
  } catch (err) {
    return { name, status: "fail", detail: (err as Error).message };
  }
}

async function checkLogin(paths: Paths, launch: boolean): Promise<Check> {
  const name = "Google login";
  if (!existsSync(paths.browserProfile)) {
    return {
      name,
      status: "warn",
      detail:
        "Not signed in. Only needed for forms that require sign-in or have file uploads. Run `npx gforms-mcp login`.",
    };
  }
  if (!launch) {
    return { name, status: "info", detail: `Browser profile at ${paths.browserProfile}` };
  }
  try {
    const { context } = await launchPersistent(paths.browserProfile, { headless: true });
    try {
      const signedIn = await hasGoogleSession(context);
      return signedIn
        ? { name, status: "ok", detail: "Signed in (dedicated browser profile)." }
        : {
            name,
            status: "warn",
            detail: "Browser profile exists but has no Google session. Run `npx gforms-mcp login`.",
          };
    } finally {
      await context.close();
    }
  } catch (err) {
    return { name, status: "warn", detail: (err as Error).message };
  }
}

async function checkNetwork(): Promise<Check> {
  const name = "Network";
  try {
    // Any HTTP response proves reachability. Don't follow redirects: /forms/
    // bounces to a slow marketing page.
    await fetch("https://docs.google.com/forms/", {
      method: "HEAD",
      redirect: "manual",
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    return { name, status: "ok", detail: "docs.google.com reachable" };
  } catch (err) {
    return {
      name,
      status: "fail",
      detail: `Cannot reach docs.google.com: ${(err as Error).message}`,
    };
  }
}

const ICON: Record<CheckStatus, string> = { ok: "✔", warn: "!", fail: "✖", info: "·" };

export function formatDoctorReport(checks: Check[]): string {
  const width = Math.max(...checks.map((c) => c.name.length));
  const lines = checks.map((c) => `  ${ICON[c.status]} ${c.name.padEnd(width)}  ${c.detail}`);
  const fails = checks.filter((c) => c.status === "fail").length;
  const warns = checks.filter((c) => c.status === "warn").length;
  const summary =
    fails > 0
      ? `${fails} problem(s) need fixing.`
      : warns > 0
        ? `Ready, with ${warns} warning(s).`
        : "All good.";
  return `gforms-mcp v${VERSION} doctor\n\n${lines.join("\n")}\n\n${summary}\n`;
}
