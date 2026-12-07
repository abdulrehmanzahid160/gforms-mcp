import { readFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { AnswerInput } from "../answers/schema.js";
import { renderSummary } from "../answers/summary.js";
import { validateAnswers } from "../answers/validate.js";
import { fillForm, submitPreparedPage } from "../browser/fill.js";
import type { ServerContext } from "../context.js";
import { DRAFT_REASON_TEXT, type Draft, disposeDraft } from "../drafts.js";
import { loadForm } from "../form/loadForm.js";
import { log } from "../log.js";
import { duplicateWarning } from "../submitLog.js";
import {
  chooseMode,
  type ModeChoice,
  prepareFast,
  type SubmitOutcome,
  submitFast,
} from "./fastMode.js";
import { errorFrom, errorResult, jsonResult } from "./result.js";

export function registerSubmissionTools(server: McpServer, ctx: ServerContext): void {
  server.registerTool(
    "prepare_submission",
    {
      title: "Prepare a form submission (preview only)",
      description:
        "Validate answers for a Google Form and build a draft submission WITHOUT sending it. " +
        "Returns a draftId, a question → answer preview (and screenshots in browser mode), and warnings. " +
        "Validation errors come back immediately, without opening a browser. " +
        "After calling this, show the preview to the user and ask whether to submit. Drafts expire after 10 minutes. " +
        "If status is needs_human, the user must finish in the opened browser window (file upload / CAPTCHA).",
      inputSchema: {
        url: z.string().describe("Google Form link (viewform URL or forms.gle short link)."),
        answers: z
          .array(AnswerInput)
          .describe(
            "One entry per question you are answering, using questionId from inspect_form.",
          ),
        email: z
          .string()
          .optional()
          .describe(
            "Respondent email, required when inspect_form reports emailCollection 'respondent_input'.",
          ),
        mode: z
          .enum(["auto", "browser"])
          .default("auto")
          .describe(
            "'auto' (default) picks fast mode when possible. 'browser' forces filling the live form with screenshots.",
          ),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url, answers, email, mode }) => {
      try {
        return await prepare(ctx, url, answers, email, mode);
      } catch (err) {
        return errorFrom(err);
      }
    },
  );

  server.registerTool(
    "confirm_submission",
    {
      title: "Submit a prepared draft",
      description:
        "Submit a draft created by prepare_submission. This is the ONLY action that sends a response to Google. " +
        "ONLY call this after the user has seen the preview in this conversation AND explicitly told you to submit it. " +
        "Never call it on your own initiative or to 'finish the task'. Each draft can be submitted once; failures are not retried.",
      inputSchema: { draftId: z.string().describe("draftId returned by prepare_submission.") },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ draftId }) => {
      try {
        return await confirm(ctx, draftId);
      } catch (err) {
        return errorFrom(err);
      }
    },
  );

  server.registerTool(
    "cancel_submission",
    {
      title: "Discard a prepared draft",
      description:
        "Discard a draft from prepare_submission: closes its browser page and deletes its screenshots. Nothing is sent.",
      inputSchema: { draftId: z.string().describe("draftId returned by prepare_submission.") },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ draftId }) => {
      const res = await ctx.drafts.cancel(draftId);
      if (!res.ok) return errorResult(DRAFT_REASON_TEXT[res.reason]);
      return jsonResult({ status: "cancelled", draftId, note: "Nothing was submitted." });
    },
  );
}

// ---------------------------------------------------------------------------

async function prepare(
  ctx: ServerContext,
  url: string,
  input: AnswerInput[],
  email: string | undefined,
  requestedMode: "auto" | "browser",
): Promise<CallToolResult> {
  const loaded = await loadForm(url, { browserLoader: ctx.browserLoader });
  const { form } = loaded;
  const validation = validateAnswers(form, input, { email });
  if (!validation.ok) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              status: "invalid",
              message: "Nothing was filled. Fix these answers and call prepare_submission again.",
              errors: validation.errors,
              warnings: validation.warnings,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  const warnings = [...validation.warnings];
  const dup = duplicateWarning(await ctx.submitLog.recent(form.formId));
  if (dup) warnings.unshift(dup);

  const choice: ModeChoice = chooseMode(form, validation, loaded, requestedMode);
  if (choice.reason) log.debug(`mode ${choice.mode}: ${choice.reason}`);
  const summary = renderSummary(form, validation);

  if (choice.mode === "fast") {
    const draft = ctx.drafts.create(prepareFast(form, validation, loaded));
    return draftResult(draft, "ready", summary, warnings, [], choice.reason);
  }

  if (!ctx.browser) return errorResult("Browser mode is not available in this environment.");
  const visible = validation.needsHuman.length > 0 || process.env.GFORMS_MCP_HEADLESS !== "1";
  const page = await ctx.browser.newPage({ visible });
  const placeholder = ctx.drafts.create({
    mode: "browser",
    formId: form.formId,
    formTitle: form.title,
    page,
    visible,
    needsHuman: false,
    confirmationMessage: form.confirmationMessage,
    screenshotPaths: [],
  });
  try {
    const filled = await fillForm(page, {
      form,
      validation,
      viewUrl: loaded.viewUrl,
      screenshotDir: ctx.paths.draftsDir,
      draftId: placeholder.id,
    });
    placeholder.screenshotPaths = filled.screenshots.map((s) => s.path);
    if (filled.status === "needs_human" && !visible) {
      // e.g. a CAPTCHA found while running headless: there's no window to hand over.
      await ctx.drafts.cancel(placeholder.id);
      return errorResult(
        `${filled.humanInstructions ?? "This form needs a person to finish it."} No window is visible because GFORMS_MCP_HEADLESS=1 is set; unset it and prepare again.`,
      );
    }
    if (placeholder.mode === "browser") placeholder.needsHuman = filled.status === "needs_human";
    warnings.push(...filled.warnings);
    const images = await Promise.all(
      filled.screenshots.map(async (s) => ({
        type: "image" as const,
        data: (await readFile(s.path)).toString("base64"),
        mimeType: "image/jpeg",
      })),
    );
    const previewSummary =
      filled.status === "needs_human"
        ? renderSummary(form, validation, { filledPages: filled.pagesFilled })
        : summary;
    return draftResult(
      placeholder,
      filled.status,
      previewSummary,
      warnings,
      images,
      choice.reason,
      filled.humanInstructions,
    );
  } catch (err) {
    await ctx.drafts.cancel(placeholder.id);
    throw err;
  }
}

function draftResult(
  draft: Draft,
  status: "ready" | "needs_human",
  summary: string,
  warnings: string[],
  images: { type: "image"; data: string; mimeType: string }[],
  modeReason?: string,
  humanInstructions?: string,
): CallToolResult {
  const meta = {
    status,
    draftId: draft.id,
    mode: draft.mode,
    modeReason,
    form: draft.formTitle,
    expiresAt: new Date(draft.expiresAt).toISOString(),
    warnings,
    ...(humanInstructions ? { humanInstructions } : {}),
    next:
      status === "ready"
        ? "NOT submitted yet. Show the preview to the user. Call confirm_submission only if they explicitly say to submit; otherwise cancel_submission."
        : "NOT submitted. The user must finish in the open browser window and click Submit themselves. Call cancel_submission if they decide not to.",
  };
  return {
    content: [
      { type: "text", text: JSON.stringify(meta, null, 2) },
      { type: "text", text: `Preview of "${draft.formTitle}":\n\n${summary}` },
      ...images,
    ],
  };
}

async function confirm(ctx: ServerContext, draftId: string): Promise<CallToolResult> {
  const taken = ctx.drafts.take(draftId);
  if (!taken.ok) return errorResult(DRAFT_REASON_TEXT[taken.reason]);
  const draft = taken.draft;

  if (draft.mode === "browser" && draft.needsHuman) {
    ctx.drafts.restore(draft);
    return errorResult(
      "This draft needs the user to finish it in the browser window (file upload or CAPTCHA) and click Submit there. gforms-mcp won't submit it.",
    );
  }

  const dup = duplicateWarning(await ctx.submitLog.recent(draft.formId));
  let result: SubmitOutcome & { captcha?: boolean };
  try {
    if (draft.mode === "fast") {
      result = await submitFast(draft);
    } else if (draft.page.isClosed()) {
      result = {
        ok: false,
        reason: "The browser window for this draft was closed. Nothing was sent.",
      };
    } else {
      result = await submitPreparedPage(draft.page, draft.confirmationMessage);
    }
  } catch (err) {
    // Anything thrown after the request may have left: never claim it wasn't sent.
    result = {
      ok: false,
      reason: `${(err as Error).message}. The response may or may not have been recorded. Check the form before trying again.`,
    };
  }
  // A CAPTCHA after Submit: leave a visible window open so the user can finish it.
  const handOver =
    !result.ok && result.captcha === true && draft.mode === "browser" && draft.visible;
  await disposeDraft(draft, handOver ? "hand-over" : "done");

  if (!result.ok) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              status: "failed",
              reason: result.reason,
              note: "Not retried automatically. Tell the user the reason before preparing a new draft.",
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  // Google accepted it. Logging is best-effort and must never turn success into an error.
  try {
    await ctx.submitLog.record(draft.formId);
  } catch (err) {
    log.warn(`could not update the submit log: ${(err as Error).message}`);
  }
  return jsonResult({
    status: "submitted",
    form: draft.formTitle,
    confirmation: result.message,
    ...(dup ? { warning: dup } : {}),
  });
}
