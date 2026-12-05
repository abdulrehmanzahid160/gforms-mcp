/**
 * stderr-only logger.
 *
 * stdout belongs to the MCP stdio transport: a single stray byte there corrupts
 * the protocol stream. Everything human-readable goes to stderr. Biome's
 * `noConsole` rule (allowing only console.error) enforces this repo-wide.
 */

const debugEnabled = /^(1|true|yes)$/i.test(process.env.GFORMS_MCP_DEBUG ?? "");

function write(level: string, args: unknown[]): void {
  console.error(`[gforms-mcp] ${level}`, ...args);
}

export const log = {
  debug: (...args: unknown[]) => {
    if (debugEnabled) write("debug", args);
  },
  info: (...args: unknown[]) => write("info", args),
  warn: (...args: unknown[]) => write("warn", args),
  error: (...args: unknown[]) => write("error", args),
};
