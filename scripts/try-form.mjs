// End-to-end try-out against a form YOU OWN, through the built server over stdio
// (the same path an MCP client uses).
//
//   npm run build
//   node scripts/try-form.mjs <formUrl> [--mode browser] [--answers answers.json] [--out dir] [--submit]
//
// Without --answers it generates a valid sample answer for every question it can.
// Without --submit it only prepares (preview + screenshots) and then cancels.
// --submit sends ONE real response. Only use it on your own test forms.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const url = args.find((a) => !a.startsWith("--") && !isFlagValue(a));
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i === -1 ? undefined : (args[i + 1] ?? true);
};
function isFlagValue(a) {
  const i = args.indexOf(a);
  return i > 0 && ["--mode", "--answers", "--out"].includes(args[i - 1]);
}
if (!url) {
  process.stderr.write(
    "usage: node scripts/try-form.mjs <formUrl> [--mode browser] [--answers file.json] [--out dir] [--submit]\n",
  );
  process.exit(2);
}
const mode = flag("mode") === "browser" ? "browser" : "auto";
const outDir = typeof flag("out") === "string" ? flag("out") : "try-form-output";
const submit = args.includes("--submit");
const say = (s) => process.stderr.write(`${s}\n`);

// --- tiny MCP stdio client ---------------------------------------------------
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const child = spawn(process.execPath, [cli], { stdio: ["pipe", "pipe", "inherit"] });
let buf = "";
let nextId = 0;
const pending = new Map();
child.stdout.on("data", (chunk) => {
  buf += chunk;
  for (let nl = buf.indexOf("\n"); nl !== -1; nl = buf.indexOf("\n")) {
    const line = buf.slice(0, nl).trim();
    buf = buf.slice(nl + 1);
    if (line) {
      const msg = JSON.parse(line);
      pending.get(msg.id)?.(msg);
    }
  }
});
const call = (method, params) =>
  new Promise((resolve) => {
    const id = ++nextId;
    pending.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
const tool = async (name, args) => (await call("tools/call", { name, arguments: args })).result;

// --- sample answers ----------------------------------------------------------
function sampleAnswers(form) {
  const out = [];
  for (const q of form.questions) {
    const first = q.options?.[0];
    let value;
    switch (q.type) {
      case "short_text":
        value = /\be-?mail\b/i.test(q.title)
          ? "test@example.com"
          : /phone|mobile|cell/i.test(q.title)
            ? "0123456789"
            : "Test answer";
        break;
      case "paragraph":
        value = "Test paragraph from gforms-mcp.\nSecond line.";
        break;
      case "multiple_choice":
      case "dropdown":
      case "linear_scale":
      case "rating":
        value = first;
        break;
      case "checkboxes":
        value = q.options.slice(0, 2);
        if (q.allowsOther) value.push({ other: "Other text" });
        break;
      case "multiple_choice_grid":
      case "checkbox_grid":
        value = Object.fromEntries(
          q.grid.rows.map((r) => [
            r.label,
            q.grid.multiPerRow ? [q.grid.columns[0]] : q.grid.columns[0],
          ]),
        );
        break;
      case "date":
        value = `${q.date.includeYear ? "2026-" : ""}12-24${q.date.includeTime ? " 14:30" : ""}`;
        break;
      case "time":
        value = q.time.duration ? "01:15:00" : "14:30";
        break;
      default:
        continue; // file upload / unknown: left for a person
    }
    if (value !== undefined) out.push({ questionId: q.questionId, value });
  }
  return out;
}

// --- run ---------------------------------------------------------------------
try {
  await call("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "try-form", version: "0" },
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);

  const inspected = await tool("inspect_form", { url });
  if (inspected.isError) throw new Error(inspected.content[0].text);
  const form = JSON.parse(inspected.content[0].text);
  say(
    `Form: "${form.title}": ${form.questions.length} questions, ${form.pageCount} page(s), email: ${form.emailCollection}, sign-in: ${form.requiresSignIn}`,
  );
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "schema.json"), JSON.stringify(form, null, 2));

  const answers =
    typeof flag("answers") === "string"
      ? JSON.parse(readFileSync(flag("answers"), "utf8"))
      : sampleAnswers(form);
  writeFileSync(join(outDir, "answers.json"), JSON.stringify(answers, null, 2));
  const email = form.emailCollection === "respondent_input" ? "test@example.com" : undefined;

  const t0 = Date.now();
  const prepared = await tool("prepare_submission", {
    url,
    answers,
    mode,
    ...(email ? { email } : {}),
  });
  say(`prepare_submission: ${Date.now() - t0} ms`);
  let draftId;
  prepared.content.forEach((c, i) => {
    if (c.type === "text") {
      say(c.text);
      try {
        draftId ??= JSON.parse(c.text).draftId;
      } catch {}
    } else if (c.type === "image") {
      const file = join(outDir, `screenshot-${i}.jpg`);
      writeFileSync(file, Buffer.from(c.data, "base64"));
      say(`screenshot → ${file}`);
    }
  });
  if (prepared.isError || !draftId) throw new Error("prepare failed (see above)");

  if (submit) {
    say("--submit given: sending ONE real response…");
    const res = await tool("confirm_submission", { draftId });
    say(res.content[0].text);
  } else {
    const res = await tool("cancel_submission", { draftId });
    say(`Not submitted (no --submit). ${JSON.parse(res.content[0].text).status}.`);
  }
} catch (err) {
  say(`FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  child.stdin.end();
  setTimeout(() => process.exit(), 1500);
}
