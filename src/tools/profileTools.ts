import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { ServerContext } from "../context.js";
import { MAX_KEY_LENGTH, MAX_VALUE_LENGTH, readProfile, saveProfileField } from "../profile.js";
import { errorFrom, jsonResult } from "./result.js";

export function registerProfileTools(server: McpServer, ctx: ServerContext): void {
  const { profile: profilePath } = ctx.paths;

  server.registerTool(
    "get_profile",
    {
      title: "Get saved profile",
      description:
        "Return the user's saved profile: a flat JSON object of field → value (e.g. full_name, email, registration_number) plus an optional free-form `notes` string. " +
        "Use it to answer form questions. Matching questions to fields is your job: if a required question has no clear match, ask the user instead of guessing.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return jsonResult({ path: profilePath, profile: await readProfile(profilePath) });
      } catch (err) {
        return errorFrom(err);
      }
    },
  );

  server.registerResource(
    "profile",
    "profile://current",
    {
      title: "Saved profile",
      description: "The user's saved form-filling profile (flat key/value JSON).",
      mimeType: "application/json",
    },
    async (uri) => {
      let text: string;
      try {
        text = JSON.stringify(await readProfile(profilePath), null, 2);
      } catch (err) {
        text = JSON.stringify({ error: (err as Error).message });
      }
      return { contents: [{ uri: uri.href, mimeType: "application/json", text }] };
    },
  );

  server.registerTool(
    "save_profile_field",
    {
      title: "Save a profile field",
      description:
        "Add or update one field in the user's saved profile. " +
        "ONLY call this when the user explicitly asks you to save or remember something (e.g. 'save my roll number as 123'). " +
        "Never save answers on your own initiative, and never save passwords or other secrets.",
      inputSchema: {
        key: z
          .string()
          .min(1)
          .max(MAX_KEY_LENGTH)
          .describe("Field name, e.g. 'registration_number'. Prefer snake_case."),
        value: z.string().max(MAX_VALUE_LENGTH).describe("Value to store."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ key, value }) => {
      try {
        const res = await saveProfileField(profilePath, key, value);
        return jsonResult({
          saved: key.trim(),
          action: res.created ? "created" : "updated",
          previous: res.previous,
          path: profilePath,
        });
      } catch (err) {
        return errorFrom(err);
      }
    },
  );
}
