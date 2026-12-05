import { afterEach, describe, expect, it, vi } from "vitest";
import { extractClosedMessage } from "../src/form/fetchForm.js";
import { FormUnavailableError, loadForm } from "../src/form/loadForm.js";
import { fixture } from "./helpers.js";

const VIEW =
  "https://docs.google.com/forms/d/e/1FAIpQLSfHANDMADEbasic000000000000000000000000000000000/viewform";

function mockFetch(finalUrl: string, body: string, status = 200) {
  const res = new Response(body, { status });
  Object.defineProperty(res, "url", { value: finalUrl });
  const fn = vi.fn(async () => res);
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("loadForm", () => {
  it("parses a fetched form and keeps the fbzx token", async () => {
    const fetchFn = mockFetch(VIEW, fixture("handmade-basic.html"));
    const loaded = await loadForm("https://forms.gle/abc123");
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(loaded.source).toBe("fetch");
    expect(loaded.fbzx).toBe("-1111111111111111111");
    expect(loaded.form.requiresSignIn).toBe(false);
    expect(loaded.form.questions.length).toBeGreaterThan(0);
  });

  it("reports closed forms with the owner's message", async () => {
    mockFetch(
      VIEW.replace("viewform", "closedform"),
      '<div class="UatU5d">The form Test is no longer accepting responses.<br>Try contacting the owner.</div>',
    );
    const err = await loadForm(VIEW).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FormUnavailableError);
    expect((err as FormUnavailableError).reason).toBe("closed");
    expect((err as Error).message).toBe(
      "The form Test is no longer accepting responses. Try contacting the owner.",
    );
  });

  it("asks for login when sign-in is required and no browser is available", async () => {
    mockFetch("https://accounts.google.com/v3/signin/identifier?continue=x", "");
    await expect(loadForm(VIEW)).rejects.toMatchObject({ reason: "signin" });
  });

  it("falls back to the browser loader for sign-in-required forms", async () => {
    mockFetch("https://accounts.google.com/ServiceLogin?continue=x", "");
    const browserLoader = vi.fn(async () => ({
      html: fixture("handmade-basic.html"),
      finalUrl: VIEW,
    }));
    const loaded = await loadForm(VIEW, { browserLoader });
    expect(browserLoader).toHaveBeenCalledWith(VIEW);
    expect(loaded.source).toBe("browser");
    expect(loaded.form.requiresSignIn).toBe(true);
  });

  it("maps HTTP errors and unparseable pages", async () => {
    mockFetch(VIEW, "nope", 404);
    await expect(loadForm(VIEW)).rejects.toMatchObject({ reason: "http" });
    mockFetch(VIEW, "<html>changed format</html>");
    await expect(loadForm(VIEW)).rejects.toMatchObject({ reason: "parse" });
  });
});

describe("extractClosedMessage", () => {
  it("returns undefined when there is no message", () => {
    expect(extractClosedMessage("<div>hello</div>")).toBeUndefined();
  });

  it("decodes entities", () => {
    expect(extractClosedMessage("<div>Tom&#39;s form is no longer accepting responses</div>")).toBe(
      "Tom's form is no longer accepting responses",
    );
  });
});
