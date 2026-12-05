import { log } from "./log.js";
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
`;

type Command = () => Promise<void> | void;

const commands: Record<string, Command> = {
  serve: runStdioServer,
};

async function main(argv: string[]): Promise<void> {
  const [cmd = "serve"] = argv;
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    process.stderr.write(HELP);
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
