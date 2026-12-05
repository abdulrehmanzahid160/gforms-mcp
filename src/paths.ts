import { tmpdir } from "node:os";
import { join } from "node:path";
import envPaths from "env-paths";

export interface Paths {
  /** Per-user config dir (e.g. %APPDATA%\gforms-mcp, ~/.config/gforms-mcp, ~/Library/Preferences/gforms-mcp). */
  configDir: string;
  profile: string;
  /** Dedicated Chrome user-data-dir. Never the user's everyday Chrome profile. */
  browserProfile: string;
  /** formId + timestamp of submissions made by this tool (no answers). */
  submitLog: string;
  /** Draft screenshots; deleted on confirm/cancel/expiry. */
  draftsDir: string;
}

/**
 * Resolves all data locations. `GFORMS_MCP_HOME` overrides the config dir
 * (useful for tests and for keeping several setups apart).
 */
export function getPaths(env: NodeJS.ProcessEnv = process.env): Paths {
  const configDir = env.GFORMS_MCP_HOME || envPaths("gforms-mcp", { suffix: "" }).config;
  return {
    configDir,
    profile: join(configDir, "profile.json"),
    browserProfile: join(configDir, "browser-profile"),
    submitLog: join(configDir, "submit-log.json"),
    draftsDir: join(tmpdir(), "gforms-mcp-drafts"),
  };
}
