import { describe, expect, it } from "vitest";
import {
  FormUrlError,
  formResponseUrl,
  isClosedFormUrl,
  isSignInUrl,
  normalizeFormUrl,
  publicIdFromUrl,
} from "../src/url.js";

const ID = "1FAIpQLSecqyKffAaYsN-rdbFUOjXest5Kok9RHMEy_kR16OSiIoxMfQ";

describe("normalizeFormUrl", () => {
  it.each([
    [
      `https://docs.google.com/forms/d/e/${ID}/viewform`,
      `https://docs.google.com/forms/d/e/${ID}/viewform`,
    ],
    [
      `https://docs.google.com/forms/d/e/${ID}/viewform?usp=sf_link&entry.1=x`,
      `https://docs.google.com/forms/d/e/${ID}/viewform`,
    ],
    [
      `http://docs.google.com/forms/u/0/d/e/${ID}/formResponse`,
      `https://docs.google.com/forms/d/e/${ID}/viewform`,
    ],
    [
      "https://docs.google.com/forms/d/1Abc_def-123/edit",
      "https://docs.google.com/forms/d/1Abc_def-123/viewform",
    ],
    ["https://forms.gle/P3dGQpToo9qVaG5f7?x=1", "https://forms.gle/P3dGQpToo9qVaG5f7"],
  ])("%s", (input, expected) => {
    expect(normalizeFormUrl(input).toString()).toBe(expected);
  });

  it.each([
    "not a url",
    "ftp://docs.google.com/forms/d/e/x/viewform",
    "https://evil.example.com/forms/d/e/x/viewform",
    "https://docs.google.com/document/d/abc/edit",
    "https://forms.gle/",
  ])("rejects %s", (input) => {
    expect(() => normalizeFormUrl(input)).toThrow(FormUrlError);
  });
});

describe("url helpers", () => {
  it("extracts the public id", () => {
    expect(publicIdFromUrl(`https://docs.google.com/forms/d/e/${ID}/closedform`)).toBe(ID);
    expect(publicIdFromUrl("https://docs.google.com/forms/d/abc/viewform")).toBeUndefined();
  });

  it("builds formResponse URLs", () => {
    expect(formResponseUrl(ID)).toBe(`https://docs.google.com/forms/d/e/${ID}/formResponse`);
  });

  it("detects sign-in and closed pages", () => {
    expect(isSignInUrl("https://accounts.google.com/v3/signin/identifier?continue=x")).toBe(true);
    expect(isSignInUrl(`https://docs.google.com/forms/d/e/${ID}/viewform`)).toBe(false);
    expect(isClosedFormUrl(`https://docs.google.com/forms/d/e/${ID}/closedform`)).toBe(true);
  });
});
