// Pure DOM parsers & field mappers for FPT University FLM pages (v2 - full DOM coverage).
(function attachFlmParser(root) {
  const ALLOWED_CREDITS = [0, 2, 3, 10];
  // Supports Unicode Vietnamese course codes (e.g. ĐTR102), digit-leading codes (2DP491, 3DP491), and FLM placeholders (SE_COM*4_ELE).
  const COURSE_CODE_RE = /^[\p{L}\d][\p{L}]{1,5}(?:\d{2,4}[\p{L}]?|[_-][\p{L}\d*]+)*$/u;

  const cleanText = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const absUrl = (href, base) => {
    if (!href || href === '#') return '';
    try { return new URL(href, base).href; } catch { return ''; }
  };

  function extractCurId(url) {
    if (!url) return '';
    try {
      const u = new URL(url, 'https://flm.fpt.edu.vn');
      for (const k of ['curid', 'cur_id', 'curriculumID', 'curriculumid', 'id']) {
        const v = u.searchParams.get(k);
        if (v && /^\d+$/.test(v.trim())) return v.trim();
      }
    } catch { /* ignore */ }
    const m = /[?&](?:curid|cur_id|curriculumID|id)=(\d+)/i.exec(url);
    return m ? m[1] : '';
  }

  function cleanEnglishCourseName(raw) {
    const s = (raw || '').trim();
    if (!s) return '';
    const idx = s.indexOf('_');
    return idx > 2 ? s.slice(0, idx).trim() : s;
  }

  function cleanMajorName(raw) {
    const s = (raw || '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
    const majorMatch = /,\s*([^,]+?)\s+Major$/i.exec(s);
    if (majorMatch) return majorMatch[1].trim();
    const dashParts = s.split(/\s+-\s+/).filter(Boolean);
    if (dashParts.length > 1) {
      if (/^(The\s+)?Bachelor\s+Program\s+of\s+/i.test(dashParts[0])) {
        return dashParts.slice(1).join(' - ').trim();
      }
      return dashParts[dashParts.length - 1].trim();
    }
    return s.replace(/^(The\s+)?Bachelor\s+Program\s+of\s+/i, '').trim() || s;
  }

  function extractAllCohorts(curCode) {
    const upper = (curCode || '').trim().toUpperCase();
    const list = [];
    const pushCohort = (numStr) => {
      const n = Number(numStr);
      if (!Number.isInteger(n) || n < 1 || n > 99) return;
      const code = `K${String(n).padStart(2, '0')}`;
      if (!list.includes(code)) list.push(code);
    };

    // Match explicit Kxx tokens preceded by start, _, -, comma, slash, '(', or whitespace,
    // plus any immediately chained omitted-K token like K22D_23A, K22D_23, K18D_19A, K19_20, K16D, 17A.
    const re = /(?:^|[_\-,\s/(])K(\d{2})([A-Z])?(?:[_\-,\s/]+(?:K)?(\d{2})([A-Z])?(?=[_\-,\s/)]|$))?/gi;
    let m;
    while ((m = re.exec(upper)) !== null) {
      pushCohort(m[1]);
      if (m[3]) pushCohort(m[3]);
    }
    // Catch any additional explicit Kxx tokens (e.g. 3+ cohorts in one code)
    for (const km of upper.matchAll(/(?:^|[_\-,\s/(])K(\d{2})(?=[A-Z0-9_\-,\s/)]|$)/gi)) {
      pushCohort(km[1]);
    }
    // Catch chained omitted-K tokens appearing after the first Kxx token (e.g. K16D_17A_18B or K19_20_21),
    // while avoiding 4-digit years like _2025 or -2026 via exact 2-digit boundary.
    if (list.length > 0) {
      const kIdx = upper.search(/(?:^|[_\-,\s/(])K\d{2}/i);
      if (kIdx >= 0) {
        const tail = upper.slice(kIdx);
        for (const om of tail.matchAll(/[_\-,\s/]+(\d{2})[A-Z]?(?=[_\-,\s/)]|$)/gi)) {
          pushCohort(om[1]);
        }
      }
    }
    if (list.length === 0) {
      const fallback = /K(\d{2})/i.exec(upper);
      if (fallback) pushCohort(fallback[1]);
    }
    return list;
  }

  function extractMajorCode(curCode) {
    const upper = (curCode || '').trim().toUpperCase();
    const parts = upper.split('_').filter(Boolean);
    // Strip trailing year suffix like SE-2026 -> SE, SE-JP-2026 -> SE-JP
    const normalized = parts.map((p) => p.replace(/-\d{4}$/, ''));
    const isCohortToken = (p) => /^K\d{2}/i.test(p) || /^\d{2}[A-Z]?$/i.test(p);
    const isDegreePrefix = (p, idx) => idx === 0 && /^(BIT|BBA|BA|BIZ|BFA|BHM|BLW|GD|ENG)$/i.test(p);
    const isMajorToken = (p) => /^[A-Z][A-Z0-9]{1,11}(?:-[A-Z0-9]{2,12})?$/.test(p);

    // Prefer non-cohort token after degree prefix (supports 5+ letter, digit-suffixed, and hyphenated codes like FINTECH, SE-JP, DIGITAL-MARKETING, SE2)
    const candidate =
      normalized.find((p, idx) => !isDegreePrefix(p, idx) && !isCohortToken(p) && isMajorToken(p)) ||
      normalized.find((p) => !isCohortToken(p) && isMajorToken(p)) ||
      '';
    if (candidate) return candidate;
    return normalized.length >= 2 ? normalized[1] : (normalized[0] || '');
  }

  function parseSemester(raw, fallback) {
    const s = String(raw ?? '').trim();
    if (!s || !/^\d+$/.test(s)) return fallback;
    const n = Number(s);
    return Number.isInteger(n) && n >= 0 && n <= 12 ? n : fallback;
  }

  function parseCurriculumMeta(curCode, curName, totalCredits, extra = {}) {
    const upper = (curCode || '').trim().toUpperCase();
    const cohorts = extractAllCohorts(upper);
    const cohort = cohorts[0] || '';
    const cohortNum = cohort ? Number(cohort.slice(1)) : null;
    const majorCode = extractMajorCode(upper);

    const nowYear = new Date().getFullYear();
    const startYear = cohortNum ? 2004 + cohortNum : nowYear;
    const endYear = Math.max(startYear + 5, nowYear + 1);
    const creditsNum = Number(totalCredits);

    return {
      curId: extra.curId || extractCurId(extra.detailUrl || ''),
      curriculumCode: upper,
      curriculumName: (curName || '').trim(),
      majorCode,
      majorName: cleanMajorName(curName) || majorCode,
      cohort,
      cohorts,
      totalCredits: Number.isFinite(creditsNum) && creditsNum > 0 ? creditsNum : 145,
      durationYears: 4,
      startSemester: `FA${startYear}`,
      endSemester: `FA${endYear}`,
      majorStatus: 'ACTIVE',
      cohortStatus: 'ACTIVE',
      isCurrent: 'NO',
      decisionNo: extra.decisionNo || '',
      description: extra.description || '',
    };
  }

  function inferCategory(code, term) {
    const u = (code || '').toUpperCase();
    if (/^OJT/.test(u)) return 'OJT';
    if (/490/.test(u) || /_GRA_/.test(u)) return 'CAP';
    if (term === 0 || /^(OTP|PEN|TRS|VOV|PHE|TMI|GDQP|TRG|ĐTR|ĐTB|ĐSA|ĐNH)/.test(u)) return 'PREP';
    if (/^(MLN|HCM|VNR|SSG|SSL|JPD|CHN|ENW|EXE)/.test(u)) return 'GEN';
    if (/^(MAE|MAD|MAS|CSI|CEA|OSG|NWC)/.test(u)) return 'FOUND';
    if (/(_COM|_ELE)/.test(u)) return 'SPEC';
    return 'CORE';
  }

  /** A real course code in a prerequisite cell: letters, three digits, optional delivery suffix (SWE201c, IoT102t). */
  const PREREQ_CODE_RE = /(?<![\p{L}\p{N}])(\p{L}{2,4}\d{3}\p{L}{0,2})(?![\p{L}\p{N}])/gu;
  const PREREQ_NONE_RE = /^(none|n\/?a|no|nil|-+|—|0|không|khong|không có|khong co)\.?$/iu;
  /** Separators between required groups, and between alternatives inside one group. */
  const PREREQ_AND_RE = /[,;\n\r+&]|(?<![\p{L}\p{N}])(?:and|và)(?![\p{L}\p{N}])/iu;
  const PREREQ_OR_RE = /\/|\||(?<![\p{L}\p{N}])(?:or|hoặc|hoac)(?![\p{L}\p{N}])/iu;

  /**
   * FLM prerequisite text -> FAAPS cell: "PRO192 or PRF192, MAE101".
   * Only real course codes are kept (a sentence such as "Sinh viên đạt ... tín chỉ" is dropped), and "or"
   * alternatives stay "or": FAAPS reads commas as "all required" and "or" as "any one of".
   */
  function normalizePrerequisites(raw) {
    const s = (raw || '').trim();
    if (!s || PREREQ_NONE_RE.test(s)) return '';
    // Bracketed notes without a code are course names; they may contain "and" / "or" of their own.
    const text = s.replace(/\(([^()]*)\)/g, (m, inner) => (new RegExp(PREREQ_CODE_RE.source, 'u').test(inner) ? ` ${inner} ` : ' '));
    const groups = [];
    const seen = new Set();
    for (const part of text.split(new RegExp(PREREQ_AND_RE.source, 'giu'))) {
      if (!part) continue;
      const alternatives = part.split(new RegExp(PREREQ_OR_RE.source, 'giu'));
      const codesOf = (t) => Array.from((t || '').matchAll(new RegExp(PREREQ_CODE_RE.source, 'gu')), (m) => m[1]);
      if (alternatives.length > 1) {
        const group = Array.from(new Set(alternatives.flatMap(codesOf)));
        if (group.length && !seen.has(group.join('|'))) {
          seen.add(group.join('|'));
          groups.push(group.join(' or '));
        }
      } else {
        for (const code of codesOf(part)) {
          if (!seen.has(code)) {
            seen.add(code);
            groups.push(code);
          }
        }
      }
    }
    return groups.join(', ');
  }

  function normalizeCredits(raw) {
    const n = Number(String(raw || '').trim());
    if (ALLOWED_CREDITS.includes(n)) return n;
    return Number.isFinite(n) && n >= 0 ? n : 3;
  }

  function detectPageType(doc, url) {
    const u = (url || '').toLowerCase();
    if (u.includes('guest-captcha')) return 'captcha';
    if (doc.querySelector('#gvCurriculum')) return 'list';
    if (doc.querySelector('#gvSubs') && doc.querySelector('#table-detail')) return 'curriculum';
    if (doc.querySelector('#table-detail') && /syllabusdetails/i.test(u)) return 'syllabus_detail';
    if (/compo\/viewcombo/i.test(u)) return 'combo_list';
    if (/compo\/detail/i.test(u)) return 'combo_detail';
    if (/elective\/viewelective/i.test(u)) return 'elective_list';
    if (/elective\/detail/i.test(u)) return 'elective_detail';
    if (/po\/index/i.test(u)) return 'po_plo';
    if (/plomapping\/view/i.test(u)) return 'plo_mapping';
    if (doc.querySelector('a[href*="SyllabusDetails"]')) return 'syllabuses';
    return 'other';
  }

  function parseListCurriculumDoc(doc, baseUrl) {
    const table = doc.querySelector('#gvCurriculum');
    if (!table) return [];
    const rows = Array.from(table.querySelectorAll('tr')).slice(1);
    const items = [];
    for (const tr of rows) {
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 3) continue;
      const curCode = cleanText(tds[1]);
      if (!curCode) continue;
      const nameLink = tds[2].querySelector('a');
      const curName = cleanText(nameLink || tds[2]);
      const detailUrl = absUrl(nameLink?.getAttribute('href'), baseUrl);
      const totalCredits = cleanText(tds[tds.length - 1]);
      const decisionNo = tds.length >= 5 ? cleanText(tds[4]) : '';
      items.push({
        ...parseCurriculumMeta(curCode, curName, totalCredits, { detailUrl, decisionNo }),
        detailUrl,
      });
    }
    return items;
  }

  function parseCurriculumDetailsDoc(doc, pageUrl) {
    const detailTable = doc.querySelector('#table-detail');
    const subsTable = doc.querySelector('#gvSubs');
    if (!detailTable || !subsTable) return null;

    const metaMap = {};
    for (const tr of Array.from(detailTable.querySelectorAll('tr'))) {
      const cells = Array.from(tr.querySelectorAll('th, td'));
      if (cells.length >= 2) {
        const k = cleanText(cells[0]).replace(/:$/, '').toLowerCase();
        metaMap[k] = cleanText(cells[1]);
      }
    }

    const rawCurCode = metaMap['curriculumcode'] || metaMap['curriculum code'] || '';
    const rawCurName = metaMap['english name'] || metaMap['name'] || '';
    const decisionNo = metaMap['decisionno mm/dd/yyyy'] || metaMap['decisionno'] || '';
    const description = metaMap['description'] || '';

    const subRows = Array.from(subsTable.querySelectorAll('tr')).slice(1);
    const courses = [];
    let sumCredits = 0;

    for (const tr of subRows) {
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 4) continue;
      const code = cleanText(tds[0]);
      if (!code) continue;
      const nameLink = tds[1].querySelector('a');
      const rawName = cleanText(nameLink || tds[1]);
      const term = parseSemester(cleanText(tds[2]), 1);
      const credits = normalizeCredits(cleanText(tds[3]));
      sumCredits += credits;
      const rawPrerequisites = cleanText(tds[4]);
      const prerequisites = normalizePrerequisites(rawPrerequisites);
      const syllabusListUrl = absUrl(nameLink?.getAttribute('href'), pageUrl);

      courses.push({
        code,
        name: cleanEnglishCourseName(rawName),
        rawName,
        credits,
        category: inferCategory(code, term),
        status: 'ACTIVE',
        materialLink: syllabusListUrl,
        prerequisites,
        rawPrerequisites,
        term,
        syllabusListUrl,
        enriched: false,
      });
    }

    const curId = extractCurId(pageUrl);
    const meta = parseCurriculumMeta(rawCurCode, rawCurName, sumCredits || 145, {
      curId,
      detailUrl: pageUrl,
      decisionNo,
      description,
    });
    return {
      meta: { ...meta, detailUrl: pageUrl },
      courses,
      subLinks: curId ? {
        comboListUrl: `https://flm.fpt.edu.vn/Compo/ViewComBo?cur_id=${curId}`,
        electiveListUrl: `https://flm.fpt.edu.vn/Elective/ViewElective?cur_id=${curId}`,
        poPloUrl: `https://flm.fpt.edu.vn/PO/Index?id=${curId}`,
        ploMappingUrl: `https://flm.fpt.edu.vn/PLOMapping/View?curriculumID=${curId}`,
      } : null,
    };
  }

  function findDataTable(doc, headerKeywords) {
    // Handles FLM's inconsistent class names: table-information AND typo table-infomation
    const candidates = Array.from(doc.querySelectorAll('table.table-information, table.table-infomation, table'));
    for (const tbl of candidates) {
      const firstRow = tbl.querySelector('tr');
      if (!firstRow) continue;
      const header = cleanText(firstRow).toLowerCase();
      if (headerKeywords.every((kw) => header.includes(kw))) return tbl;
    }
    return null;
  }

  function parseComboListDoc(doc, baseUrl) {
    const tbl = findDataTable(doc, ['combo id', 'combo name']);
    if (!tbl) return [];
    const curId = extractCurId(baseUrl);
    const items = [];
    for (const tr of Array.from(tbl.querySelectorAll('tr')).slice(1)) {
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 2) continue;
      const comboId = cleanText(tds[0]);
      const link = tds[1].querySelector('a');
      const fullName = cleanText(link || tds[1]);
      const detailUrl = absUrl(link?.getAttribute('href'), baseUrl);
      if (!comboId || !detailUrl) continue;
      const colonIdx = fullName.indexOf(':');
      const comboCode = colonIdx > 0 ? fullName.slice(0, colonIdx).trim() : fullName.split(/\s+/)[0];
      const comboName = colonIdx > 0 ? fullName.slice(colonIdx + 1).trim() : fullName;
      items.push({ curId, comboId, comboCode, comboName, fullName, detailUrl });
    }
    return items;
  }

  function parseComboDetailDoc(doc, pageUrl) {
    const curId = extractCurId(pageUrl);
    const idMatch = /\/Compo\/Detail\/(\d+)/i.exec(pageUrl || '');
    const comboId = idMatch ? idMatch[1] : '';

    let comboFullName = '';
    let note = '';
    const firstTable = doc.querySelector('table');
    if (firstTable) {
      for (const tr of Array.from(firstTable.querySelectorAll('tr'))) {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        if (cells.length >= 2) {
          const k = cleanText(cells[0]).replace(/:$/, '').toLowerCase();
          if (k.includes('combo name')) comboFullName = cleanText(cells[1]);
          else if (k === 'note') note = cleanText(cells[1]);
        }
      }
    }

    const colonIdx = comboFullName.indexOf(':');
    const comboCode = colonIdx > 0 ? comboFullName.slice(0, colonIdx).trim() : comboFullName.split(/\s+/)[0] || '';
    const comboName = colonIdx > 0 ? comboFullName.slice(colonIdx + 1).trim() : comboFullName;

    const tbl = findDataTable(doc, ['subject code', 'subject name']);
    const subjects = [];
    if (tbl) {
      for (const tr of Array.from(tbl.querySelectorAll('tr')).slice(1)) {
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length < 3) continue;
        const subjectId = cleanText(tds[0]);
        const code = cleanText(tds[1]);
        const rawName = cleanText(tds[2]);
        if (!code) continue;
        const term = parseSemester(cleanText(tds[3]), 5);
        const subNote = tds.length >= 5 ? cleanText(tds[4]) : '';
        const syllabusListUrl = curId
          ? `https://flm.fpt.edu.vn/gui/role/guest/Syllabuses?subCode=${encodeURIComponent(code)}&curriculumID=${curId}`
          : '';
        subjects.push({
          subjectId,
          code,
          name: cleanEnglishCourseName(rawName),
          rawName,
          term,
          note: subNote,
          syllabusListUrl,
        });
      }
    }
    return { curId, comboId, comboCode, comboName, fullName: comboFullName, note, detailUrl: pageUrl, subjects };
  }

  function parseElectiveListDoc(doc, baseUrl) {
    const tbl = findDataTable(doc, ['elective id', 'elective name']);
    if (!tbl) return [];
    const curId = extractCurId(baseUrl);
    const items = [];
    for (const tr of Array.from(tbl.querySelectorAll('tr')).slice(1)) {
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 3) continue;
      const electiveId = cleanText(tds[0]);
      const link = tds[1].querySelector('a') || tds[2].querySelector('a');
      const electiveName = cleanText(tds[1]);
      const subjectCell = cleanText(tds[2]);
      const detailUrl = absUrl(link?.getAttribute('href'), baseUrl);
      if (!electiveId || !detailUrl) continue;
      const [groupCode, groupName] = subjectCell.split('--').map((s) => s.trim());
      items.push({
        curId,
        electiveId,
        electiveName,
        groupCode: groupCode || electiveName,
        groupName: groupName || subjectCell,
        detailUrl,
      });
    }
    return items;
  }

  function parseElectiveDetailDoc(doc, pageUrl) {
    const curId = extractCurId(pageUrl);
    const idMatch = /\/Elective\/Detail\/(\d+)/i.exec(pageUrl || '');
    const electiveId = idMatch ? idMatch[1] : '';

    let electiveSubject = '';
    let electiveName = '';
    let note = '';
    const firstTable = doc.querySelector('table');
    if (firstTable) {
      for (const tr of Array.from(firstTable.querySelectorAll('tr'))) {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        if (cells.length >= 2) {
          const k = cleanText(cells[0]).replace(/:$/, '').toLowerCase();
          if (k.includes('elective subject')) electiveSubject = cleanText(cells[1]);
          else if (k === 'name') electiveName = cleanText(cells[1]);
          else if (k === 'note') note = cleanText(cells[1]);
        }
      }
    }
    const [groupCode, groupName] = electiveSubject.split('--').map((s) => s.trim());

    const tbl = findDataTable(doc, ['subject code', 'subject name']);
    const subjects = [];
    if (tbl) {
      for (const tr of Array.from(tbl.querySelectorAll('tr')).slice(1)) {
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length < 3) continue;
        const subjectId = cleanText(tds[0]);
        const code = cleanText(tds[1]);
        const rawName = cleanText(tds[2]);
        if (!code) continue;
        const subNote = tds.length >= 4 ? cleanText(tds[3]) : '';
        const syllabusListUrl = curId
          ? `https://flm.fpt.edu.vn/gui/role/guest/Syllabuses?subCode=${encodeURIComponent(code)}&curriculumID=${curId}`
          : '';
        subjects.push({
          subjectId,
          code,
          name: cleanEnglishCourseName(rawName),
          rawName,
          note: subNote,
          syllabusListUrl,
        });
      }
    }
    return {
      curId,
      electiveId,
      groupCode: groupCode || electiveName,
      groupName: groupName || electiveSubject,
      electiveName,
      note,
      detailUrl: pageUrl,
      subjects,
    };
  }

  function parsePoPloDoc(doc, pageUrl) {
    const curId = extractCurId(pageUrl);
    const pos = [];
    const plos = [];
    const poPloMap = [];

    const extractIdNameDesc = (headerRow, tr) => {
      const hCells = Array.from(headerRow.querySelectorAll('th, td')).map((c) => cleanText(c).toLowerCase());
      const raw = Array.from(tr.querySelectorAll('td')).map(cleanText);
      const offset = (hCells.length >= 4 && hCells[0] === '') || (raw.length >= 4 && raw[0] === '') ? 1 : 0;
      const id = raw[offset] || '';
      const name = raw[offset + 1] || '';
      const description = raw[offset + 2] || '';
      return id || name ? { id, name, description } : null;
    };

    for (const tbl of Array.from(doc.querySelectorAll('table'))) {
      const rows = Array.from(tbl.querySelectorAll('tr'));
      if (rows.length < 2) continue;
      const head = cleanText(rows[0]).toLowerCase();
      if (head.includes('po name') && head.includes('po description')) {
        for (const tr of rows.slice(1)) {
          const item = extractIdNameDesc(rows[0], tr);
          if (item) pos.push(item);
        }
      } else if (head.includes('plo name') && head.includes('plo description')) {
        for (const tr of rows.slice(1)) {
          const item = extractIdNameDesc(rows[0], tr);
          if (item) plos.push(item);
        }
      } else if (tbl.classList.contains('plo')) {
        const headerRow = rows.find((r) => cleanText(r).toLowerCase().includes('plo(s)'));
        if (!headerRow) continue;
        const poHeaders = Array.from(headerRow.querySelectorAll('th, td')).slice(1).map(cleanText);
        const startIdx = rows.indexOf(headerRow) + 1;
        for (const tr of rows.slice(startIdx)) {
          const cells = Array.from(tr.querySelectorAll('th, td')).map(cleanText);
          if (cells.length < 2 || !cells[0]) continue;
          const mappedPos = [];
          for (let i = 1; i < cells.length; i++) {
            if (cells[i] && poHeaders[i - 1]) mappedPos.push(poHeaders[i - 1]);
          }
          if (mappedPos.length > 0) poPloMap.push({ plo: cells[0], pos: mappedPos });
        }
      }
    }
    return { curId, pos, plos, poPloMap };
  }

  function parsePloMappingDoc(doc, pageUrl) {
    const curId = extractCurId(pageUrl);
    const tbl = doc.querySelector('table.plo');
    if (!tbl) return { curId, mappings: [] };
    const rows = Array.from(tbl.querySelectorAll('tr'));
    const headerRow = rows.find((r) => cleanText(r).toLowerCase().includes('subject code'));
    if (!headerRow) return { curId, mappings: [] };

    // Normalize FLM typos like POL13 -> PLO13
    const ploHeaders = Array.from(headerRow.querySelectorAll('th, td'))
      .slice(1)
      .map((c) => cleanText(c).replace(/^POL(\d+)/i, 'PLO$1'));

    const mappings = [];
    let currentBlock = '';
    for (const tr of rows.slice(rows.indexOf(headerRow) + 1)) {
      const cells = Array.from(tr.querySelectorAll('th, td'));
      if (cells.length === 1) {
        const block = cleanText(cells[0]);
        if (block) currentBlock = block;
        continue;
      }
      if (cells.length < 2) continue;
      const subjectCode = cleanText(cells[0]);
      if (!subjectCode) continue;
      const matchedPlos = [];
      for (let i = 1; i < cells.length; i++) {
        if (cleanText(cells[i]) && ploHeaders[i - 1]) matchedPlos.push(ploHeaders[i - 1]);
      }
      mappings.push({ curId, subjectCode, knowledgeBlock: currentBlock, plos: matchedPlos });
    }
    return { curId, mappings };
  }

  function isCellChecked(cell) {
    if (!cell) return false;
    const cb = cell.querySelector('input[type="checkbox"]');
    if (cb) return cb.checked || cb.hasAttribute('checked');
    const txt = cleanText(cell).toLowerCase();
    return txt === 'true' || txt === 'yes' || txt === '✓';
  }

  function parseSyllabusesAllDoc(doc, baseUrl) {
    let semester = null;
    const firstTable = doc.querySelector('table');
    if (firstTable) {
      for (const tr of Array.from(firstTable.querySelectorAll('tr'))) {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        if (cells.length >= 2 && cleanText(cells[0]).toLowerCase().startsWith('semester')) {
          const parsedSem = parseSemester(cleanText(cells[1]), null);
          if (parsedSem !== null) semester = parsedSem;
        }
      }
    }

    const links = Array.from(doc.querySelectorAll('a[href*="syllabusdetails" i]'));
    if (links.length === 0) return { semester, items: [] };

    const byCode = new Map();
    for (const a of links) {
      const tr = a.closest('tr');
      const tds = tr ? Array.from(tr.querySelectorAll('td')) : [];
      const subjectCode = tds.length >= 1 ? cleanText(tds[0]) : '';
      const syllabusName = cleanText(a);
      const isActive = tds.length >= 3 ? isCellChecked(tds[2]) : true;
      const isApproved = tds.length >= 4 ? isCellChecked(tds[3]) : true;
      const decisionNo = tds.length >= 5 ? cleanText(tds[4]) : '';
      const entry = {
        subjectCode,
        syllabusName,
        name: cleanEnglishCourseName(syllabusName),
        detailUrl: absUrl(a.getAttribute('href'), baseUrl),
        isActive,
        isApproved,
        decisionNo,
      };
      const key = (subjectCode || entry.detailUrl).toUpperCase();
      if (!byCode.has(key)) byCode.set(key, []);
      byCode.get(key).push(entry);
    }

    const items = [];
    for (const group of byCode.values()) {
      const best =
        group.find((c) => c.isActive && c.isApproved) ||
        group.find((c) => c.isActive) ||
        group[0];
      if (best) items.push(best);
    }
    items.sort((a, b) => (a.subjectCode || '').localeCompare(b.subjectCode || ''));
    return { semester, items };
  }

  function parseSyllabusesDoc(doc, baseUrl) {
    const { items } = parseSyllabusesAllDoc(doc, baseUrl);
    return items[0] || null;
  }

  function parseSyllabusDetailsDoc(doc, pageUrl) {
    const table = doc.querySelector('#table-detail');
    if (!table) return null;
    const map = {};
    for (const tr of Array.from(table.querySelectorAll('tr'))) {
      const cells = Array.from(tr.querySelectorAll('th, td'));
      if (cells.length >= 2) {
        map[cleanText(cells[0]).replace(/:$/, '').toLowerCase()] = cleanText(cells[1]);
      }
    }
    const code = map['subject code'] || '';
    if (!code) return null;
    const rawName = map['syllabus name'] || '';
    const name = map['course name english'] || cleanEnglishCourseName(rawName);
    const credits = normalizeCredits(map['nocredit']);
    const isActive = (map['isactive'] || 'true').toLowerCase() !== 'false';
    const isApproved = (map['isapproved'] || 'true').toLowerCase() !== 'false';
    const rawPrerequisites = map['pre-requisite'] || '';
    const prerequisites = normalizePrerequisites(rawPrerequisites);

    const clos = [];
    const loTable = doc.querySelector('#gvLO');
    if (loTable) {
      for (const tr of Array.from(loTable.querySelectorAll('tr')).slice(1)) {
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length >= 3) {
          clos.push({ no: cleanText(tds[0]), name: cleanText(tds[1]), details: cleanText(tds[2]) });
        }
      }
    }

    const assessments = [];
    const asTable = doc.querySelector('#gvAssessment');
    if (asTable) {
      for (const tr of Array.from(asTable.querySelectorAll('tr')).slice(1)) {
        const tds = Array.from(tr.querySelectorAll('td'));
        if (tds.length >= 5) {
          assessments.push({
            no: cleanText(tds[0]),
            category: cleanText(tds[1]),
            type: cleanText(tds[2]),
            part: cleanText(tds[3]),
            weight: cleanText(tds[4]),
            completionCriteria: cleanText(tds[5]),
            duration: cleanText(tds[6]),
            clo: cleanText(tds[7]),
            questionType: cleanText(tds[8]),
            noQuestion: cleanText(tds[9]),
            knowledgeAndSkill: cleanText(tds[10]),
            gradingGuide: cleanText(tds[11]),
            note: cleanText(tds[12]),
          });
        }
      }
    }

    return {
      syllabusId: map['syllabus id'] || '',
      code,
      name,
      rawName,
      credits,
      category: inferCategory(code, 1),
      status: isActive ? 'ACTIVE' : 'INACTIVE',
      isActive,
      isApproved,
      materialLink: pageUrl,
      prerequisites,
      rawPrerequisites,
      degreeLevel: map['degree level'] || '',
      timeAllocation: map['time allocation'] || '',
      learningTeachingMethod: map['learning-teaching method'] || '',
      description: map['description'] || '',
      studentTasks: map['studenttasks'] || '',
      tools: map['tools'] || '',
      scoringScale: map['scoring scale'] || '',
      minAvgMarkToPass: map['minavgmarktopass'] || '',
      decisionNo: map['decisionno mm/dd/yyyy'] || map['decisionno'] || '',
      approvedDate: map['approveddate'] || '',
      clos,
      assessments,
      enriched: true,
    };
  }

  root.FAAPS_FLM_PARSER = {
    extractCurId,
    extractAllCohorts,
    extractMajorCode,
    cleanMajorName,
    parseSemester,
    detectPageType,
    parseCurriculumMeta,
    parseListCurriculumDoc,
    parseCurriculumDetailsDoc,
    parseComboListDoc,
    parseComboDetailDoc,
    parseElectiveListDoc,
    parseElectiveDetailDoc,
    parsePoPloDoc,
    parsePloMappingDoc,
    parseSyllabusesAllDoc,
    parseSyllabusesDoc,
    parseSyllabusDetailsDoc,
    normalizePrerequisites,
  };
})(globalThis);
