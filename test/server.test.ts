import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ServerContext } from "../src/context.js";
import { DraftStore } from "../src/drafts.js";
import { getPaths } from "../src/paths.js";
import { createServer } from "../src/server.js";
import { SubmitLog } from "../src/submitLog.js";
import { fixture } from "./helpers.js";

const FORM_ID = "1FAIpQLSfHANDMADEbasic000000000000000000000000000000000";
const VIEW = `https://docs.google.com/forms/d/e/${FORM_ID}/viewform`;

let dir: string;
let client: Client;
let ctx: ServerContext;

type ToolResult = Awaited<ReturnType<Client["callTool"]>>;
const content = (res: ToolResult) => res.content as { type: string; text?: string }[];
const textOf = (res: ToolResult, i = 0) => content(res)[i]?.text ?? "";
const jsonOf = (res: ToolResult) => JSON.parse(textOf(res));

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "gforms-mcp-srv-"));
  const paths = getPaths({ GFORMS_MCP_HOME: dir });
  ctx = { paths, drafts: new DraftStore(), submitLog: new SubmitLog(paths.submitLog) };
  const server = createServer(ctx);
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await client.close();
  await ctx.drafts.disposeAll();
  rmSync(dir, { recursive: true, force: true });
});

/** Routes GET viewform → fixture, POST formResponse → confirmation page. */
function mockGoogle(
  confirmHtml = '<a href="viewform?usp=form_confirm">Submit another response</a>',
) {
  const posts: URLSearchParams[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      let res: Response;
      if (init?.method === "POST") {
        posts.push(new URLSearchParams(String(init.body)));
        res = new Response(confirmHtml, { status: 200 });
        Object.defineProperty(res, "url", { value: u });
      } else {
        res = new Response(fixture("handmade-basic.html"), { status: 200 });
        Object.defineProperty(res, "url", { value: VIEW });
      }
      return res;
    }),
  );
  return posts;
}

const GOOD_ANSWERS = [
  { questionId: "100", value: "Ada Lovelace" },
  { questionId: "103", value: { other: "Z" } },
  { questionId: "104", value: ["Music", { other: "Chess" }] },
  { questionId: "107", value: 4 },
];

describe("tools and resources", () => {
  it("lists every tool and the profile resource", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "cancel_submission",
      "confirm_submission",
      "get_profile",
      "inspect_form",
      "prepare_submission",
      "save_profile_field",
    ]);
    const describe = (n: string) => tools.find((t) => t.name === n)?.description ?? "";
    expect(describe("save_profile_field")).toMatch(/ONLY call this when the user explicitly asks/);
    expect(describe("confirm_submission")).toMatch(
      /ONLY call this after the user has seen the preview/,
    );

    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain("profile://current");
  });

  it("round-trips profile fields through the tools and resource", async () => {
    const missing = await client.callTool({ name: "get_profile", arguments: {} });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/init-profile/);

    const saved = await client.callTool({
      name: "save_profile_field",
      arguments: { key: "full_name", value: "Ada Lovelace" },
    });
    expect(jsonOf(saved)).toMatchObject({ saved: "full_name", action: "created" });

    const got = await client.callTool({ name: "get_profile", arguments: {} });
    expect(jsonOf(got).profile).toEqual({ full_name: "Ada Lovelace" });

    const res = await client.readResource({ uri: "profile://current" });
    const first = res.contents[0] as { text: string };
    expect(JSON.parse(first.text)).toEqual({ full_name: "Ada Lovelace" });
  });

  it("returns tool errors (not protocol errors) for bad form links", async () => {
    const res = await client.callTool({
      name: "inspect_form",
      arguments: { url: "https://example.com/not-a-form" },
    });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toMatch(/Not a Google Forms link/);
  });
});

describe("prepare → confirm (fast mode)", () => {
  it("rejects invalid answers without sending anything", async () => {
    const posts = mockGoogle();
    const res = await client.callTool({
      name: "prepare_submission",
      arguments: { url: VIEW, answers: [{ questionId: "103", value: "Nope" }] },
    });
    expect(res.isError).toBe(true);
    const body = jsonOf(res);
    expect(body.status).toBe("invalid");
    const messages = body.errors.map((e: { message: string }) => e.message).join("\n");
    expect(messages).toMatch(/"Nope" is not an option/);
    expect(messages).toMatch(/Required but not answered/);
    expect(messages).toMatch(/collects the respondent's email/);
    expect(posts).toHaveLength(0);
  });

  it("prepares a preview, submits once on confirm, and warns about repeats", async () => {
    const posts = mockGoogle();
    const prepared = await client.callTool({
      name: "prepare_submission",
      arguments: { url: VIEW, answers: GOOD_ANSWERS, email: "ada@example.com" },
    });
    expect(prepared.isError).toBeFalsy();
    const meta = jsonOf(prepared);
    expect(meta).toMatchObject({ status: "ready", mode: "fast" });
    expect(meta.next).toMatch(/NOT submitted/);
    expect(textOf(prepared, 1)).toContain("| Full name * | Ada Lovelace |");
    expect(textOf(prepared, 1)).toContain("Other: Chess");
    expect(posts).toHaveLength(0); // preview only

    const confirmed = await client.callTool({
      name: "confirm_submission",
      arguments: { draftId: meta.draftId },
    });
    expect(jsonOf(confirmed)).toMatchObject({ status: "submitted" });
    expect(posts).toHaveLength(1);
    expect(posts[0]?.getAll("entry.1004")).toEqual(["Music", "__other_option__"]);
    expect(posts[0]?.get("entry.1003.other_option_response")).toBe("Z");
    expect(posts[0]?.get("emailAddress")).toBe("ada@example.com");

    // Single use.
    const again = await client.callTool({
      name: "confirm_submission",
      arguments: { draftId: meta.draftId },
    });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/already used/);
    expect(posts).toHaveLength(1);

    // The next preview of the same form warns about the earlier submission.
    const second = await client.callTool({
      name: "prepare_submission",
      arguments: { url: VIEW, answers: GOOD_ANSWERS, email: "ada@example.com" },
    });
    expect(jsonOf(second).warnings[0]).toMatch(/already submitted this form/);
  });

  it("reports a rejected submission without retrying", async () => {
    const posts = mockGoogle(fixture("handmade-basic.html")); // Google re-renders the form
    const prepared = jsonOf(
      await client.callTool({
        name: "prepare_submission",
        arguments: { url: VIEW, answers: GOOD_ANSWERS, email: "ada@example.com" },
      }),
    );
    const res = await client.callTool({
      name: "confirm_submission",
      arguments: { draftId: prepared.draftId },
    });
    expect(res.isError).toBe(true);
    expect(jsonOf(res)).toMatchObject({ status: "failed" });
    expect(posts).toHaveLength(1);
    expect(await ctx.submitLog.entries()).toHaveLength(0);
  });

  it("cancels drafts", async () => {
    mockGoogle();
    const prepared = jsonOf(
      await client.callTool({
        name: "prepare_submission",
        arguments: { url: VIEW, answers: GOOD_ANSWERS, email: "ada@example.com" },
      }),
    );
    const cancelled = await client.callTool({
      name: "cancel_submission",
      arguments: { draftId: prepared.draftId },
    });
    expect(jsonOf(cancelled)).toMatchObject({ status: "cancelled" });
    const confirm = await client.callTool({
      name: "confirm_submission",
      arguments: { draftId: prepared.draftId },
    });
    expect(textOf(confirm)).toMatch(/cancelled/);
  });
});
