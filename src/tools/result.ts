import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

export function jsonResult(value: unknown): CallToolResult {
  return textResult(JSON.stringify(value, null, 2));
}

export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

/** Turns any thrown value into a tool error, so the assistant sees a reason instead of a protocol error. */
export function errorFrom(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : String(err);
  return errorResult(message);
}
