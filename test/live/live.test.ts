/**
 * Live format check: fetches the public test form and parses it.
 * Run by .github/workflows/live-check.yml daily; skipped unless
 * GFORMS_LIVE_FORM_URL is set. Fails loudly when Google changes the format.
 *
 *   GFORMS_LIVE_FORM_URL=https://forms.gle/... npm run test:live
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadForm } from "../../src/form/loadForm.js";
import { parseFormHtml } from "../../src/form/parse.js";
import type { NormalizedForm } from "../../src/form/types.js";

const url = process.env.GFORMS_LIVE_FORM_URL;
const fixturePath = fileURLToPath(new URL("../fixtures/all-types.html", import.meta.url));

/** The parts of the schema that should only change when the form itself is edited. */
function shape(form: NormalizedForm) {
  return {
    pageCount: form.pageCount,
    emailCollection: form.emailCollection,
    questions: form.questions.map((q) => ({
      questionId: q.questionId,
      type: q.type,
      required: q.required,
      page: q.page,
      options: q.options,
      allowsOther: q.allowsOther,
      grid: q.grid,
    })),
  };
}

describe.skipIf(!url)("live test form", () => {
  it("still parses with no unknown types or warnings", { timeout: 60_000 }, async () => {
    const { form, fbzx } = await loadForm(url as string);
    expect(form.questions.length).toBeGreaterThan(0);
    expect(form.questions.filter((q) => q.type === "unknown")).toEqual([]);
    expect(form.warnings).toEqual([]);
    expect(fbzx, "fbzx token (needed for fast mode) missing").toBeTruthy();

    if (existsSync(fixturePath)) {
      const saved = parseFormHtml(readFileSync(fixturePath, "utf8"));
      if (saved.formId === form.formId) {
        expect(shape(form), "live form no longer matches test/fixtures/all-types.html").toEqual(
          shape(saved),
        );
      }
    }
  });
});
