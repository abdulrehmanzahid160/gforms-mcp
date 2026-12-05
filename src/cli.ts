import { formatDoctorReport, runDoctor } from "./doctor.js";
import { log } from "./log.js";
import { getPaths } from "./paths.js";
import { initProfile } from "./profile.js";
import { runStdioServer } from "./server.js";
import { VERSION } from "./version.js";

const HELP = `gforms-mcp v${VERSION}: fill Google Forms from your AI assistant, with approval.

Usage:
  gforms-mcp                 Run the MCP server on stdio (what MCP clients launch)
  gforms-mcp login           Open a browser window to sign in to Google once
  gforms-mcp init-profile    Create your profile.json from the example and print its path
  gforms-mcp doctor          Check Chrome, login state and profile
  gforms-mcp --version       Print the version
  gforms-mcp --help          Show this help

Environment:
  GFORMS_MCP_HOME            Override the config directory
  GFORMS_MCP_CHROME_PATH     Use a specific Chrome/Chromium executable
  GFORMS_MCP_DEBUG=1         Verbose logs (stderr)
`;

type Command = () => Promise<void>;

const commands: Record<string, Command> = {
  serve: runStdioServer,

  "init-profile": async () => {
    const { profile } = getPaths();
    const { created } = await initProfile(profile);
    process.stderr.write(
      created
        ? "Created your profile from the example. Open it and replace the example values with your details:\n"
        : "A profile already exists (left unchanged):\n",
    );
    // The path goes to stdout so it can be piped, e.g. `code $(npx gforms-mcp init-profile)`.
    process.stdout.write(`${profile}\n`);
  },

  doctor: async () => {
    const checks = await runDoctor(getPaths());
    process.stdout.write(formatDoctorReport(checks));
    if (checks.some((c) => c.status === "fail")) process.exitCode = 1;
  },

  login: async () => {
    const { runLogin } = await import("./browser/login.js");
    await runLogin(getPaths());
  },
};

async function main(argv: string[]): Promise<void> {
  const [cmd = "serve"] = argv;
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    process.stdout.write(HELP);
    return;
  }
  if (cmd === "--version" || cmd === "-v") {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const run = commands[cmd];
  if (!run) {
    process.stderr.write(`Unknown command: ${cmd}\n\n${HELP}`);
    process.exitCode = 2;
    return;
  }
  await run();
}

main(process.argv.slice(2)).catch((err: unknown) => {
  log.error(err instanceof Error ? (err.stack ?? err.message) : err);
  process.exitCode = 1;
});
