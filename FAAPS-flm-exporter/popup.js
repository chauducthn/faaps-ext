import { buildXlsx, buildMultiSheetXlsx } from './xlsx.js';

const STORAGE_KEY = 'faaps_flm_pool_v2';
const EMPTY_POOL = {
  majors: {},
  cohorts: {},
  courses: {},
  links: {},
  combos: {},
  electives: {},
  subjectGroups: {},
  poPlos: {},
  ploMappings: {},
  fetchedUrls: [],
  fetchedByOpts: {},
};

const $ = (id) => document.getElementById(id);
let activeTabId = null;
let lastScan = null;
let pool = structuredClone(EMPTY_POOL);
let busy = false;
let saveTimer = null;

function showToast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3000);
}

function getOptsSig(includeCombosElectives, includePoPlo) {
  return `${includeCombosElectives ? 1 : 0}:${includePoPlo ? 1 : 0}`;
}

function getKnownUrlsForOpts(includeCombosElectives, includePoPlo) {
  const reqCE = Boolean(includeCombosElectives);
  const reqPP = Boolean(includePoPlo);
  const known = new Set();
  const byOpts = pool.fetchedByOpts || {};
  for (const [sig, urls] of Object.entries(byOpts)) {
    const [ce, pp] = sig.split(':').map((x) => x === '1');
    if ((!reqCE || ce) && (!reqPP || pp)) {
      for (const u of urls || []) known.add(u);
    }
  }
  return Array.from(known);
}

function markCompletedUrls(urls, includeCombosElectives, includePoPlo) {
  if (!Array.isArray(urls) || urls.length === 0) return;
  if (!pool.fetchedByOpts || typeof pool.fetchedByOpts !== 'object') pool.fetchedByOpts = {};
  const sig = getOptsSig(includeCombosElectives, includePoPlo);
  const set = new Set(pool.fetchedByOpts[sig] || []);
  for (const u of urls) {
    if (u) set.add(u);
  }
  pool.fetchedByOpts[sig] = Array.from(set);
}

async function loadPool() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  pool = { ...structuredClone(EMPTY_POOL), ...(res[STORAGE_KEY] || {}) };
  if (!pool.fetchedByOpts || typeof pool.fetchedByOpts !== 'object') pool.fetchedByOpts = {};
}

function updateStatsOnly() {
  $('statMajors').textContent = String(Object.keys(pool.majors).length);
  $('statCohorts').textContent = String(Object.keys(pool.cohorts).length);
  $('statCourses').textContent = String(Object.keys(pool.courses).length);
  $('statLinks').textContent = String(Object.keys(pool.links).length);
  $('statCombos').textContent = String(Object.keys(pool.combos).length);
  $('statElectives').textContent = String(Object.keys(pool.electives).length);

  const unenriched = Object.values(pool.courses).filter(
    (c) => !c.enriched && (c.directSyllabusUrl || c.syllabusListUrl)
  ).length;
  const totalCourses = Object.keys(pool.courses).length;
  $('enrichBar').classList.toggle('hidden', totalCourses === 0);
  $('enrichMeta').textContent = unenriched > 0
    ? `${unenriched} of ${totalCourses} course(s) pending Syllabus enrichment`
    : `All ${totalCourses} course(s) enriched`;
  $('btnEnrichSyllabuses').disabled = busy || unenriched === 0;
}

function scheduleSavePool() {
  updateStatsOnly();
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    chrome.storage.local.set({ [STORAGE_KEY]: pool }).catch((err) => {
      console.error('[FAAPS FLM] Failed to save pool:', err);
      showToast(`Storage warning: ${err?.message || 'failed to persist pool'}`);
    });
  }, 2500);
}

async function savePool() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: pool });
  } catch (err) {
    console.error('[FAAPS FLM] Failed to save pool:', err);
    showToast(`Storage error: ${err?.message || 'failed to persist pool'}`);
  }
  renderPoolAndExports();
}

function mergeCurriculumMeta(meta) {
  if (!meta?.majorCode || !meta?.majorName) return;
  const majorKey = `${meta.majorCode}::${meta.majorName.toLowerCase()}`;
  pool.majors[majorKey] = {
    majorCode: meta.majorCode,
    majorName: meta.majorName,
    totalCredits: meta.totalCredits || 145,
    durationYears: meta.durationYears || 4,
    status: meta.majorStatus || 'ACTIVE',
  };

  const cohortList = Array.isArray(meta.cohorts) && meta.cohorts.length > 0
    ? meta.cohorts
    : (meta.cohort ? [meta.cohort] : []);

  const incomingId = Number(meta.curId) || 0;
  for (const co of cohortList) {
    const num = Number(co.slice(1));
    const nowYear = new Date().getFullYear();
    const startYear = Number.isFinite(num) ? 2004 + num : nowYear;
    const endYear = Math.max(startYear + 5, nowYear + 1);
    const cohortKey = `${majorKey}::${co}`;
    const prevCohort = pool.cohorts[cohortKey];
    const prevId = Number(prevCohort?.curId) || 0;
    if (prevCohort && prevId > incomingId) continue;
    pool.cohorts[cohortKey] = {
      majorCode: meta.majorCode,
      majorName: meta.majorName,
      curriculumCode: meta.curriculumCode || '',
      curId: meta.curId || '',
      decisionNo: meta.decisionNo || '',
      description: meta.description || '',
      totalCredits: meta.totalCredits || 145,
      durationYears: meta.durationYears || 4,
      majorStatus: meta.majorStatus || 'ACTIVE',
      cohort: co,
      startSemester: `FA${startYear}`,
      endSemester: `FA${endYear}`,
      cohortStatus: meta.cohortStatus || 'ACTIVE',
      isCurrent: meta.isCurrent || 'NO',
    };
  }
}

function mergeCourse(c) {
  if (!c?.code) return;
  const key = c.code.toUpperCase();
  const prev = pool.courses[key];

  // 1. Existing enriched course is never downgraded by non-enriched updates.
  if (prev?.enriched && !c.enriched) {
    if (!prev.syllabusListUrl && c.syllabusListUrl) prev.syllabusListUrl = c.syllabusListUrl;
    if (!prev.directSyllabusUrl && c.directSyllabusUrl) prev.directSyllabusUrl = c.directSyllabusUrl;
    if (!prev.parentGroupCode && c.parentGroupCode) prev.parentGroupCode = c.parentGroupCode;
    return;
  }

  // 2. Real CurriculumDetails course is never clobbered by a Combo/Elective/SubjectGroup stub.
  if (prev && !prev.isStub && c.isStub && !c.enriched) {
    if (!prev.syllabusListUrl && c.syllabusListUrl) prev.syllabusListUrl = c.syllabusListUrl;
    if (!prev.directSyllabusUrl && c.directSyllabusUrl) prev.directSyllabusUrl = c.directSyllabusUrl;
    if (!prev.parentGroupCode && c.parentGroupCode) prev.parentGroupCode = c.parentGroupCode;
    if (!prev.materialLink && c.materialLink) prev.materialLink = c.materialLink;
    return;
  }

  // 3. Merging stub into stub: keep any non-empty URLs/metadata.
  if (prev?.isStub && c.isStub && !c.enriched) {
    pool.courses[key] = {
      ...prev,
      ...c,
      name: c.name || prev.name,
      rawName: c.rawName || prev.rawName,
      materialLink: c.materialLink || prev.materialLink || '',
      syllabusListUrl: c.syllabusListUrl || prev.syllabusListUrl || '',
      directSyllabusUrl: c.directSyllabusUrl || prev.directSyllabusUrl || '',
      parentGroupCode: c.parentGroupCode || prev.parentGroupCode || '',
      isStub: true,
    };
    return;
  }

  // 4. Real CurriculumDetails or enriched SyllabusDetails arriving (overrides any stub or updates real course).
  const preserveFromPrev = !c.enriched && prev && !prev.isStub;
  const knownGroup = pool.subjectGroups[key];
  const isKnownPlaceholder = !c.enriched && Boolean(knownGroup?.children?.length > 0);
  pool.courses[key] = {
    ...(prev || {}),
    ...c,
    name: c.name || (preserveFromPrev ? prev.name : '') || '',
    rawName: c.rawName || (preserveFromPrev ? prev.rawName : '') || '',
    materialLink: c.materialLink || (preserveFromPrev ? prev.materialLink : '') || '',
    prerequisites: c.prerequisites || (preserveFromPrev ? prev.prerequisites : '') || '',
    rawPrerequisites: c.rawPrerequisites || (preserveFromPrev ? prev.rawPrerequisites : '') || '',
    isStub: Boolean(c.isStub && !c.enriched),
    syllabusListUrl: c.syllabusListUrl || prev?.syllabusListUrl || '',
    directSyllabusUrl: c.directSyllabusUrl || prev?.directSyllabusUrl || '',
    parentGroupCode: c.parentGroupCode || prev?.parentGroupCode || '',
    term: c.term !== undefined && c.term !== null ? c.term : (prev?.term ?? 1),
    ...(isKnownPlaceholder ? {
      isGroupPlaceholder: true,
      childCodes: knownGroup.children.map((ch) => ch.code),
      enriched: true,
    } : {}),
  };
}

function mergeCurriculumDetail(detail) {
  if (!detail?.meta) return;
  const { majorCode, majorName } = detail.meta;
  const cohortList = Array.isArray(detail.meta.cohorts) && detail.meta.cohorts.length > 0
    ? detail.meta.cohorts
    : (detail.meta.cohort ? [detail.meta.cohort] : []);
  const incomingId = Number(detail.meta.curId) || 0;

  // Record previous curIds per cohort before mergeCurriculumMeta updates them.
  const majorKey = majorCode && majorName ? `${majorCode}::${majorName.toLowerCase()}` : '';
  const activeCohorts = [];
  if (majorKey) {
    for (const cohort of cohortList) {
      const cohortKey = `${majorKey}::${cohort}`;
      const prevId = Number(pool.cohorts[cohortKey]?.curId) || 0;
      if (prevId > incomingId) continue; // Older curriculum revision must not pollute newer cohort links.
      if (prevId > 0 && incomingId > prevId) {
        // Newer revision supersedes older revision's links for this (major, cohort).
        const prefix = `${majorKey}::${cohort}::`;
        for (const lk of Object.keys(pool.links)) {
          if (lk.startsWith(prefix)) delete pool.links[lk];
        }
      }
      activeCohorts.push(cohort);
    }
  }

  mergeCurriculumMeta(detail.meta);

  for (const c of detail.courses || []) {
    mergeCourse({ ...c, isStub: false });
    if (majorCode) {
      for (const cohort of activeCohorts) {
        const linkKey = `${majorCode}::${majorName.toLowerCase()}::${cohort}::${c.code.toUpperCase()}`;
        pool.links[linkKey] = {
          majorCode,
          majorName,
          cohort,
          courseCode: c.code,
          courseCredits: c.credits,
          term: c.term,
        };
      }
    }
  }
}

function mergeCombo(combo) {
  if (!combo?.comboId && !combo?.comboCode) return;
  const key = combo.comboId || combo.comboCode;
  const prev = pool.combos[key];
  const curIds = Array.from(new Set([...(prev?.curriculumIds || []), ...(combo.curriculumIds || [])]));
  const curCodes = Array.from(new Set([...(prev?.curriculumCodes || []), ...(combo.curriculumCodes || [])]));
  const subMap = new Map();
  for (const s of prev?.subjects || []) {
    if (s?.code) subMap.set(s.code.toUpperCase(), s);
  }
  for (const s of combo.subjects || []) {
    if (s?.code) subMap.set(s.code.toUpperCase(), { ...(subMap.get(s.code.toUpperCase()) || {}), ...s });
  }
  const subjects = Array.from(subMap.values());
  pool.combos[key] = {
    ...(prev || {}),
    ...combo,
    curriculumIds: curIds,
    curriculumCodes: curCodes,
    subjects,
  };
  for (const s of subjects) {
    mergeCourse({
      code: s.code,
      name: s.name,
      rawName: s.rawName,
      credits: 3,
      category: 'SPEC',
      status: 'ACTIVE',
      materialLink: s.syllabusListUrl || '',
      prerequisites: '',
      term: s.term,
      syllabusListUrl: s.syllabusListUrl || '',
      enriched: false,
      isStub: true,
    });
  }
}

function mergeElective(elective) {
  if (!elective?.electiveId && !elective?.groupCode) return;
  const key = elective.electiveId || elective.groupCode;
  const prev = pool.electives[key];
  const curIds = Array.from(new Set([...(prev?.curriculumIds || []), ...(elective.curriculumIds || [])]));
  const curCodes = Array.from(new Set([...(prev?.curriculumCodes || []), ...(elective.curriculumCodes || [])]));
  const subMap = new Map();
  for (const s of prev?.subjects || []) {
    if (s?.code) subMap.set(s.code.toUpperCase(), s);
  }
  for (const s of elective.subjects || []) {
    if (s?.code) subMap.set(s.code.toUpperCase(), { ...(subMap.get(s.code.toUpperCase()) || {}), ...s });
  }
  const subjects = Array.from(subMap.values());
  pool.electives[key] = {
    ...(prev || {}),
    ...elective,
    curriculumIds: curIds,
    curriculumCodes: curCodes,
    subjects,
  };
  for (const s of subjects) {
    mergeCourse({
      code: s.code,
      name: s.name,
      rawName: s.rawName,
      credits: 3,
      category: 'SPEC',
      status: 'ACTIVE',
      materialLink: s.syllabusListUrl || '',
      prerequisites: '',
      term: 0,
      syllabusListUrl: s.syllabusListUrl || '',
      enriched: false,
      isStub: true,
    });
  }
}

function mergeSubjectGroup(group) {
  if (!group?.parentCode) return;
  const key = group.parentCode.toUpperCase();
  const prev = pool.subjectGroups[key];
  const curCodes = Array.from(new Set([...(prev?.curriculumCodes || []), ...(group.curriculumCodes || [])]));
  const childMap = new Map();
  for (const ch of [...(prev?.children || []), ...(group.children || [])]) {
    if (ch?.code) childMap.set(ch.code.toUpperCase(), { ...(childMap.get(ch.code.toUpperCase()) || {}), ...ch });
  }
  const children = Array.from(childMap.values()).sort((a, b) => a.code.localeCompare(b.code));
  pool.subjectGroups[key] = {
    parentCode: group.parentCode,
    parentName: group.parentName || prev?.parentName || '',
    term: group.term ?? prev?.term ?? 0,
    curriculumCodes: curCodes,
    children,
  };
  // Mark parent placeholder as expanded/enriched so Enrich all fetches children directly instead of double-fetching parent + children.
  if (children.length > 0 && pool.courses[key]) {
    pool.courses[key].isGroupPlaceholder = true;
    pool.courses[key].childCodes = children.map((ch) => ch.code);
    pool.courses[key].enriched = true;
  }
  for (const ch of children) {
    mergeCourse({
      code: ch.code,
      name: ch.name,
      rawName: ch.rawName,
      credits: ch.term === 0 ? 0 : 3,
      category: ch.term === 0 ? 'PREP' : 'CORE',
      status: 'ACTIVE',
      materialLink: ch.detailUrl || '',
      prerequisites: '',
      term: ch.term ?? group.term ?? 0,
      parentGroupCode: group.parentCode,
      directSyllabusUrl: ch.detailUrl || '',
      syllabusListUrl: '',
      enriched: false,
      isStub: true,
    });
  }
}

function mergePoPlo(data) {
  if (!data?.curId) return;
  pool.poPlos[data.curId] = data;
}

function mergePloMapping(data) {
  if (!data?.curId) return;
  pool.ploMappings[data.curId] = data;
  for (const m of data.mappings || []) {
    if (!m?.subjectCode || !m.knowledgeBlock) continue;
    const key = m.subjectCode.toUpperCase();
    const block = m.knowledgeBlock.split('_')[0].trim() || m.knowledgeBlock.trim();
    if (pool.courses[key] && !pool.courses[key].knowledgeBlock) {
      pool.courses[key].knowledgeBlock = block;
    }
  }
}

function setBanner(text, kind = 'muted') {
  const el = $('pageBanner');
  el.textContent = kind === 'ok' ? 'Ready' : 'Waiting';
  el.title = text;
  el.className = `status-pill status-${kind}`;
}

function setBusy(state, label = 'Working…', useDiscoverBar = false) {
  busy = state;
  $('progressWrap').classList.toggle('hidden', !state || useDiscoverBar);
  $('discoverProgressWrap').classList.toggle('hidden', !state || !useDiscoverBar);
  $('progressLabel').textContent = label;
  $('discoverProgressLabel').textContent = label;
  if (!state) {
    $('progressFill').style.width = '0%';
    $('discoverProgressFill').style.width = '0%';
  }
  for (const id of ['btnAutoDiscover', 'btnCaptureList', 'btnFetchCurriculums', 'btnEnrichSyllabuses', 'btnClear']) {
    const b = $(id);
    if (b) b.disabled = state;
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({ url, filename, saveAs: false }, () => {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
}

function buildComboRows() {
  const rows = [['Combo ID', 'Combo code', 'Combo name', 'Curriculums', 'Subject code', 'Subject name', 'Term', 'Note']];
  for (const cb of Object.values(pool.combos)) {
    const curStr = (cb.curriculumCodes || []).join(', ');
    if (!cb.subjects || cb.subjects.length === 0) {
      rows.push([cb.comboId, cb.comboCode, cb.comboName, curStr, '', '', '', cb.note || '']);
    } else {
      for (const s of cb.subjects) {
        rows.push([cb.comboId, cb.comboCode, cb.comboName, curStr, s.code, s.name, s.term, s.note || '']);
      }
    }
  }
  return rows;
}

function buildElectiveRows() {
  const rows = [['Elective ID', 'Group code', 'Elective name', 'Curriculums', 'Subject code', 'Subject name', 'Note']];
  for (const el of Object.values(pool.electives)) {
    const curStr = (el.curriculumCodes || []).join(', ');
    if (!el.subjects || el.subjects.length === 0) {
      rows.push([el.electiveId, el.groupCode, el.electiveName, curStr, '', '', el.note || '']);
    } else {
      for (const s of el.subjects) {
        rows.push([el.electiveId, el.groupCode, el.electiveName, curStr, s.code, s.name, s.note || '']);
      }
    }
  }
  return rows;
}

function buildSubjectGroupRows() {
  const rows = [['Parent code', 'Parent name', 'Term', 'Curriculums', 'Child code', 'Child name', 'Syllabus URL', 'DecisionNo']];
  for (const g of Object.values(pool.subjectGroups)) {
    const curStr = (g.curriculumCodes || []).join(', ');
    for (const ch of g.children || []) {
      rows.push([g.parentCode, g.parentName, g.term, curStr, ch.code, ch.name, ch.detailUrl || '', ch.decisionNo || '']);
    }
  }
  return rows;
}

function buildPoPloRows() {
  const rows = [['Cur ID', 'Type', 'Code', 'Description']];
  for (const [curId, data] of Object.entries(pool.poPlos)) {
    for (const p of data.pos || []) rows.push([curId, 'PO', p.name, p.description]);
    for (const p of data.plos || []) rows.push([curId, 'PLO', p.name, p.description]);
  }
  return rows;
}

function buildPoPloMapRows() {
  const rows = [['Cur ID', 'PLO', 'POs']];
  for (const [curId, data] of Object.entries(pool.poPlos)) {
    for (const m of data.poPloMap || []) {
      rows.push([curId, m.plo, (m.pos || []).join(', ')]);
    }
  }
  return rows;
}

function buildPloMappingRows() {
  const rows = [['Cur ID', 'Subject code', 'Knowledge block', 'PLOs']];
  for (const [curId, data] of Object.entries(pool.ploMappings)) {
    for (const m of data.mappings || []) {
      rows.push([curId, m.subjectCode, m.knowledgeBlock || '', (m.plos || []).join(', ')]);
    }
  }
  return rows;
}

function buildCloRows() {
  const rows = [['Course code', 'Syllabus ID', 'CLO', 'Details']];
  for (const c of Object.values(pool.courses)) {
    for (const clo of c.clos || []) {
      rows.push([c.code, c.syllabusId || '', clo.name, clo.details]);
    }
  }
  return rows;
}

function buildAssessmentRows() {
  const rows = [[
    'Course code', 'Syllabus ID', 'No', 'Category', 'Type', 'Part', 'Weight',
    'Completion Criteria', 'Duration', 'CLO', 'Question Type', 'No Question',
    'Knowledge and Skill', 'Grading Guide', 'Note',
  ]];
  for (const c of Object.values(pool.courses)) {
    for (const a of c.assessments || []) {
      rows.push([
        c.code, c.syllabusId || '', a.no || '', a.category || '', a.type || '', a.part || '', a.weight || '',
        a.completionCriteria || '', a.duration || '', a.clo || '', a.questionType || '', a.noQuestion || '',
        a.knowledgeAndSkill || '', a.gradingGuide || '', a.note || '',
      ]);
    }
  }
  return rows;
}

function buildSyllabusMetaRows() {
  const rows = [[
    'Course code', 'Syllabus ID', 'Syllabus Name', 'English Name', 'Credits',
    'Degree Level', 'Time Allocation', 'Pre-Requisite (Raw)', 'Learning-Teaching Method',
    'Description', 'Student Tasks', 'Tools', 'Scoring Scale', 'Min Avg Mark To Pass',
    'IsActive', 'IsApproved', 'DecisionNo', 'ApprovedDate', 'Material Link',
  ]];
  for (const c of Object.values(pool.courses)) {
    if (!c.enriched || c.isGroupPlaceholder) continue;
    rows.push([
      c.code, c.syllabusId || '', c.rawName || '', c.name || '', c.credits,
      c.degreeLevel || '', c.timeAllocation || '', c.rawPrerequisites || '', c.learningTeachingMethod || '',
      c.description || '', c.studentTasks || '', c.tools || '', c.scoringScale || '', c.minAvgMarkToPass || '',
      c.isActive === false ? 'FALSE' : 'TRUE', c.isApproved === false ? 'FALSE' : 'TRUE',
      c.decisionNo || '', c.approvedDate || '', c.materialLink || '',
    ]);
  }
  return rows;
}

function buildExportSpecs() {
  const majors = Object.values(pool.majors);
  const cohorts = Object.values(pool.cohorts);
  const courses = Object.values(pool.courses);
  const links = Object.values(pool.links);
  const comboRows = buildComboRows();
  const electiveRows = buildElectiveRows();

  const formatObjectives = (c) => {
    const parts = [];
    if (c.studentTasks) parts.push(`Student Tasks:\n${c.studentTasks}`);
    if (c.learningTeachingMethod) parts.push(`Teaching Method: ${c.learningTeachingMethod}`);
    if (c.timeAllocation) parts.push(`Time Allocation: ${c.timeAllocation}`);
    if (c.tools) parts.push(`Tools:\n${c.tools}`);
    return parts.join('\n\n');
  };

  const formatClos = (c) =>
    (c.clos || [])
      .map((clo) => `${clo.name}: ${clo.details}`.trim())
      .filter(Boolean)
      .join('\n');

  const formatGrading = (c) => {
    const lines = [];
    if (c.minAvgMarkToPass || c.scoringScale) {
      const pass = c.minAvgMarkToPass || '5';
      const scale = c.scoringScale || '10';
      lines.push(`Pass criteria: Min Avg Mark >= ${pass} / ${scale}`);
    }
    for (const a of c.assessments || []) {
      const bits = [a.category || 'Assessment'];
      if (a.type) bits.push(`(${a.type}${a.part ? `, ${a.part} part${Number(a.part) > 1 ? 's' : ''}` : ''})`);
      let row = `• ${bits.join(' ')}: ${a.weight || '—'}`;
      const conds = [];
      if (a.completionCriteria) conds.push(`Criteria: ${a.completionCriteria}`);
      if (a.duration) conds.push(`Duration: ${a.duration}`);
      if (a.note) conds.push(a.note);
      if (conds.length > 0) row += ` | ${conds.join(' · ')}`;
      lines.push(row);
    }
    return lines.join('\n');
  };

  const blockByCode = new Map();
  for (const pm of Object.values(pool.ploMappings || {})) {
    for (const m of pm.mappings || []) {
      if (m?.subjectCode && m.knowledgeBlock && !blockByCode.has(m.subjectCode.toUpperCase())) {
        blockByCode.set(m.subjectCode.toUpperCase(), m.knowledgeBlock.split('_')[0].trim() || m.knowledgeBlock.trim());
      }
    }
  }

  // Prerequisites are rebuilt from the FLM text with the current rules, so a pool collected by an older
  // version still exports codes only, with "or" kept ("PRO192 or PRF192, MAE101").
  const prerequisitesOf = (c) => {
    const normalize = globalThis.FAAPS_FLM_PARSER?.normalizePrerequisites;
    return c.rawPrerequisites && normalize ? normalize(c.rawPrerequisites) : c.prerequisites || '';
  };
  const coursesSheetRows = () => [
    [
      'Course code', 'Course name', 'Credits', 'Category', 'Status', 'Material link', 'Prerequisites',
      'Knowledge block', 'Description', 'Objectives', 'Learning outcomes', 'Grading structure',
    ],
    ...courses.map((c) => [
      c.code, c.name, c.credits, c.category, c.status, c.materialLink || '', prerequisitesOf(c),
      c.knowledgeBlock || blockByCode.get(c.code.toUpperCase()) || '',
      c.description || '', formatObjectives(c), formatClos(c), formatGrading(c),
    ]),
  ];
  const majorsSheetRows = () => [
    ['Major code', 'Major name', 'Total credits', 'Duration (years)', 'Status'],
    ...majors.map((m) => [m.majorCode, m.majorName, m.totalCredits, m.durationYears, m.status]),
  ];
  const cohortsSheetRows = () => [
    ['Major code', 'Major name', 'Cohort', 'Start semester', 'End semester', 'Status', 'Is current'],
    ...cohorts.map((c) => [c.majorCode, c.majorName, c.cohort, c.startSemester, c.endSemester, c.cohortStatus, c.isCurrent]),
  ];
  const majorsCohortsSheetRows = () => [
    ['Major code', 'Major name', 'Total credits', 'Duration (years)', 'Major status', 'Cohort', 'Start semester', 'End semester', 'Cohort status', 'Is current'],
    ...cohorts.map((c) => [c.majorCode, c.majorName, c.totalCredits, c.durationYears, c.majorStatus, c.cohort, c.startSemester, c.endSemester, c.cohortStatus, c.isCurrent]),
  ];
  const curriculumSheetRows = () => [
    ['Major code', 'Major name', 'Total credits', 'Duration (years)', 'Major status', 'Cohort', 'Start semester', 'End semester', 'Cohort status', 'Is current', 'Course code', 'Course credits', 'Term'],
    ...links.map((l) => {
      const cKey = `${l.majorCode}::${l.majorName.toLowerCase()}::${l.cohort}`;
      const co = pool.cohorts[cKey] || { totalCredits: 145, durationYears: 4, majorStatus: 'ACTIVE', startSemester: 'FA2025', endSemester: 'FA2030', cohortStatus: 'ACTIVE', isCurrent: 'NO' };
      return [l.majorCode, l.majorName, co.totalCredits, co.durationYears, co.majorStatus, l.cohort, co.startSemester, co.endSemester, co.cohortStatus, co.isCurrent, l.courseCode, l.courseCredits, l.term];
    }),
  ];

  const hasCurriculum = links.length > 0;
  const structureCount = (hasCurriculum ? links.length : cohorts.length) + Math.max(0, comboRows.length - 1) + Math.max(0, electiveRows.length - 1);

  // Courses never opened on their SyllabusDetails page only carry the curriculum table's prerequisite column,
  // which FLM often leaves empty (combo and elective courses such as DCD301 in particular).
  const notEnriched = Object.values(pool.courses).filter(
    (c) => !c.enriched && !c.isGroupPlaceholder && (c.directSyllabusUrl || c.syllabusListUrl),
  ).length;

  return [
    {
      id: 'courses',
      title: '1. Courses (.xlsx)',
      subtitle: courses.length > 0
        ? `${courses.length.toLocaleString()} courses${notEnriched > 0 ? ` · ${notEnriched.toLocaleString()} not enriched` : ''}`
        : 'No courses yet',
      warning: notEnriched > 0
        ? `${notEnriched.toLocaleString()} course(s) were not enriched from Syllabus, so their prerequisites `
          + 'may be missing (FLM leaves many empty on the curriculum page). Run "Enrich courses from Syllabus", '
          + 'then export again.'
        : '',
      count: courses.length,
      ready: courses.length > 0,
      missing: 'Run Auto-collect first',
      filename: 'faaps-courses.xlsx',
      exportFn: () => buildXlsx(coursesSheetRows(), {
        sheetName: 'Courses',
        widths: [14, 38, 10, 12, 12, 46, 22, 28, 48, 42, 46, 52],
      }),
    },
    {
      id: 'majors_cohorts_all',
      title: '2. Majors & Cohorts (.xlsx)',
      subtitle: structureCount > 0
        ? `${majors.length} majors · ${cohorts.length} cohorts · ${Object.keys(pool.combos).length} combos`
        : 'No data yet',
      count: structureCount,
      ready: cohorts.length > 0 || majors.length > 0 || comboRows.length > 1 || electiveRows.length > 1,
      missing: 'Run Auto-collect first',
      filename: 'faaps-majors-cohorts-curriculum.xlsx',
      exportFn: () => {
        const sheets = [];
        if (hasCurriculum) {
          sheets.push({ sheetName: 'Curriculum', rows: curriculumSheetRows(), widths: [14, 28, 14, 16, 14, 10, 16, 16, 14, 12, 14, 15, 8] });
        } else if (cohorts.length > 0) {
          sheets.push({ sheetName: 'Majors_Cohorts', rows: majorsCohortsSheetRows(), widths: [14, 28, 14, 16, 14, 10, 16, 16, 14, 12] });
        } else if (majors.length > 0) {
          sheets.push({ sheetName: 'Majors', rows: majorsSheetRows(), widths: [14, 30, 15, 18, 12] });
        }
        if (comboRows.length > 1) sheets.push({ sheetName: 'Combos', rows: comboRows, widths: [10, 14, 36, 24, 14, 36, 8, 20] });
        if (electiveRows.length > 1) sheets.push({ sheetName: 'Electives', rows: electiveRows, widths: [10, 16, 28, 24, 14, 36, 20] });
        return buildMultiSheetXlsx(sheets);
      },
    },
  ];
}

function renderPoolAndExports() {
  updateStatsOnly();
  const list = $('exportList');
  list.innerHTML = '';

  const grid = document.createElement('div');
  grid.className = 'export-primary-grid';
  for (const spec of buildExportSpecs()) {
    const btn = document.createElement('button');
    btn.className = `export-primary-btn ${spec.id === 'courses' ? 'btn-outline' : 'btn-primary'}`;
    btn.disabled = !spec.ready || busy;
    btn.title = spec.ready ? `Export ${spec.filename}` : spec.missing;
    btn.innerHTML = `<strong>${spec.title}</strong><span>${spec.subtitle}</span>`;
    btn.addEventListener('click', () => {
      triggerDownload(spec.exportFn(), spec.filename);
      showToast(`Exported ${spec.filename}`);
      if (spec.warning) setBanner(spec.warning, 'warn');
    });
    grid.append(btn);
  }
  list.append(grid);
}

function buildCohortKeywords() {
  const fromRaw = ($('cohortFrom').value || '').trim();
  const toRaw = ($('cohortTo').value || '').trim();
  if (!fromRaw && !toRaw) {
    return { error: 'Enter cohort numbers (e.g. 15 → 23).' };
  }
  const start = Number(fromRaw || toRaw);
  const end = Number(toRaw || fromRaw);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1 || start > 99 || end > 99) {
    return { error: 'Cohort numbers must be between 1 and 99 (e.g. 15 → 23).' };
  }
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const keywords = [];
  for (let k = lo; k <= hi; k++) {
    keywords.push(`K${String(k).padStart(2, '0')}`);
  }
  return { keywords, majorFilters: [] };
}

function getFilteredListItems() {
  const q = ($('filterInput').value || '').trim().toLowerCase();
  const limit = Number($('limitSelect').value || 0);
  const all = lastScan?.listItems || [];
  const filtered = q ? all.filter((i) => `${i.curriculumCode} ${i.majorCode} ${i.majorName} ${i.cohort}`.toLowerCase().includes(q)) : all;
  return limit > 0 ? filtered.slice(0, limit) : filtered;
}

async function init() {
  await loadPool();
  renderPoolAndExports();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  $('btnAutoDiscover').disabled = true;
  if (!tab?.url || !tab.url.startsWith('https://flm.fpt.edu.vn/')) {
    setBanner('Open an flm.fpt.edu.vn page to detect and scrape data.', 'muted');
    return;
  }

  try {
    lastScan = await chrome.tabs.sendMessage(activeTabId, { type: 'SCAN_PAGE' });
  } catch {
    setBanner('Reload (F5) this FLM tab once so the extension can read the page.', 'warn');
    return;
  }

  if (lastScan.pageType === 'captcha') {
    setBanner('CAPTCHA detected — complete it in Chrome, then reopen this popup.', 'warn');
    return;
  }
  $('btnAutoDiscover').disabled = false;

  if (lastScan.pageType === 'list') {
    const count = lastScan.listItems.length;
    setBanner(`Detected ListCurriculum (${count} curriculums on page).`, 'ok');
    $('actionCard').classList.remove('hidden');
    $('listControls').classList.remove('hidden');
    $('actionTitle').textContent = 'ListCurriculum Collector';
    $('actionMeta').textContent = `${count} found`;
  } else if (lastScan.pageType === 'curriculum' && lastScan.curriculum) {
    mergeCurriculumDetail(lastScan.curriculum);
    if (lastScan.curriculum.meta?.detailUrl) {
      markCompletedUrls([lastScan.curriculum.meta.detailUrl], false, false);
    }
    await savePool();
    const { meta, courses } = lastScan.curriculum;
    setBanner(`Captured ${meta.curriculumCode} (${courses.length} courses) into pool.`, 'ok');
    $('actionCard').classList.remove('hidden');
    $('curriculumControls').classList.remove('hidden');
    $('actionTitle').textContent = meta.curriculumCode || 'CurriculumDetails';
    $('actionMeta').textContent = `${courses.length} courses`;
  } else if (lastScan.pageType === 'syllabus_detail' && lastScan.syllabus) {
    mergeCourse(lastScan.syllabus);
    await savePool();
    setBanner(`Captured SyllabusDetails for ${lastScan.syllabus.code} (${lastScan.syllabus.clos.length} CLOs).`, 'ok');
  } else if (lastScan.pageType === 'combo_detail' && lastScan.combo) {
    mergeCombo(lastScan.combo);
    await savePool();
    setBanner(`Captured Combo ${lastScan.combo.comboCode} (${lastScan.combo.subjects.length} subjects).`, 'ok');
  } else if (lastScan.pageType === 'elective_detail' && lastScan.elective) {
    mergeElective(lastScan.elective);
    await savePool();
    setBanner(`Captured Elective ${lastScan.elective.groupCode} (${lastScan.elective.subjects.length} subjects).`, 'ok');
  } else if (lastScan.pageType === 'po_plo' && lastScan.poPlo) {
    mergePoPlo(lastScan.poPlo);
    await savePool();
    setBanner(`Captured ${lastScan.poPlo.pos.length} POs & ${lastScan.poPlo.plos.length} PLOs.`, 'ok');
  } else if (lastScan.pageType === 'plo_mapping' && lastScan.ploMapping) {
    mergePloMapping(lastScan.ploMapping);
    await savePool();
    setBanner(`Captured PLO mapping (${lastScan.ploMapping.mappings.length} subjects).`, 'ok');
  } else if (lastScan.pageType === 'syllabuses' && lastScan.syllabuses?.items?.length > 0) {
    const { parentCode, semester, items } = lastScan.syllabuses;
    const term = semester ?? 0;
    const distinctDifferent = items.filter((s) => s.subjectCode && s.subjectCode.toUpperCase() !== parentCode.toUpperCase());
    if (parentCode && distinctDifferent.length > 0) {
      mergeSubjectGroup({
        parentCode,
        parentName: parentCode,
        term,
        curriculumCodes: [],
        children: distinctDifferent.map((s) => ({
          code: s.subjectCode,
          name: s.name,
          rawName: s.syllabusName,
          detailUrl: s.detailUrl,
          decisionNo: s.decisionNo,
          term,
        })),
      });
      await savePool();
      setBanner(`Captured ${distinctDifferent.length} sub-courses under ${parentCode} (${distinctDifferent.map((s) => s.subjectCode).join(', ')}).`, 'ok');
    } else {
      for (const s of items) {
        if (!s.subjectCode) continue;
        mergeCourse({
          code: s.subjectCode,
          name: s.name,
          rawName: s.syllabusName,
          credits: term === 0 ? 0 : 3,
          category: term === 0 ? 'PREP' : 'CORE',
          status: s.isActive ? 'ACTIVE' : 'INACTIVE',
          materialLink: s.detailUrl || '',
          directSyllabusUrl: s.detailUrl || '',
          term,
          enriched: false,
          isStub: true,
        });
      }
      await savePool();
      setBanner(`Captured ${items.length} syllabus entry(ies) from Syllabuses page.`, 'ok');
    }
  } else {
    setBanner('Ready on FLM — enter cohort numbers (e.g. 15 → 23) and click Auto-collect.', 'ok');
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'PROGRESS' && msg.total > 0) {
    const sec = msg.elapsedMs ? ` · ${(msg.elapsedMs / 1000).toFixed(1)}s` : '';
    const text = `${msg.label} (${msg.current}/${msg.total})${sec}`;
    const pct = `${Math.round((msg.current / msg.total) * 100)}%`;
    $('progressLabel').textContent = text;
    $('progressFill').style.width = pct;
    $('discoverProgressLabel').textContent = text;
    $('discoverProgressFill').style.width = pct;
    if (msg.elapsedMs) $('elapsedBadge').textContent = `${(msg.elapsedMs / 1000).toFixed(1)}s`;
  } else if (msg.type === 'CHUNK_BATCH' && msg.batch) {
    const b = msg.batch;
    (b.list || []).forEach(mergeCurriculumMeta);
    (b.curriculums || []).forEach(mergeCurriculumDetail);
    (b.combos || []).forEach(mergeCombo);
    (b.electives || []).forEach(mergeElective);
    (b.subjectGroups || []).forEach(mergeSubjectGroup);
    (b.poPlos || []).forEach(mergePoPlo);
    (b.ploMappings || []).forEach(mergePloMapping);
    (b.courses || []).forEach(mergeCourse);
    scheduleSavePool();
    sendResponse({ ok: true });
  }
});

$('btnStopDiscover').addEventListener('click', () => {
  if (activeTabId) chrome.tabs.sendMessage(activeTabId, { type: 'STOP_TASK' }).catch(() => {});
});

$('btnAutoDiscover').addEventListener('click', async () => {
  const { keywords, majorFilters, error } = buildCohortKeywords();
  if (error) return showToast(error);
  if (!keywords || keywords.length === 0) return showToast('Enter cohort numbers (e.g. 15 → 23) or a major filter.');

  const fetchDetails = true;
  const includeCombosElectives = true;
  const includePoPlo = false;
  const dedupeByCohort = true;
  const detailLimit = 0;

  setBusy(true, `Scanning ${keywords[0]}→${keywords[keywords.length - 1]}…`, true);
  try {
    const res = await chrome.tabs.sendMessage(activeTabId, {
      type: 'AUTO_DISCOVER',
      keywords,
      majorFilters,
      fetchDetails,
      includeCombosElectives,
      includePoPlo,
      dedupeByCohort,
      detailLimit,
      knownUrls: getKnownUrlsForOpts(includeCombosElectives, includePoPlo),
    });
    for (const item of res.discovered || []) mergeCurriculumMeta(item);
    for (const det of res.details || []) mergeCurriculumDetail(det);
    markCompletedUrls(res.completedUrls || [], includeCombosElectives, includePoPlo);
    await savePool();

    let totalMs = res.elapsedMs || 0;
    let totalFailed = res.failedCount || 0;
    let captchaRequired = Boolean(res.captchaRequired);
    let enrichedCount = 0;

    // Automatically enrich all un-enriched courses to resolve direct SyllabusDetails?sylID=... links & syllabus metadata.
    if (!captchaRequired && !res.stopped) {
      const pendingCourses = Object.values(pool.courses).filter(
        (c) => !c.enriched && (c.directSyllabusUrl || c.syllabusListUrl),
      );
      if (pendingCourses.length > 0) {
        $('discoverProgressLabel').textContent = `Enriching syllabuses (0/${pendingCourses.length})…`;
        $('discoverProgressFill').style.width = '0%';
        const enr = await chrome.tabs.sendMessage(activeTabId, { type: 'ENRICH_SYLLABUSES', courses: pendingCourses });
        for (const c of enr.enriched || []) mergeCourse(c);
        await savePool();
        enrichedCount = (enr.enriched || []).length;
        totalMs += enr.elapsedMs || 0;
        totalFailed += enr.failedCount || 0;
        if (enr.captchaRequired) captchaRequired = true;
      }
    }

    const sec = (totalMs / 1000).toFixed(1);
    $('elapsedBadge').textContent = totalFailed > 0 ? `${sec}s · ${totalFailed} failed` : `Done in ${sec}s`;
    if (captchaRequired) {
      setBanner('Paused: FLM asked for CAPTCHA again. Complete it on the page, then click Auto-collect to continue.', 'warn');
    } else if (totalFailed > 0) {
      setBanner(`Finished in ${sec}s with ${totalFailed} failed request(s). Click Auto-collect again to retry missing items.`, 'warn');
      showToast(`Done in ${sec}s · ${enrichedCount} enriched (${totalFailed} failed)`);
    } else {
      showToast(`Done in ${sec}s: ${res.details.length} curriculums, ${enrichedCount} syllabuses enriched (0 failed)`);
    }
  } finally {
    setBusy(false);
    renderPoolAndExports();
  }
});

$('btnClear').addEventListener('click', async () => {
  pool = structuredClone(EMPTY_POOL);
  if (activeTabId) chrome.tabs.sendMessage(activeTabId, { type: 'CLEAR_CACHE' }).catch(() => {});
  await savePool();
  $('elapsedBadge').textContent = 'Fast · 16×';
  showToast('Collected pool cleared');
});

$('btnStop').addEventListener('click', () => {
  if (activeTabId) chrome.tabs.sendMessage(activeTabId, { type: 'STOP_TASK' }).catch(() => {});
});

$('btnCaptureList').addEventListener('click', async () => {
  const items = getFilteredListItems();
  items.forEach(mergeCurriculumMeta);
  await savePool();
  showToast(`Captured ${items.length} curriculum header(s)`);
});

$('btnFetchCurriculums').addEventListener('click', async () => {
  const items = getFilteredListItems().filter((i) => i.detailUrl);
  if (items.length === 0) return showToast('No matching curriculums to fetch');
  const includeCombosElectives = true;
  const includePoPlo = false;
  setBusy(true, `Fetching 0/${items.length}…`);
  try {
    const res = await chrome.tabs.sendMessage(activeTabId, {
      type: 'FETCH_CURRICULUMS',
      items,
      options: { includeCombosElectives, includePoPlo },
    });
    for (const det of res.results || []) mergeCurriculumDetail(det);
    markCompletedUrls(res.completedUrls || [], includeCombosElectives, includePoPlo);
    await savePool();
    const sec = ((res.elapsedMs || 0) / 1000).toFixed(1);
    const failed = res.failedCount || 0;
    $('elapsedBadge').textContent = failed > 0 ? `${sec}s · ${failed} failed` : `Done in ${sec}s`;
    if (res.captchaRequired) {
      setBanner('Paused: FLM asked for CAPTCHA again. Complete it on the page, then continue.', 'warn');
    } else if (failed > 0) {
      setBanner(`Fetched ${res.results.length} curriculum(s) in ${sec}s with ${failed} failed request(s). Click Fetch details again to retry.`, 'warn');
      showToast(`Collected ${res.results.length} in ${sec}s (${failed} failed)`);
    } else {
      showToast(`Collected ${res.results.length} curriculum(s) in ${sec}s (0 failed)`);
    }
  } finally {
    setBusy(false);
    renderPoolAndExports();
  }
});

$('btnEnrichSyllabuses').addEventListener('click', async () => {
  const courses = Object.values(pool.courses).filter(
    (c) => !c.enriched && (c.directSyllabusUrl || c.syllabusListUrl)
  );
  if (courses.length === 0) return showToast('All courses in pool are already enriched');
  setBusy(true, `Enriching 0/${courses.length}…`, true);
  try {
    const res = await chrome.tabs.sendMessage(activeTabId, { type: 'ENRICH_SYLLABUSES', courses });
    for (const c of res.enriched || []) mergeCourse(c);
    await savePool();
    const sec = ((res.elapsedMs || 0) / 1000).toFixed(1);
    const failed = res.failedCount || 0;
    $('elapsedBadge').textContent = failed > 0 ? `${sec}s · ${failed} failed` : `Done in ${sec}s`;
    if (res.captchaRequired) {
      setBanner('Paused: FLM asked for CAPTCHA again. Complete it on the page, then continue.', 'warn');
    } else if (failed > 0) {
      setBanner(`Enriched ${res.enriched.length} course(s) in ${sec}s with ${failed} failed request(s). Click Enrich all again to retry.`, 'warn');
      showToast(`Enriched ${res.enriched.length} in ${sec}s (${failed} failed)`);
    } else {
      showToast(`Enriched ${res.enriched.length} course(s) in ${sec}s`);
    }
  } finally {
    setBusy(false);
    renderPoolAndExports();
  }
});

void init();
