# Contributing

Thanks for helping. Most contributions to gforms-mcp fall into one category: **Google changed something and a question type broke, or a new type appeared.** This guide is mostly about that.

## Setup

```bash
npm install
npm run check   # Biome lint + typecheck + unit tests
npm run build && npm run smoke
```

Ground rules:

- **Never write to stdout** from server code. stdout is the MCP protocol stream. Use `log` from `src/log.ts`, which writes to stderr. Biome's `noConsole` rule enforces this.
- **Keep the parser pure.** `src/form/parse.ts` must not import anything that touches the network, a browser or the filesystem.
- **Open an issue before adding a dependency.**
- **Never commit real people's data.** Fixtures must come from forms you own, filled with fake values.

## How a question flows through the code

| Step                | File                                               | What to touch                                                            |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------------------------ |
| Raw type id         | `src/form/typeIds.ts`                              | `RAW_TYPE`, `SIMPLE_TYPES`                                               |
| Raw layout → schema | `src/form/parse.ts`                                | Named index tables (`ITEM`, `ENTRY`, `OPTION`), then `normalizeQuestion` |
| Public schema       | `src/form/types.ts`                                | `QUESTION_TYPES`, extra info such as `ScaleInfo`                         |
| Answer shape        | `src/answers/schema.ts`, `src/answers/validate.ts` | Accept the value and resolve it to a `ResolvedValue`                     |
| Preview text        | `src/answers/resolved.ts`                          | `displayValue`                                                           |
| Fast mode           | `src/answers/payload.ts`                           | Which `entry.*` fields to send                                           |
| Browser mode        | `src/browser/fill.ts`                              | How to click or type it in the live page                                 |
| Docs                | `README.md`                                        | The answer-format table                                                  |

## Fixing a broken or new question type

### 1. Capture the raw data

Make a **public test form you own** with the question type in question (no file upload, which forces sign-in), then:

```bash
node scripts/dump-form.mjs https://forms.gle/your-form --save test/fixtures/my-case.html
```

The dump prints each item's raw type and entries:

```
type=7   id=1234 "Rate the sessions"
    entries: [[2020,[["Bad"],["OK"],["Good"]],1,["Morning"],null,...,[0]], ...]
```

### 2. Map the layout

Compare the raw arrays with what you set in the form editor: change one setting, dump again, and diff. Record each position you rely on in the named index tables in `parse.ts` with a `// verified` comment. **Never use a bare numeric index in parser logic.** That one rule keeps a format change a one-line fix.

### 3. Find the submission field names (fast mode)

Open your form, fill it in, open DevTools → Network, submit, and inspect the `formResponse` request body. Mirror exactly what the page sends in `payload.ts`, and add a case to `test/validate.test.ts` (`buildPayload`).

### 4. Find the DOM anchors (browser mode)

Question containers carry `data-params="%.@.[<questionId>,…"`. Choices carry `data-value` (radios) or `data-answer-value` (checkboxes). Inspect your question in DevTools, then update `fill.ts`. Prefer roles and data attributes over Google's obfuscated class names, which change often.

### 5. Test

- Add assertions to `test/parse.test.ts` and, where relevant, update snapshots with `npx vitest run -u`. Review the snapshot diff: it is the contract with the assistant.
- Unknown types must keep degrading gracefully (`type: "unknown"`, `needsHuman: true`, a warning) rather than throwing.
- If you can, try both modes against your own form. Only submit to forms you own.

## When the daily live check fails

`.github/workflows/live-check.yml` parses a public test form every day and opens an issue labelled `live-check` when it fails. Usually one of these happened:

1. **The extraction regex missed**: the `FB_PUBLIC_LOAD_DATA_` script tag changed. See `LOAD_DATA_RE` in `parse.ts`.
2. **An index moved**: a field now lives at a different position. Dump the form and update the index table.
3. **A new type id appeared**: add it to `typeIds.ts`.

## Pull requests

- One topic per PR, with tests.
- `npm run check` must pass.
- Add a line to `CHANGELOG.md` under "Unreleased".
