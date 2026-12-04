// Where each answer goes on the printed Paychex "Application for Employment"
// (version 11/21, 4 US Letter pages). Positions are in PDF points measured from
// the bottom-left corner of the page (1 point = 1/72 inch), taken from the
// blank lines and boxes of the agency's PDF.
//
// If the agency switches to a different paper form, this file is what changes.
//
// Kinds of place:
//   line  - one blank line:            { page, x, maxX, y }
//   lines - several lines to wrap over: { page, lines: [{ x, maxX, y }, ...] }
//   cell  - a table cell:               { page, x, maxX, top, bottom }
//   boxes - tick boxes, one per option: { page, boxes: { Yes: [x, y], No: [x, y] } }
//           markSize: for a tiny box, a smaller X drawn exactly at [x, y]
//   phone - "( area ) number":          { page, y, area: [x, maxX], number: [x, maxX] }
//           or, where the form prints its own dash ("( ) ___-____"):
//                                        { page, y, area: [x, maxX], prefix: [x, maxX], line: [x, maxX] }
//   date  - "MM / DD / YYYY" blanks:     { page, y, parts: [[x, maxX], [x, maxX], [x, maxX]] }
import { SCHOOLS } from './applicationForm.js';

export const LAYOUT_NAME = 'Paychex Application for Employment 11/21';
export const PAGE_COUNT = 4;

const P1 = 0;
const P2 = 1;
const P3 = 2;
const P4 = 3;

// Things that aren't answers: the dates and the signature.
export const SIGNING_PLACES = {
  topDate: { kind: 'line', page: P1, x: 388, maxX: 583, y: 707 },
  signature: { page: P4, x: 124, maxX: 396, y: 166 },
  signatureDate: { kind: 'date', page: P4, y: 166, parts: [[425, 465], [478, 518], [526, 566]] },
};

const PAGE_1 = {
  applicant_name: { kind: 'line', page: P1, x: 99, maxX: 266, y: 429 },
  phone: { kind: 'phone', page: P1, y: 404, area: [115, 138], prefix: [152, 185], line: [194, 247] },
  alt_phone: { kind: 'phone', page: P1, y: 404, area: [408, 432], prefix: [446, 480], line: [494, 550] },
  street: { kind: 'line', page: P1, x: 102, maxX: 566, y: 379 },
  city: { kind: 'line', page: P1, x: 32, maxX: 174, y: 354 },
  state: { kind: 'line', page: P1, x: 182, maxX: 235, y: 354 },
  zip: { kind: 'line', page: P1, x: 243, maxX: 319, y: 354 },
  email: { kind: 'line', page: P1, x: 134, maxX: 420, y: 326 },
  minor_work_certificate: { kind: 'boxes', page: P1, boxes: { Yes: [446, 313], No: [476, 313], 'N/A': [509, 313] } },
  employment_type: { kind: 'boxes', page: P1, boxes: { 'Full-time': [213, 298], 'Part-time': [287, 298], Seasonal: [343, 298] } },
  seasonal_hours: { kind: 'line', page: P1, x: 421, maxX: 576, y: 297 },
  overtime: { kind: 'boxes', page: P1, boxes: { Yes: [185, 284], No: [225, 284] } },
  start_date: { kind: 'line', page: P1, x: 431, maxX: 576, y: 283 },
  work_eligible: { kind: 'boxes', page: P1, boxes: { Yes: [401, 269], No: [441, 269] } },
  applied_before: { kind: 'boxes', page: P1, boxes: { Yes: [342, 210], No: [383, 210] } },
  applied_before_details: { kind: 'line', page: P1, x: 194, maxX: 551, y: 194 },
  employed_before: { kind: 'boxes', page: P1, boxes: { Yes: [283, 181], No: [333, 181] } },
  employed_before_details: {
    kind: 'lines',
    page: P1,
    lines: [
      { x: 403, maxX: 553, y: 165 },
      { x: 32, maxX: 553, y: 151 },
    ],
  },
  other_commitments: { kind: 'boxes', page: P1, boxes: { Yes: [378, 115], No: [423, 115] } },
  other_commitments_details: {
    kind: 'lines',
    page: P1,
    lines: [
      { x: 32, maxX: 580, y: 90 },
      { x: 32, maxX: 579, y: 78 },
    ],
  },
};

// Page 2, top: the education table. Columns, then one row per school.
const EDUCATION_COLUMNS = {
  school: [136, 270],
  study: [275, 329],
  graduated: [334, 396],
  years: [402, 451],
  honors: [456, 549],
};
const EDUCATION_ROWS = [
  [712, 682],
  [681, 652],
  [651, 623],
  [622, 596],
];
const PAGE_2_EDUCATION = Object.fromEntries(
  SCHOOLS.flatMap(({ key }, row) =>
    Object.entries(EDUCATION_COLUMNS).map(([column, [x, maxX]]) => [
      `${key}_${column}`,
      { kind: 'cell', page: P2, x, maxX, top: EDUCATION_ROWS[row][0], bottom: EDUCATION_ROWS[row][1] },
    ]),
  ),
);

// Page 2: the two employer blocks. The second sits 180 points lower, with a
// few lines a little wider or narrower, so each is written out.
function employer(n, dy, widths) {
  const y = (value) => value - dy;
  return {
    [`emp${n}_name`]: { kind: 'line', page: P2, x: 31, maxX: 208, y: y(483) },
    [`emp${n}_address`]: { kind: 'line', page: P2, x: 228, maxX: widths.address, y: y(483) },
    [`emp${n}_business`]: { kind: 'line', page: P2, x: widths.businessX, maxX: widths.business, y: y(483) },
    [`emp${n}_phone`]: { kind: 'phone', page: P2, y: y(451), area: [82, 101], number: [113, 262] },
    [`emp${n}_from`]: { kind: 'date', page: P2, y: y(451), parts: [[369, 388], [395, 423], [429, 454]] },
    [`emp${n}_to`]: { kind: 'date', page: P2, y: y(451), parts: [[470, 489], [501, 534], [545, 568]] },
    [`emp${n}_title`]: { kind: 'line', page: P2, x: 69, maxX: 277, y: y(434) },
    [`emp${n}_duties`]: { kind: 'line', page: P2, x: widths.dutiesX, maxX: 580, y: y(434) },
    [`emp${n}_supervisor`]: { kind: 'line', page: P2, x: widths.supervisorX, maxX: widths.supervisor, y: y(418) },
    [`emp${n}_may_contact`]: { kind: 'boxes', page: P2, boxes: { Yes: [371, y(419)], No: [widths.noBox, y(419)] } },
    [`emp${n}_why_not`]: { kind: 'line', page: P2, x: widths.whyNotX, maxX: 580, y: y(418) },
    [`emp${n}_reason_leaving`]: { kind: 'line', page: P2, x: 118, maxX: 580, y: y(402) },
    [`emp${n}_termination_reason`]: { kind: 'line', page: P2, x: 330, maxX: 578, y: y(385) },
    [`emp${n}_disciplined`]: { kind: 'line', page: P2, x: 204, maxX: 576, y: y(369) },
    [`emp${n}_notice`]: { kind: 'line', page: P2, x: 289, maxX: 577, y: y(352) },
  };
}

const PAGE_2 = {
  ...PAGE_2_EDUCATION,
  ...employer(1, 0, { address: 395, businessX: 415, business: 576, dutiesX: 314, supervisorX: 113, supervisor: 292, noBox: 401, whyNotX: 502 }),
  ...employer(2, 180, { address: 406, businessX: 426, business: 587, dutiesX: 317, supervisorX: 109, supervisor: 297, noBox: 402, whyNotX: 495 }),
  terminated_before: { kind: 'boxes', page: P2, boxes: { Yes: [341, 141], No: [373, 141] } },
  terminated_count: { kind: 'line', page: P2, x: 527, maxX: 555, y: 140 },
  resign_choice: { kind: 'boxes', page: P2, boxes: { Yes: [341, 125], No: [373, 125] } },
  resign_choice_count: { kind: 'line', page: P2, x: 527, maxX: 555, y: 124 },
  termination_explanation: {
    kind: 'lines',
    page: P2,
    lines: [
      { x: 30, maxX: 579, y: 94 },
      { x: 30, maxX: 579, y: 78 },
      { x: 30, maxX: 579, y: 63 },
    ],
  },
};

// Page 3: skills, licenses, and the references table.
const REFERENCE_COLUMNS = {
  name: [31, 135],
  position: [140, 248],
  company: [253, 361],
  relationship: [366, 474],
  contact: [479, 583],
};
const REFERENCE_ROWS = [
  [563, 533],
  [533, 500],
];
const PAGE_3 = {
  skills: {
    kind: 'lines',
    page: P3,
    lines: [
      { x: 31, maxX: 579, y: 735 },
      { x: 31, maxX: 579, y: 719 },
    ],
  },
  licenses: {
    kind: 'lines',
    page: P3,
    lines: [
      { x: 123, maxX: 582, y: 682 },
      { x: 31, maxX: 580, y: 666 },
    ],
  },
  ...Object.fromEntries(
    [1, 2].flatMap((n, row) =>
      Object.entries(REFERENCE_COLUMNS).map(([column, [x, maxX]]) => [
        `ref${n}_${column}`,
        { kind: 'cell', page: P3, x, maxX, top: REFERENCE_ROWS[row][0], bottom: REFERENCE_ROWS[row][1] },
      ]),
    ),
  ),
};

// Page 4: the tick box to waive the California public records disclosure.
// It's a small printed "□" character, not a drawn box, so it gets a small X.
const PAGE_4 = {
  waive_public_records: { kind: 'boxes', page: P4, boxes: { Yes: [114.9, 482.2] }, markSize: 6 },
};

export const APPLICATION_LAYOUT = { ...PAGE_1, ...PAGE_2, ...PAGE_3, ...PAGE_4 };
