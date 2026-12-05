import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateAnswers } from "../src/answers/validate.js";
import { DraftStore } from "../src/drafts.js";
import { parseFormHtml } from "../src/form/parse.js";
import { DUPLICATE_WINDOW_MS, duplicateWarning, SubmitLog } from "../src/submitLog.js";
import { chooseMode, interpretSubmitResponse } from "../src/tools/fastMode.js";
import { fixture } from "./helpers.js";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gforms-mcp-drafts-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fastDraft = (screenshotPaths: string[] = []) => ({
  mode: "fast" as const,
  formId: "f",
  formTitle: "F",
  body: "a=1",
  screenshotPaths,
});

describe("DraftStore", () => {
  it("is single use", () => {
    const store = new DraftStore();
    const d = store.create(fastDraft());
    expect(store.take(d.id)).toMatchObject({ ok: true });
    expect(store.take(d.id)).toEqual({ ok: false, reason: "used" });
    expect(store.take("nope")).toEqual({ ok: false, reason: "unknown" });
  });

  it("expires after the TTL and deletes screenshots", async () => {
    let now = 1_000;
    const store = new DraftStore(10_000, () => now);
    const shot = join(dir, "s.jpg");
    writeFileSync(shot, "x");
    const d = store.create(fastDraft([shot]));
    now += 10_001;
    await store.sweep();
    expect(existsSync(shot)).toBe(false);
    expect(store.take(d.id)).toEqual({ ok: false, reason: "expired" });
  });

  it("reports expiry on take even before the sweep runs", () => {
    let now = 0;
    const store = new DraftStore(5, () => now);
    const d = store.create(fastDraft());
    now = 10;
    expect(store.take(d.id)).toEqual({ ok: false, reason: "expired" });
  });

  it("cancels and cleans up", async () => {
    const store = new DraftStore();
    const shot = join(dir, "c.jpg");
    writeFileSync(shot, "x");
    const d = store.create(fastDraft([shot]));
    expect(await store.cancel(d.id)).toMatchObject({ ok: true });
    expect(existsSync(shot)).toBe(false);
    expect(store.take(d.id)).toEqual({ ok: false, reason: "cancelled" });
    expect(store.size).toBe(0);
  });
});

describe("SubmitLog", () => {
  it("stores only form id and time, and finds recent submissions", async () => {
    let now = Date.parse("2026-12-05T10:00:00Z");
    const logFile = join(dir, "submit-log.json");
    const log = new SubmitLog(logFile, () => now);
    expect(await log.recent("f")).toBeUndefined();
    await log.record("f");
    expect(await log.entries()).toEqual([{ formId: "f", at: "2026-12-05T10:00:00.000Z" }]);
    now += 2 * 3_600_000;
    expect(await log.recent("f")).toBeDefined();
    expect(await log.recent("other")).toBeUndefined();
    expect(duplicateWarning(await log.recent("f"), now)).toMatch(/2\.0 hours ago/);
    now += DUPLICATE_WINDOW_MS;
    expect(await log.recent("f")).toBeUndefined();
  });

  it("keeps every entry when records happen concurrently", async () => {
    const log = new SubmitLog(join(dir, "submit-log.json"));
    await Promise.all(Array.from({ length: 20 }, (_, i) => log.record(`f${i}`)));
    expect((await log.entries()).map((e) => e.formId).sort()).toHaveLength(20);
  });

  it("tolerates a corrupt file", async () => {
    const logFile = join(dir, "submit-log.json");
    writeFileSync(logFile, "{not json");
    expect(await new SubmitLog(logFile).entries()).toEqual([]);
  });
});

describe("fast mode", () => {
  const basic = parseFormHtml(fixture("handmade-basic.html"));
  const multi = parseFormHtml(fixture("handmade-multipage.html"));
  const loaded = (form = basic, fbzx: string | null = "1") => ({
    form,
    fbzx: fbzx ?? undefined,
    source: "fetch" as const,
    viewUrl: "x",
  });

  it("chooses browser mode only when needed", () => {
    const ok = validateAnswers(basic, [], { email: "a@b.co" });
    expect(chooseMode(basic, ok, loaded(), "auto")).toEqual({ mode: "fast" });
    expect(chooseMode(basic, ok, loaded(), "browser").mode).toBe("browser");
    expect(chooseMode(basic, ok, loaded(basic, null), "auto").mode).toBe("browser");
    expect(chooseMode({ ...basic, requiresSignIn: true }, ok, loaded(), "auto").reason).toMatch(
      /sign-in/,
    );
    expect(chooseMode({ ...basic, emailCollection: "verified" }, ok, loaded(), "auto").mode).toBe(
      "browser",
    );
    const upload = validateAnswers(multi, [
      { questionId: "200", value: "Yes" },
      { questionId: "204", value: "2026-01-01" },
    ]);
    expect(chooseMode(multi, upload, loaded(multi), "auto").reason).toMatch(/file upload/);
  });

  it("interprets Google's replies", () => {
    expect(interpretSubmitResponse(200, "u", '<a href="x?usp=form_confirm">', "Thanks")).toEqual({
      ok: true,
      message: "Thanks",
    });
    expect(
      interpretSubmitResponse(200, "u", "<div>Thanks &amp; bye</div>", "Thanks & bye").ok,
    ).toBe(true);
    expect(interpretSubmitResponse(400, "u", "")).toMatchObject({ ok: false, reason: /HTTP 400/ });
    expect(interpretSubmitResponse(200, "https://accounts.google.com/x", "").ok).toBe(false);
    expect(interpretSubmitResponse(200, "u", fixture("handmade-basic.html"))).toMatchObject({
      ok: false,
      reason: /returned the form/,
    });
    expect(interpretSubmitResponse(200, "u", "<html>???</html>")).toMatchObject({
      ok: false,
      reason: /didn't look like a confirmation/,
    });
  });
});
