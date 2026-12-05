import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPaths } from "../src/paths.js";
import { createServer } from "../src/server.js";

let dir: string;
let client: Client;

const textOf = (res: Awaited<ReturnType<Client["callTool"]>>) =>
  (res.content as { type: string; text: string }[])[0]?.text ?? "";

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "gforms-mcp-srv-"));
  const server = createServer({ paths: getPaths({ GFORMS_MCP_HOME: dir }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterEach(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("MCP server", () => {
  it("lists the tools and the profile resource", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(["inspect_form", "get_profile", "save_profile_field"]),
    );
    const save = tools.find((t) => t.name === "save_profile_field");
    expect(save?.description).toMatch(/ONLY call this when the user explicitly asks/);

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
    expect(JSON.parse(textOf(saved))).toMatchObject({ saved: "full_name", action: "created" });

    const got = await client.callTool({ name: "get_profile", arguments: {} });
    expect(JSON.parse(textOf(got)).profile).toEqual({ full_name: "Ada Lovelace" });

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
