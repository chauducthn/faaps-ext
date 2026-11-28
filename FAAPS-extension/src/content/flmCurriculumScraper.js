export const CURRICULUM_HEADERS = ['Course Code', 'Semester', 'Mandatory', 'Group Name'];

export function scrapeFlmCurriculum(doc = document) {
  const rows = [];
  const tables = Array.from(doc.querySelectorAll('table'));

  for (const table of tables) {
    const headerCells = Array.from(table.querySelectorAll('thead th, tr:first-child th, tr:first-child td')).map((el) =>
      (el.textContent || '').trim().toLowerCase(),
    );
    const codeIdx = headerCells.findIndex((h) => h.includes('subject code') || h === 'code' || h.includes('mã môn'));
    const termIdx = headerCells.findIndex((h) => h.includes('term') || h.includes('semester') || h.includes('học kỳ'));
    if (codeIdx < 0 || termIdx < 0) continue;

    const groupIdx = headerCells.findIndex((h) => h.includes('group') || h.includes('combo') || h.includes('elective'));
    const bodyRows = Array.from(table.querySelectorAll('tbody tr, tr')).slice(1);

    for (const tr of bodyRows) {
      const cells = Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim());
      if (cells.length <= Math.max(codeIdx, termIdx)) continue;
      const code = (cells[codeIdx] || '').toUpperCase().trim();
      const termMatch = (cells[termIdx] || '').match(/\d+/);
      if (!code || !termMatch) continue;

      const groupName = groupIdx >= 0 ? (cells[groupIdx] || '').trim() : '';
      const isMandatory = !groupName || !/elective|combo|optional/i.test(groupName);
      rows.push({
        'Course Code': code,
        Semester: Number(termMatch[0]),
        Mandatory: isMandatory ? 'YES' : 'NO',
        'Group Name': groupName,
      });
    }
  }

  return rows;
}
