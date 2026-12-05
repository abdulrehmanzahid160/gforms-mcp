import type { BrowserPageLoader } from "./form/loadForm.js";

/** Shared state handed to every tool. Grows as milestones add drafts and the browser. */
export interface ServerContext {
  browserLoader?: BrowserPageLoader;
}
