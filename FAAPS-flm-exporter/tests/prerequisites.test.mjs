import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
new Function(readFileSync(new URL("../parser.js", import.meta.url), "utf8")).call(globalThis);
const n = globalThis.FAAPS_FLM_PARSER.normalizePrerequisites;
const cases = [
  ['ECI101', 'ECI101'],
  ['ECI101 (Introduction to Electronic Components and Circuits)', 'ECI101'],
  ['DBI202, PRO192', 'DBI202, PRO192'],
  ['PRO192 or PRF192, MAE101', 'PRO192 or PRF192, MAE101'],
  ['CSD201/CSD202', 'CSD201 or CSD202'],
  ['(PRO192 or PRF192) and MAE101', 'PRO192 or PRF192, MAE101'],
  ['Đạt ECI101 hoặc IOT102 và MAE101', 'ECI101 or IOT102, MAE101'],
  ['Sinh viên đạt tổng số tín chỉ trước kỳ OJT không tính GDTC và chương trình định hướng', ''],
  ['Passed ENM302', 'ENM302'],
  ['None', ''], ['Không', ''], ['-', ''], ['', ''],
  ['SWE201c, SWE202c, PRO192', 'SWE201c, SWE202c, PRO192'],
];
let ok = 0;
for (const [input, want] of cases) { assert.equal(n(input), want, `input: ${input}`); ok++; }
console.log(`${ok}/${cases.length} prerequisite cases pass`);
