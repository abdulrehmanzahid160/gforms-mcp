// Generates test/fixtures/handmade-*.html: synthetic viewform pages whose
// FB_PUBLIC_LOAD_DATA_ mirrors the layout seen on live forms (2026-12).
// Layouts for types not yet seen live (dropdown, grids, date, time, upload,
// rating) are best guesses and are superseded by the real all-types fixture.
//
// Usage: node scripts/make-handmade-fixtures.mjs

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const out = (name) => fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));

const opt = (label, goTo = null) => [label, null, goTo, null, 0];
const other = () => ["", null, null, null, 1];
const tail = (title) => [null, null, null, null, null, null, [null, title]];

function page({ formId, title, description, items, emailSetting = 1, confirmation, fbzx }) {
  const data = [
    null,
    [
      description,
      items,
      confirmation ? [confirmation, 1, 0, 0, 0] : null,
      null,
      null,
      [null, 0],
      null,
      null,
      title,
      48,
      [null, null, null, 2, null, null, emailSetting],
      null,
      null,
      null,
      null,
      [2],
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      [null, title],
    ],
    "/forms",
    `${title} (file)`,
    null,
    null,
    null,
    "",
    null,
    0,
    0,
    null,
    "",
    0,
    `e/${formId}`,
    0,
    "[]",
    0,
    0,
    1,
  ];
  return `<!DOCTYPE html><html lang="en"><head><title>${title}</title></head><body>
<form action="https://docs.google.com/forms/d/e/${formId}/formResponse" target="_self" method="POST" id="mG61Hd">
<input type="hidden" name="fvv" value="1"><input type="hidden" name="partialResponse" value="[null,null,&quot;${fbzx}&quot;]"><input type="hidden" name="pageHistory" value="0"><input type="hidden" name="fbzx" value="${fbzx}"><input type="hidden" name="submissionTimestamp" value="-1">
</form>
<script nonce="fixture">var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(data)};</script>
</body></html>
`;
}

// --- handmade-basic: one page, the common types, verified layouts only -------
writeFileSync(
  out("handmade-basic.html"),
  page({
    formId: "1FAIpQLSfHANDMADEbasic000000000000000000000000000000000",
    title: "Handmade Basic Form",
    description: "Synthetic fixture: single page, common question types.",
    confirmation: "Your response has been recorded.",
    emailSetting: 3,
    fbzx: "-1111111111111111111",
    items: [
      [100, "Full name", null, 0, [[1000, null, 1]], ...tail("Full name")],
      [
        101,
        "Phone",
        "10 digits",
        0,
        [[1001, null, 0, null, [[4, 301, ["^[0-9]{10}$"], "Enter 10 digits."]]]],
        ...tail("Phone"),
      ],
      [102, "About you", null, 1, [[1002, null, 0]], ...tail("About you")],
      [
        103,
        "Section",
        null,
        2,
        [[1003, [opt("A"), opt("B"), opt("C"), other()], 1, null, null, null, null, null, 0]],
        ...tail("Section"),
      ],
      [
        104,
        "Interests",
        null,
        4,
        [
          [
            1004,
            [opt("Music"), opt("Sports"), opt("Reading"), other()],
            0,
            null,
            null,
            null,
            null,
            null,
            0,
          ],
        ],
        ...tail("Interests"),
      ],
      [105, "Just a heading", "Some text between questions.", 6, null, ...tail("Just a heading")],
      [106, null, null, 11, null, null, ["imageblob", 0, [400, 100, 0]]],
      [
        107,
        "Satisfaction",
        null,
        5,
        [[1007, [["1"], ["2"], ["3"], ["4"], ["5"]], 1, ["Poor", "Great"]]],
        ...tail("Satisfaction"),
      ],
    ],
  }),
);

// --- handmade-multipage: sections, branching, guessed layouts -------------
writeFileSync(
  out("handmade-multipage.html"),
  page({
    formId: "1FAIpQLSfHANDMADEmulti000000000000000000000000000000000",
    title: "Handmade Multipage Form",
    description: null,
    emailSetting: 1,
    fbzx: "2222222222222222222",
    items: [
      [
        200,
        "Attending?",
        null,
        2,
        [[2000, [opt("Yes", 900), opt("No", -3)], 1, null, null, null, null, null, 0]],
        ...tail("Attending?"),
      ],
      // Page 1 starts. nav on this break = where page 0 goes (null = continue).
      [
        800,
        "Details",
        "Tell us more",
        8,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        [null, "Details"],
      ],
      [
        201,
        "Meal",
        null,
        3,
        [[2001, [opt("Veg"), opt("Chicken"), opt("Fish")], 1, null, null, null, null, null, 0]],
        ...tail("Meal"),
      ],
      [
        202,
        "Rate the sessions",
        null,
        7,
        [
          [
            2020,
            [["Bad"], ["OK"], ["Good"]],
            1,
            ["Morning"],
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            [0],
          ],
          [
            2021,
            [["Bad"], ["OK"], ["Good"]],
            0,
            ["Afternoon"],
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            [0],
          ],
        ],
        ...tail("Rate the sessions"),
      ],
      [
        203,
        "Which days?",
        null,
        7,
        [
          [2030, [["Mon"], ["Tue"]], 0, ["Morning"], null, null, null, null, null, null, null, [1]],
          [2031, [["Mon"], ["Tue"]], 0, ["Evening"], null, null, null, null, null, null, null, [1]],
        ],
        ...tail("Which days?"),
      ],
      // Page 2 starts. Page 1 continues (-2).
      [900, "Logistics", null, 8, null, -2, null, null, null, null, null, [null, "Logistics"]],
      [
        204,
        "Arrival date",
        null,
        9,
        [[2040, null, 1, null, null, null, null, [0, 1]]],
        ...tail("Arrival date"),
      ],
      [
        205,
        "Arrival time",
        null,
        10,
        [[2050, null, 0, null, null, null, [0]]],
        ...tail("Arrival time"),
      ],
      [206, "Upload ticket", null, 13, [[2060, null, 0]], ...tail("Upload ticket")],
      [
        207,
        "Rate us",
        null,
        18,
        [[2070, [["1"], ["2"], ["3"], ["4"], ["5"]], 0]],
        ...tail("Rate us"),
      ],
      [208, "Mystery widget", null, 99, [[2080, null, 0]], ...tail("Mystery widget")],
    ],
  }),
);

process.stderr.write("wrote test/fixtures/handmade-basic.html and handmade-multipage.html\n");
