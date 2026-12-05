# gforms-mcp

**Let your AI assistant fill Google Forms for you, and submit only after you've seen and approved the answers.**

[![CI](https://github.com/abdulrehmanzahid160/gforms-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/abdulrehmanzahid160/gforms-mcp/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/gforms-mcp)](https://www.npmjs.com/package/gforms-mcp)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

gforms-mcp is an open-source [Model Context Protocol](https://modelcontextprotocol.io) server for Claude Desktop, Claude Code, Cursor and any other MCP client. Paste a form link into the chat. The assistant reads the form, answers it from your saved profile, asks you about anything it doesn't know, and shows you a preview. **Nothing is submitted until you say so.**

<!-- Demo GIF: record inspect → preview → "yes, submit" in Claude Desktop and save as docs/demo.gif -->
<p align="center"><em>Demo GIF coming soon</em></p>

## Why

Google's official [Forms API](https://developers.google.com/forms/api) can create forms and read responses, but **it cannot submit a response**. Filling the same registration, attendance or feedback forms by hand means retyping your name, ID and email again and again. gforms-mcp fills them the way you would, with you staying in control.

## Quick start

Requires **Node.js 20+** and, for sign-in-only forms or file uploads, **Google Chrome**.

**1. Create your profile**, the facts the assistant may use to answer forms:

```bash
npx gforms-mcp init-profile
```

This prints the path of your new `profile.json`. Open it and replace the example values. Keys are free-form:

```json
{
  "full_name": "Jane Example",
  "registration_number": "FA21-BCS-000",
  "section": "B",
  "email": "jane@example.com",
  "phone": "+1 555 0100",
  "notes": "Anything the assistant should know, e.g. 'I'm in the morning shift'."
}
```

**2. Add the server to your MCP client** (see the [client setup](#client-setup) below).

**3. Optional: sign in to Google once** if you fill forms that require a Google account (school or company forms, forms with verified email, file uploads):

```bash
npx gforms-mcp login
```

A browser window opens with a profile that belongs to gforms-mcp, **not** your everyday Chrome profile. Sign in, then close the window.

**4. Check everything:**

```bash
npx gforms-mcp doctor
```

**5. Ask your assistant:**

> Fill this form for me: https://forms.gle/…

## Client setup

### Claude Desktop

Edit `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "gforms": {
      "command": "npx",
      "args": ["-y", "gforms-mcp"]
    }
  }
}
```

On Windows, if Claude Desktop can't find `npx`, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "gforms-mcp"]`.

### Claude Code

```bash
claude mcp add gforms -- npx -y gforms-mcp
```

### Cursor

Add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "gforms": {
      "command": "npx",
      "args": ["-y", "gforms-mcp"]
    }
  }
}
```

## How it works

```mermaid
sequenceDiagram
    actor You
    participant A as AI assistant
    participant S as gforms-mcp (local)
    participant G as Google Forms

    You->>A: "Fill this form: forms.gle/…"
    A->>S: inspect_form(url)
    S->>G: GET viewform (plain fetch, or signed-in browser)
    S-->>A: questions, types, options, pages
    A->>S: get_profile()
    S-->>A: your saved fields
    Note over A: Matches questions to fields.<br/>Asks you about anything it can't match.
    A->>S: prepare_submission(url, answers)
    S->>S: validate answers (no browser needed)
    S-->>A: draftId + preview table (+ screenshots)
    A->>You: Here's what I'll submit. OK?
    You->>A: Yes, submit
    A->>S: confirm_submission(draftId)
    S->>G: POST formResponse, or click Submit
    S-->>A: confirmation message
```

Two ways to submit, chosen automatically:

| Mode        | When                                                                         | How                                                                                                              |
| ----------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Fast**    | Public forms with no sign-in, no file upload                                 | Builds the exact `formResponse` request the page itself sends. No browser.                                       |
| **Browser** | Sign-in-only forms, verified-email forms, file uploads, or `mode: "browser"` | Fills the live form in Chrome with your gforms-mcp profile, screenshots every page, and stops **before** Submit. |

## Tools

| Tool                                              | What it does                                                                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inspect_form(url)`                               | Reads a form (`docs.google.com/forms/…` or `forms.gle/…`) and returns a clean schema: question ids, types, options, required flags, pages, branching. Read-only. |
| `get_profile()`                                   | Returns your saved profile. Also available as the resource `profile://current`.                                                                                  |
| `save_profile_field(key, value)`                  | Saves one field. The assistant is told to use it **only** when you explicitly ask it to remember something.                                                      |
| `prepare_submission(url, answers, email?, mode?)` | Validates the answers and builds a **draft**: a preview table, screenshots in browser mode, and warnings. Sends nothing. Drafts expire after 10 minutes.         |
| `confirm_submission(draftId)`                     | **The only code path that submits.** Single-use. The assistant is told to call it only after you've seen the preview and said to submit.                         |
| `cancel_submission(draftId)`                      | Discards a draft, closes its browser page and deletes its screenshots.                                                                                           |

### Answer formats

| Question type             | `value`                                                                  |
| ------------------------- | ------------------------------------------------------------------------ |
| Short answer, paragraph   | `"text"`                                                                 |
| Multiple choice, dropdown | `"Option"` or `{ "other": "custom text" }`                               |
| Checkboxes                | `["A", "B", { "other": "custom text" }]`                                 |
| Linear scale, rating      | `4`                                                                      |
| Multiple-choice grid      | `{ "Row label": "Column" }`                                              |
| Checkbox grid             | `{ "Row label": ["Col A", "Col B"] }`                                    |
| Date                      | `"2026-12-24"`, `"12-24"` without a year, `"2026-12-24 14:30"` with time |
| Time / duration           | `"14:30"` (or `"2:30 PM"`), duration `"01:15:00"`                        |
| File upload               | Not automated: you upload it yourself in the browser window              |

Forms that collect the respondent's email take an `email` argument; the assistant uses the one from your profile.

## Guardrails

These are deliberate design choices, not missing features:

- **Two steps, always.** `prepare_submission` never submits. `confirm_submission` is the only path that does, and only for a draft you've just previewed. Nothing auto-confirms.
- **One confirmation, one submission.** Drafts are single-use and expire after 10 minutes. There is no bulk or batch mode.
- **Repeat warning.** If gforms-mcp already submitted the same form in the last 24 hours, the preview and the confirmation say so. The local log stores only the form id and a timestamp, never your answers.
- **One profile, one identity.** There's no support for multiple identities or for answering as someone else.
- **No CAPTCHA solving.** If a form shows a CAPTCHA, or needs a file upload, you get `status: "needs_human"` and a visible browser window to finish yourself.
- **Your everyday browser is untouched.** Automation uses a separate Chrome profile in the gforms-mcp config folder.

## Responsible use

Use gforms-mcp to submit **your own** responses to forms you are entitled to fill in. Don't use it to spam forms, inflate polls or surveys, submit on behalf of other people, or get around a form owner's limits. Respect each form's terms and the [Google Terms of Service](https://policies.google.com/terms). You are responsible for every response you approve.

## Limitations

- **Undocumented format.** gforms-mcp reads the `FB_PUBLIC_LOAD_DATA_` data Google embeds in each form page. It isn't a public API and can change without notice. A [daily CI job](.github/workflows/live-check.yml) parses a live test form and opens an issue when that breaks.
- **File uploads** are never automated; you finish them in the browser window.
- **CAPTCHAs** are never solved.
- **Quizzes and response limits:** fast mode doesn't know about per-account limits ("Limit to 1 response"). Those forms require sign-in, so they use browser mode, where Google enforces them.
- **Rare question types**, or new ones Google adds, show up as `type: "unknown"` with `needsHuman: true` until supported.
- Google's UI is pinned to English in the automation browser so buttons can be found reliably. Form content in any language works.

## Privacy

- **Everything runs locally.** The server talks to your MCP client over stdio and to Google, nothing else.
- **No telemetry**, no analytics, no remote logging.
- Your profile, browser profile and submission log stay in your config directory:

  | OS      | Location                                        |
  | ------- | ----------------------------------------------- |
  | Windows | `%APPDATA%\gforms-mcp\Config\`                  |
  | macOS   | `~/Library/Preferences/gforms-mcp/`             |
  | Linux   | `~/.config/gforms-mcp/` (or `$XDG_CONFIG_HOME`) |

- Draft screenshots go to your OS temp folder and are deleted on confirm, cancel or expiry.
- Your profile is shared with the AI assistant you connect, which is the point of the tool. Don't put secrets or passwords in it.

## Configuration

| Variable                 | Purpose                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------- |
| `GFORMS_MCP_HOME`        | Use a different config directory                                                      |
| `GFORMS_MCP_CHROME_PATH` | Use a specific Chrome or Chromium executable                                          |
| `GFORMS_MCP_HEADLESS=1`  | Fill browser-mode drafts without showing a window (needs-human drafts still show one) |
| `GFORMS_MCP_DEBUG=1`     | Verbose logs on stderr                                                                |

If Chrome isn't installed, gforms-mcp falls back to Playwright's Chromium: `npx playwright install chromium`.

## Troubleshooting

- **"This form requires a Google sign-in"**: run `npx gforms-mcp login`, then try again.
- **"The browser profile is already in use"**: close the login window, or any other gforms-mcp instance. The server releases the profile a minute after its last browser page closes.
- **Anything else**: `npx gforms-mcp doctor` checks Node, Chrome, login state and your profile.

## Development

```bash
git clone https://github.com/abdulrehmanzahid160/gforms-mcp && cd gforms-mcp
npm install
npm run check      # Biome lint + tsc + vitest
npm run build      # dist/cli.js
npm run smoke      # stdio smoke test: stdout must stay pure JSON-RPC
GFORMS_LIVE_FORM_URL=https://forms.gle/… npm run test:live

# End-to-end on a form you own: sample answers, preview + screenshots, then cancel.
# Add --submit to send ONE real response, --mode browser to force browser mode.
node scripts/try-form.mjs https://forms.gle/… --mode browser
```

See [CONTRIBUTING.md](CONTRIBUTING.md), especially if Google changed something and a question type broke.

## License

[MIT](LICENSE). Not affiliated with or endorsed by Google. "Google Forms" is a trademark of Google LLC.
