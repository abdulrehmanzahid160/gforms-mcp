import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ServerContext } from "./context.js";
import { log } from "./log.js";
import { getPaths } from "./paths.js";
import { registerInspectForm } from "./tools/inspectForm.js";
import { registerProfileTools } from "./tools/profileTools.js";
import { VERSION } from "./version.js";

const INSTRUCTIONS = `gforms-mcp fills Google Forms on the user's behalf, with their approval.
Workflow: inspect_form → get_profile → match questions to profile fields yourself (ask the user about anything you can't match) → prepare_submission → show the user the preview → confirm_submission ONLY after the user explicitly says to submit.
Never call confirm_submission on your own initiative. One confirmation = one submission.`;

export function createServer(ctx: ServerContext): McpServer {
  const server = new McpServer(
    { name: "gforms-mcp", version: VERSION },
    { instructions: INSTRUCTIONS },
  );
  registerInspectForm(server, ctx);
  registerProfileTools(server, ctx);
  return server;
}

export async function runStdioServer(): Promise<void> {
  const server = createServer({ paths: getPaths() });
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log.info(`v${VERSION} ready on stdio`);

  const shutdown = async () => {
    await server.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  process.stdin.on("close", shutdown);
}
