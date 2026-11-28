// Universal FPT University FAP Transcript DOM parser -> FAAPS TranscriptWorkbookParser format.
(function (global) {
  const SEM_PREFIX = { spring: 'SP', sp: 'SP', summer: 'SU', su: 'SU', fall: 'FA', fa: 'FA' };
  const SEM_ORDER = { SP: 1, SU: 2, FA: 3 };

  function cleanText(el) {
    return (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
  }

  function normalizeSemester(raw) {
    const text = (raw || '').trim();
    if (!text || text === '-' || text === '—') return '';
    const match = text.match(/^(spring|summer|fall|sp|su|fa)\s*(\d{4})$/i);
    if (!match) return text.toUpperCase();
    const prefix = SEM_PREFIX[match[1].toLowerCase()];
    return prefix ? `${prefix}${match[2]}` : text.toUpperCase();
  }

  function semesterRank(code) {
    const m = (code || '').match(/^(SP|SU|FA)(\d{4})$/);
    return m ? Number(m[2]) * 10 + (SEM_ORDER[m[1]] || 0) : 0;
  }

  function mapStatus(raw) {
    const s = (raw || '').trim().toLowerCase();
    if (!s || s === '-' || s === 'not started' || s === 'not start') return null;
    if (s === 'passed' || s === 'pass') return 'PASSED';
    if (s === 'not pass' || s === 'not passed' || s === 'failed' || s === 'fail' || s.includes('suspended')) return 'FAILED';
    if (s.includes('progress') || s === 'studying' || s === 'in_progress') return 'IN_PROGRESS';
    if (s.includes('exempt')) return 'EXEMPTED';
    if (s.includes('withdraw')) return 'WITHDRAWN';
    return null;
  }

  function parseScore(raw) {
    const text = (raw || '').trim();
    if (!text || text === '-' || text === '—') return '';
    const num = Number(text);
    return Number.isFinite(num) && num >= 0 && num <= 10 ? num : '';
  }

  function detectCurriculumTitle(doc) {
    const title = (doc.title || '').trim();
    const m = title.match(/transcript\s+([A-Za-z0-9_-]+)/i);
    return m ? m[1] : 'fap-transcript';
  }

  function findCol(headers, aliases) {
    return headers.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));
  }

  function parseFapTranscript(doc, options) {
    const opts = Object.assign({ includeInProgress: true, includeExempted: true, includeExtraTables: true }, options);
    const tables = Array.from(doc.querySelectorAll('table'));
    const rawEntries = [];
    let skippedNotStarted = 0;
    let tableIndex = 0;

    for (const table of tables) {
      const trs = Array.from(table.querySelectorAll('tr'));
      if (trs.length < 2) continue;
      const headerCells = Array.from(trs[0].querySelectorAll('th, td')).map((c) => cleanText(c).toLowerCase());
      const codeCol = findCol(headerCells, ['subject code', 'course code', 'mã môn']);
      const semCol = findCol(headerCells, ['semester', 'học kỳ']);
      const gradeCol = findCol(headerCells, ['grade', 'score', 'điểm']);
      const statusCol = findCol(headerCells, ['status', 'trạng thái']);
      if (codeCol < 0 || semCol < 0 || statusCol < 0) continue;

      const isExtra = tableIndex > 0;
      tableIndex++;
      if (isExtra && !opts.includeExtraTables) continue;

      for (let i = 1; i < trs.length; i++) {
        const cells = Array.from(trs[i].querySelectorAll('td, th')).map(cleanText);
        if (cells.length <= Math.max(codeCol, semCol, statusCol)) continue;
        const courseCode = (cells[codeCol] || '').replace(/\s+/g, '');
        const semesterCode = normalizeSemester(cells[semCol]);
        const status = mapStatus(cells[statusCol]);
        const score = gradeCol >= 0 ? parseScore(cells[gradeCol]) : '';

        if (!courseCode || !status || !semesterCode) {
          if (courseCode) skippedNotStarted++;
          continue;
        }
        if (status === 'IN_PROGRESS' && !opts.includeInProgress) continue;
        if (status === 'EXEMPTED' && !opts.includeExempted) continue;

        const cleanScore = (status === 'IN_PROGRESS' || status === 'EXEMPTED') && score === 0 ? '' : score;
        rawEntries.push({ courseCode, semesterCode, finalScore: cleanScore, status, isExtra });
      }
    }

    rawEntries.sort((a, b) => semesterRank(a.semesterCode) - semesterRank(b.semesterCode) || a.courseCode.localeCompare(b.courseCode));
    const attempts = new Map();
    const seenKeys = new Set();
    const records = [];
    for (const item of rawEntries) {
      const key = item.courseCode.toUpperCase();
      const attempt = (attempts.get(key) || 0) + 1;
      const dedupeKey = `${key}|${item.semesterCode}|${attempt}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      attempts.set(key, attempt);
      records.push({
        courseCode: item.courseCode,
        semesterCode: item.semesterCode,
        finalScore: item.finalScore,
        status: item.status,
        attemptNumber: attempt,
      });
    }

    const counts = {
      total: records.length,
      passed: records.filter((r) => r.status === 'PASSED').length,
      failed: records.filter((r) => r.status === 'FAILED').length,
      inProgress: records.filter((r) => r.status === 'IN_PROGRESS').length,
      exempted: records.filter((r) => r.status === 'EXEMPTED').length,
      skipped: skippedNotStarted,
      tablesFound: tableIndex,
    };

    return { curriculum: detectCurriculumTitle(doc), records, counts };
  }

  function toXlsxRows(records) {
    return [
      ['CourseCode', 'SemesterCode', 'FinalScore', 'Status', 'AttemptNumber'],
      ...records.map((r) => [r.courseCode, r.semesterCode, r.finalScore, r.status, r.attemptNumber]),
    ];
  }

  function toCsv(records) {
    const lines = [
      'CourseCode,SemesterCode,FinalScore,Status,AttemptNumber',
      ...records.map((r) => `${r.courseCode},${r.semesterCode},${r.finalScore},${r.status},${r.attemptNumber}`),
    ];
    return '\uFEFF' + lines.join('\r\n');
  }

  global.FaapsFapParser = { parseFapTranscript, toXlsxRows, toCsv };
})(typeof window !== 'undefined' ? window : globalThis);
