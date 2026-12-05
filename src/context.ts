import type { BrowserPageLoader } from "./form/loadForm.js";
import type { Paths } from "./paths.js";

/** Shared state handed to every tool. Grows as milestones add drafts and the browser. */
export interface ServerContext {
  paths: Paths;
  browserLoader?: BrowserPageLoader;
}
