// Prints the raw FB_PUBLIC_LOAD_DATA_ items of a form, for debugging the parser.
//
//   node scripts/dump-form.mjs https://forms.gle/...        (fetches the page)
//   node scripts/dump-form.mjs test/fixtures/all-types.html  (reads a saved page)
//   node scripts/dump-form.mjs <url> --save test/fixtures/my-case.html
//
// Each line: raw type, item id, title, then the raw entries array.

import { readFileSync, writeFileSync } from "node:fs";

const [input, flag, savePath] = process.argv.slice(2);
if (!input) {
  process.stderr.write("usage: node scripts/dump-form.mjs <url|file.html> [--save out.html]\n");
  process.exit(2);
}

const html = /^https?:\/\//.test(input)
  ? await (await fetch(input, { headers: { "accept-language": "en-US" } })).text()
  : readFileSync(input, "utf8");
if (flag === "--save" && savePath) {
  writeFileSync(savePath, html);
  process.stderr.write(`saved ${savePath}\n`);
}

const m = /FB_PUBLIC_LOAD_DATA_\s*=\s*([\s\S]*?);\s*<\/script>/.exec(html);
if (!m) {
  process.stderr.write("FB_PUBLIC_LOAD_DATA_ not found (closed form? sign-in required?)\n");
  process.exit(1);
}
const data = JSON.parse(m[1]);
const out = (s) => process.stdout.write(`${s}\n`);
out(`title: ${JSON.stringify(data[1]?.[8] ?? data[3])}`);
out(`settings [1][10]: ${JSON.stringify(data[1]?.[10])}`);
out(`public path [14]: ${JSON.stringify(data[14])}`);
for (const item of data[1]?.[1] ?? []) {
  const [id, title, , type, entries, nav] = item;
  out(
    `type=${String(type).padEnd(3)} id=${id} ${JSON.stringify(title)?.slice(0, 50)}${type === 8 ? ` nav=${nav}` : ""}`,
  );
  if (entries) out(`    entries: ${JSON.stringify(entries).slice(0, 400)}`);
}
