import type { BrowserManager } from "./browser/manager.js";
import type { DraftStore } from "./drafts.js";
import type { BrowserPageLoader } from "./form/loadForm.js";
import type { Paths } from "./paths.js";
import type { SubmitLog } from "./submitLog.js";

/** Shared state handed to every tool. */
export interface ServerContext {
  paths: Paths;
  drafts: DraftStore;
  submitLog: SubmitLog;
  /** Lazily-launched browser. Absent in tests that never touch a browser. */
  browser?: BrowserManager;
  /** Loader for sign-in-required forms; usually `browser.loader`. */
  browserLoader?: BrowserPageLoader;
}
