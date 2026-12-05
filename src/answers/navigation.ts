import { OTHER_BRANCH_KEY } from "../form/parse.js";
import type { Navigation, NormalizedForm } from "../form/types.js";
import type { ResolvedAnswer } from "./resolved.js";

export type PathResult =
  | { ok: true; pages: number[] }
  | { ok: false; reason: "unknown-navigation" | "loop"; pages: number[]; detail: string };

/**
 * Walks the form like a respondent would: starts at page 0 and follows each
 * page's navigation, letting a chosen option with "go to section" override it
 * (the last branching question on a page wins, as in Google Forms).
 *
 * The result is the `pageHistory` Google expects, and tells us which
 * questions are actually shown (and therefore which required ones matter).
 */
export function computePath(form: NormalizedForm, answers: ResolvedAnswer[]): PathResult {
  const byId = new Map(answers.map((a) => [a.question.questionId, a]));
  const lastPage = form.pageCount - 1;
  const pages: number[] = [];
  let page = 0;

  for (;;) {
    if (pages.includes(page)) {
      return { ok: false, reason: "loop", pages, detail: `Page ${page} is visited twice.` };
    }
    pages.push(page);

    let nav: Navigation = form.pages[page]?.next ?? { type: "next" };
    for (const q of form.questions) {
      if (q.page !== page || !q.branching) continue;
      const a = byId.get(q.questionId);
      const key =
        a?.value.kind === "choice"
          ? a.value.choice
          : a?.value.kind === "other"
            ? OTHER_BRANCH_KEY
            : undefined;
      const target = key !== undefined ? q.branching[key] : undefined;
      if (target) nav = target;
    }

    switch (nav.type) {
      case "submit":
        return { ok: true, pages };
      case "next":
        if (page >= lastPage) return { ok: true, pages };
        page += 1;
        break;
      case "page":
        page = nav.page;
        break;
      case "unknown":
        return {
          ok: false,
          reason: "unknown-navigation",
          pages,
          detail: `Unrecognized navigation value ${JSON.stringify(nav.raw)} after page ${page}.`,
        };
    }
  }
}
