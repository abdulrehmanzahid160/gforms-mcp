// Stdio smoke test for the built server.
// - Speaks raw JSON-RPC over stdio, like an MCP client.
// - Fails if ANY stdout line is not a JSON-RPC message (stdout must stay clean).
//
// Usage: npm run build && node scripts/smoke.mjs [formUrl]

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const formUrl = process.argv[2];

const child = spawn(process.execPath, [cli], { stdio: ["pipe", "pipe", "pipe"] });
let buf = "";
const pending = new Map();
let nextId = 1;
let failed = false;

child.stderr.on("data", (d) => process.stderr.write(`  [server stderr] ${d}`));
child.stdout.on("data", (chunk) => {
  buf += chunk;
  for (let nl = buf.indexOf("\n"); nl !== -1; nl = buf.indexOf("\n")) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      failed = true;
      process.stderr.write(`FAIL: non-JSON on stdout: ${line.slice(0, 200)}\n`);
      continue;
    }
    if (msg.jsonrpc !== "2.0") {
      failed = true;
      process.stderr.write(`FAIL: non-JSON-RPC on stdout: ${line.slice(0, 200)}\n`);
    }
    pending.get(msg.id)?.(msg);
  }
});

function request(method, params) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`${method} timed out`)), 60_000);
  });
}

try {
  const init = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke", version: "0" },
  });
  process.stderr.write(
    `initialize → ${init.result.serverInfo.name} ${init.result.serverInfo.version}\n`,
  );
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

  const tools = await request("tools/list", {});
  process.stderr.write(`tools → ${tools.result.tools.map((t) => t.name).join(", ")}\n`);

  if (formUrl) {
    const res = await request("tools/call", { name: "inspect_form", arguments: { url: formUrl } });
    const text = res.result.content[0].text;
    if (res.result.isError) {
      process.stderr.write(`inspect_form error → ${text}\n`);
    } else {
      const form = JSON.parse(text);
      process.stderr.write(
        `inspect_form → "${form.title}": ${form.questions.length} questions, ${form.pageCount} pages, warnings: ${form.warnings.length}\n`,
      );
    }
  }
} catch (err) {
  failed = true;
  process.stderr.write(`FAIL: ${err.message}\n`);
} finally {
  child.stdin.end();
  setTimeout(() => {
    child.kill();
    process.stderr.write(failed ? "SMOKE FAILED\n" : "SMOKE OK\n");
    process.exit(failed ? 1 : 0);
  }, 300);
}
