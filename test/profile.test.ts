import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatDoctorReport, runDoctor } from "../src/doctor.js";
import { getPaths } from "../src/paths.js";
import {
  initProfile,
  looksLikeExample,
  ProfileError,
  parseProfile,
  readProfile,
  saveProfileField,
} from "../src/profile.js";

let dir: string;
let profilePath: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gforms-mcp-test-"));
  profilePath = join(dir, "profile.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("parseProfile", () => {
  it("accepts flat objects", () => {
    expect(parseProfile('{"a":"x","n":1,"b":true}')).toEqual({ a: "x", n: 1, b: true });
  });

  it.each([
    ["[]", /must be a JSON object/],
    ["null", /must be a JSON object/],
    ['{"a":{"b":1}}', /must be flat.*a/],
    ['{"a":[1]}', /must be flat/],
    ["{oops", /not valid JSON/],
  ])("rejects %s", (text, msg) => {
    expect(() => parseProfile(text)).toThrow(msg);
  });
});

describe("profile file", () => {
  it("explains how to create a missing profile", async () => {
    await expect(readProfile(profilePath)).rejects.toThrow(/init-profile/);
  });

  it("init-profile copies the example once and never overwrites", async () => {
    expect(await initProfile(profilePath)).toEqual({ created: true });
    const created = await readProfile(profilePath);
    expect(looksLikeExample(created)).toBe(true);
    expect(created).toHaveProperty("notes");

    writeFileSync(profilePath, '{"full_name":"Real"}');
    expect(await initProfile(profilePath)).toEqual({ created: false });
    expect(readFileSync(profilePath, "utf8")).toBe('{"full_name":"Real"}');
  });

  it("saves fields, creating the file if needed", async () => {
    expect(await saveProfileField(profilePath, "  section ", "B")).toEqual({
      created: true,
      previous: undefined,
    });
    expect(await saveProfileField(profilePath, "section", "C")).toEqual({
      created: false,
      previous: "B",
    });
    expect(await readProfile(profilePath)).toEqual({ section: "C" });
  });

  it("validates keys and values", async () => {
    await expect(saveProfileField(profilePath, "  ", "x")).rejects.toBeInstanceOf(ProfileError);
    await expect(saveProfileField(profilePath, "k".repeat(101), "x")).rejects.toThrow(/longer/);
    await expect(saveProfileField(profilePath, "k", "v".repeat(5001))).rejects.toThrow(/longer/);
  });
});

describe("paths", () => {
  it("honours GFORMS_MCP_HOME", () => {
    const p = getPaths({ GFORMS_MCP_HOME: dir });
    expect(p.configDir).toBe(dir);
    expect(p.profile).toBe(join(dir, "profile.json"));
    expect(p.browserProfile).toBe(join(dir, "browser-profile"));
  });
});

describe("doctor", () => {
  it("reports a fresh install without failing", async () => {
    const checks = await runDoctor(getPaths({ GFORMS_MCP_HOME: dir }), {
      offline: true,
      skipBrowserLaunch: true,
    });
    const byName = Object.fromEntries(checks.map((c) => [c.name, c]));
    expect(byName.Profile?.status).toBe("warn");
    expect(byName["Google login"]?.status).toBe("warn");
    expect(byName["Node.js"]?.status).toBe("ok");
    expect(formatDoctorReport(checks)).toContain("doctor");
  });

  it("warns when the profile still has example values, passes once edited", async () => {
    const paths = getPaths({ GFORMS_MCP_HOME: dir });
    await initProfile(paths.profile);
    let checks = await runDoctor(paths, { offline: true, skipBrowserLaunch: true });
    expect(checks.find((c) => c.name === "Profile")?.detail).toMatch(/example values/);

    writeFileSync(paths.profile, '{"full_name":"Real Person","notes":"hi"}');
    checks = await runDoctor(paths, { offline: true, skipBrowserLaunch: true });
    expect(checks.find((c) => c.name === "Profile")).toMatchObject({ status: "ok" });
  });
});
