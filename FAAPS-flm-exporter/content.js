// Content script running on https://flm.fpt.edu.vn/* within the user's verified browser session (v2 - high-speed concurrent crawler).
(() => {
  const parser = globalThis.FAAPS_FLM_PARSER;
  const CONCURRENCY = 16;
  const TIMEOUT_MS = 20000;
  const MAX_RETRIES = 4;
  let stopRequested = false;

  // Session-scoped in-memory deduplication cache so shared Combo/Elective/Syllabus URLs are fetched only once.
  const htmlCache = new Map();
  const inFlight = new Map();

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function isServerErrorHtml(html) {
    const lower = html.toLowerCase();
    return (
      lower.includes("server error in '/' application") ||
      lower.includes('<title>runtime error</title>') ||
      lower.includes('<title>error</title>') ||
      lower.includes('an error occurred while processing your request') ||
      lower.includes('<title>500') ||
      lower.includes('<title>429') ||
      lower.includes('<title>service unavailable') ||
      lower.includes('<title>502 bad gateway') ||
      lower.includes('<title>503 service unavailable') ||
      lower.includes('<title>504 gateway')
    );
  }

  async function fetchOnce(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { credentials: 'include', redirect: 'follow', signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const finalUrl = res.url || url;
      const html = await res.text();
      if (finalUrl.toLowerCase().includes('guest-captcha') || html.toLowerCase().includes('guest-captcha')) {
        return { captcha: true, finalUrl, html: '' };
      }
      if (!html || html.length < 200) throw new Error('Empty response');
      if (isServerErrorHtml(html)) throw new Error('FLM server error page');
      return { captcha: false, finalUrl, html };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchHtml(url, { useCache = true, validate = null } = {}) {
    if (!url) return { captcha: false, finalUrl: '', doc: null };
    if (useCache && htmlCache.has(url)) {
      const cached = htmlCache.get(url);
      const doc = new DOMParser().parseFromString(cached.html, 'text/html');
      if (!validate || validate(doc)) {
        return { captcha: false, finalUrl: cached.finalUrl, doc };
      }
      htmlCache.delete(url);
    }
    if (useCache && inFlight.has(url)) {
      const cached = await inFlight.get(url);
      if (cached.captcha || !cached.html) return { captcha: cached.captcha, finalUrl: cached.finalUrl, doc: null };
      const doc = new DOMParser().parseFromString(cached.html, 'text/html');
      if (validate && !validate(doc)) throw new Error('Cached response failed validation');
      return { captcha: false, finalUrl: cached.finalUrl, doc };
    }

    const work = (async () => {
      let lastErr = null;
      for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        if (stopRequested) return { captcha: false, finalUrl: url, html: '' };
        try {
          const out = await fetchOnce(url);
          if (!out.captcha) {
            if (validate) {
              const doc = new DOMParser().parseFromString(out.html, 'text/html');
              if (!validate(doc)) throw new Error('Unexpected FLM page structure');
            }
            if (useCache) htmlCache.set(url, { finalUrl: out.finalUrl, html: out.html });
          }
          return out;
        } catch (err) {
          lastErr = err;
          if (attempt < MAX_RETRIES - 1 && !stopRequested) {
            const backoff = 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 400);
            await sleep(backoff);
          }
        }
      }
      throw lastErr || new Error('Fetch failed');
    })().finally(() => {
      inFlight.delete(url);
    });

    if (useCache) inFlight.set(url, work);
    const out = await work;
    if (out.captcha || !out.html) return { captcha: out.captcha, finalUrl: out.finalUrl, doc: null };
    return { captcha: false, finalUrl: out.finalUrl, doc: new DOMParser().parseFromString(out.html, 'text/html') };
  }

  async function runPool(items, concurrency, worker) {
    let index = 0;
    let done = 0;
    let captchaRequired = false;
    const results = [];

    const next = async () => {
      while (!stopRequested && !captchaRequired) {
        const i = index++;
        if (i >= items.length) break;
        const out = await worker(items[i], i, () => ++done, items.length);
        if (out?.captcha) {
          captchaRequired = true;
          break;
        }
        if (out?.value !== undefined) results.push(out.value);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(items.length, 1)) }, () => next()));
    return { results, captchaRequired, stopped: stopRequested };
  }

  function emit(msg) {
    try {
      if (!chrome?.runtime?.id) return Promise.resolve();
      return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => {});
    } catch {
      return Promise.resolve();
    }
  }

  // Batches chunk updates to avoid saturating Chrome IPC during high-speed crawls.
  // Tracks pending IPC sends so flushAll() guarantees popup.js merged every batch before sendResponse.
  function createBatchEmitter() {
    let queue = { list: [], curriculums: [], combos: [], electives: [], subjectGroups: [], poPlos: [], ploMappings: [], courses: [] };
    let timer = null;
    let count = 0;
    const pendingFlushes = new Set();

    const flush = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (count === 0) return Promise.resolve();
      const payload = queue;
      queue = { list: [], curriculums: [], combos: [], electives: [], subjectGroups: [], poPlos: [], ploMappings: [], courses: [] };
      count = 0;
      const p = emit({ type: 'CHUNK_BATCH', batch: payload }).finally(() => pendingFlushes.delete(p));
      pendingFlushes.add(p);
      return p;
    };

    const push = (bucket, item) => {
      if (!item) return;
      if (Array.isArray(item)) {
        queue[bucket].push(...item);
        count += item.length;
      } else {
        queue[bucket].push(item);
        count += 1;
      }
      if (count >= 15) flush();
      else if (!timer) timer = setTimeout(flush, 250);
    };

    const flushAll = async () => {
      flush();
      if (pendingFlushes.size > 0) {
        await Promise.all(Array.from(pendingFlushes));
      }
    };

    return { push, flush, flushAll };
  }

  const VALIDATORS = {
    list: (doc) => Boolean(doc.querySelector('#gvCurriculum') || doc.querySelector('input[name="keyword"]') || doc.body?.textContent?.toLowerCase().includes('curriculum')),
    curriculum: (doc) => Boolean(doc.querySelector('#table-detail') && doc.querySelector('#gvSubs')),
    syllabus_detail: (doc) => Boolean(doc.querySelector('#table-detail')),
    table_page: (doc) => Boolean(doc.querySelector('table')),
  };

  function scanCurrentPage() {
    const url = location.href;
    const pageType = parser.detectPageType(document, url);
    if (pageType === 'list') return { pageType, url, listItems: parser.parseListCurriculumDoc(document, url) };
    if (pageType === 'curriculum') return { pageType, url, curriculum: parser.parseCurriculumDetailsDoc(document, url) };
    if (pageType === 'syllabus_detail') return { pageType, url, syllabus: parser.parseSyllabusDetailsDoc(document, url) };
    if (pageType === 'combo_detail') return { pageType, url, combo: parser.parseComboDetailDoc(document, url) };
    if (pageType === 'elective_detail') return { pageType, url, elective: parser.parseElectiveDetailDoc(document, url) };
    if (pageType === 'po_plo') return { pageType, url, poPlo: parser.parsePoPloDoc(document, url) };
    if (pageType === 'plo_mapping') return { pageType, url, ploMapping: parser.parsePloMappingDoc(document, url) };
    if (pageType === 'syllabuses') {
      const parsed = parser.parseSyllabusesAllDoc(document, url);
      const u = new URL(url, 'https://flm.fpt.edu.vn');
      const parentCode = (u.searchParams.get('subCode') || '').trim();
      return { pageType, url, syllabuses: { parentCode, semester: parsed.semester, items: parsed.items } };
    }
    return { pageType, url };
  }

  async function runFetchCurriculums(items, options = {}) {
    stopRequested = false;
    const t0 = performance.now();
    const includeCombosElectives = options.includeCombosElectives !== false;
    const includePoPlo = Boolean(options.includePoPlo);
    const batcher = createBatchEmitter();

    const seenComboKeys = new Set();
    const seenElectiveKeys = new Set();
    const seenGroupCodes = new Set();
    const curMetaById = new Map();
    // Per-curriculum completion tracker: only mark a curriculum completed when ALL its tasks succeed.
    const curTrack = new Map();
    let failedCount = 0;

    const isLikelyGroupPlaceholder = (code) => {
      const u = (code || '').trim().toUpperCase();
      if (!u || u.includes('_COM') || u.includes('_ELE')) return false;
      // Concrete course codes are 3 letters + 3 digits + optional 1-letter suffix (e.g. PRN212, NWC203c, ĐTR102, 2DP491).
      // Anything with '/' or not matching concrete format (e.g. PEN, TRS, LUK, VOV, GDQP, PRN212_OPT) is a potential group placeholder.
      return u.includes('/') || !/^[\p{L}\d][\p{L}]{2}\d{3}[\p{L}]?$/u.test(u);
    };

    const wave1 = [];
    for (const item of items) {
      if (!item?.detailUrl) continue;
      const curId = item.curId || parser.extractCurId(item.detailUrl);
      const curKey = curId || item.detailUrl;
      if (curTrack.has(curKey)) continue;
      let expectedW1 = 1;
      wave1.push({ kind: 'curriculum', item, curId, curKey, url: item.detailUrl, validate: VALIDATORS.curriculum });
      if (curId && includeCombosElectives) {
        expectedW1 += 3;
        wave1.push({ kind: 'combo_list', item, curId, curKey, url: `https://flm.fpt.edu.vn/Compo/ViewComBo?cur_id=${curId}`, validate: VALIDATORS.table_page });
        wave1.push({ kind: 'elective_list', item, curId, curKey, url: `https://flm.fpt.edu.vn/Elective/ViewElective?cur_id=${curId}`, validate: VALIDATORS.table_page });
        wave1.push({ kind: 'plo_mapping', item, curId, curKey, url: `https://flm.fpt.edu.vn/PLOMapping/View?curriculumID=${curId}`, validate: VALIDATORS.table_page });
      }
      if (curId && includePoPlo) {
        expectedW1 += 1;
        wave1.push({ kind: 'po_plo', item, curId, curKey, url: `https://flm.fpt.edu.vn/PO/Index?id=${curId}`, validate: VALIDATORS.table_page });
      }
      curTrack.set(curKey, { detailUrl: item.detailUrl, ok: true, pendingWave1: expectedW1, pendingWave2: 0 });
    }

    const markCurFail = (curKey) => {
      const tr = curTrack.get(curKey);
      if (tr) tr.ok = false;
    };

    const wave1Out = await runPool(wave1, CONCURRENCY, async (task, _idx, nextDone, total) => {
      const tr = curTrack.get(task.curKey);
      try {
        const { captcha, finalUrl, doc } = await fetchHtml(task.url, { validate: task.validate });
        if (captcha) {
          markCurFail(task.curKey);
          return { captcha: true };
        }
        if (!doc) {
          markCurFail(task.curKey);
          if (!stopRequested) failedCount++;
          nextDone();
          return {};
        }
        const current = nextDone();
        if (task.kind === 'curriculum') {
          const parsed = parser.parseCurriculumDetailsDoc(doc, finalUrl);
          if (parsed) {
            parsed.meta.totalCredits = task.item.totalCredits || parsed.meta.totalCredits;
            curMetaById.set(task.curId || parsed.meta.curId, parsed.meta);
            for (const c of parsed.courses || []) {
              if (c.syllabusListUrl && isLikelyGroupPlaceholder(c.code)) {
                const codeKey = c.code.toUpperCase();
                if (!seenGroupCodes.has(codeKey)) {
                  seenGroupCodes.add(codeKey);
                  if (tr) tr.pendingWave2++;
                  wave1.push({
                    kind: 'group_placeholder',
                    code: c.code,
                    name: c.name,
                    term: c.term,
                    url: c.syllabusListUrl,
                    curId: task.curId,
                    curKey: task.curKey,
                    item: task.item,
                    validate: VALIDATORS.table_page,
                  });
                }
              }
            }
            if (tr) tr.pendingWave1--;
            batcher.push('curriculums', parsed);
            emit({ type: 'PROGRESS', current, total: wave1.length, elapsedMs: performance.now() - t0, label: `Curriculum ${parsed.meta.curriculumCode}` });
            return { value: parsed };
          } else {
            markCurFail(task.curKey);
            failedCount++;
          }
        } else if (task.kind === 'combo_list') {
          const combos = parser.parseComboListDoc(doc, finalUrl);
          for (const c of combos) {
            const key = c.comboId || c.detailUrl;
            if (!seenComboKeys.has(key)) {
              seenComboKeys.add(key);
              if (tr) tr.pendingWave2++;
              wave1.push({
                kind: 'combo_detail',
                url: c.detailUrl,
                comboId: c.comboId,
                curId: task.curId,
                curKey: task.curKey,
                item: task.item,
                validate: VALIDATORS.table_page,
              });
            }
          }
          if (tr) tr.pendingWave1--;
        } else if (task.kind === 'elective_list') {
          const electives = parser.parseElectiveListDoc(doc, finalUrl);
          for (const e of electives) {
            const key = e.electiveId || e.detailUrl;
            if (!seenElectiveKeys.has(key)) {
              seenElectiveKeys.add(key);
              if (tr) tr.pendingWave2++;
              wave1.push({
                kind: 'elective_detail',
                url: e.detailUrl,
                electiveId: e.electiveId,
                curId: task.curId,
                curKey: task.curKey,
                item: task.item,
                validate: VALIDATORS.table_page,
              });
            }
          }
          if (tr) tr.pendingWave1--;
        } else if (task.kind === 'combo_detail') {
          const parsed = parser.parseComboDetailDoc(doc, finalUrl);
          const curCode = curMetaById.get(task.curId)?.curriculumCode || task.item?.curriculumCode || task.curId;
          parsed.curriculumIds = task.curId ? [task.curId] : [];
          parsed.curriculumCodes = curCode ? [curCode] : [];
          batcher.push('combos', parsed);
          if (tr) tr.pendingWave2--;
        } else if (task.kind === 'elective_detail') {
          const parsed = parser.parseElectiveDetailDoc(doc, finalUrl);
          const curCode = curMetaById.get(task.curId)?.curriculumCode || task.item?.curriculumCode || task.curId;
          parsed.curriculumIds = task.curId ? [task.curId] : [];
          parsed.curriculumCodes = curCode ? [curCode] : [];
          batcher.push('electives', parsed);
          if (tr) tr.pendingWave2--;
        } else if (task.kind === 'group_placeholder') {
          const { semester, items: subItems } = parser.parseSyllabusesAllDoc(doc, finalUrl);
          const distinctDifferent = subItems.filter(
            (s) => s.subjectCode && s.subjectCode.toUpperCase() !== task.code.toUpperCase()
          );
          if (distinctDifferent.length > 0) {
            const term = semester ?? task.term ?? 0;
            const curCode = curMetaById.get(task.curId)?.curriculumCode || task.item?.curriculumCode || task.curId;
            batcher.push('subjectGroups', {
              parentCode: task.code,
              parentName: task.name,
              term,
              curriculumCodes: curCode ? [curCode] : [],
              children: distinctDifferent.map((s) => ({
                code: s.subjectCode,
                name: s.name,
                rawName: s.syllabusName,
                detailUrl: s.detailUrl,
                decisionNo: s.decisionNo,
                term,
              })),
            });
          }
          if (tr) tr.pendingWave2--;
        } else if (task.kind === 'po_plo') {
          const poPlo = parser.parsePoPloDoc(doc, finalUrl);
          if (poPlo.pos.length > 0 || poPlo.plos.length > 0) batcher.push('poPlos', poPlo);
          if (tr) tr.pendingWave1--;
        } else if (task.kind === 'plo_mapping') {
          const ploMap = parser.parsePloMappingDoc(doc, finalUrl);
          if (ploMap.mappings.length > 0) batcher.push('ploMappings', ploMap);
          if (tr) tr.pendingWave1--;
        }
        if (current % 4 === 0 || current === wave1.length) {
          emit({ type: 'PROGRESS', current, total: wave1.length, elapsedMs: performance.now() - t0, label: `Scanning curriculums, combos & electives` });
        }
      } catch {
        markCurFail(task.curKey);
        failedCount++;
        emit({ type: 'PROGRESS', current: nextDone(), total: wave1.length, elapsedMs: performance.now() - t0, label: `Failed ${task.item?.curriculumCode || ''}` });
      }
      return {};
    });

    const captchaRequired = wave1Out.captchaRequired;

    const completedUrls = [];
    for (const tr of curTrack.values()) {
      if (tr.ok && tr.pendingWave1 === 0 && tr.pendingWave2 === 0 && tr.detailUrl) {
        completedUrls.push(tr.detailUrl);
      }
    }

    await batcher.flushAll();
    return {
      results: wave1Out.results,
      completedUrls,
      uniqueCombos: seenComboKeys.size,
      uniqueElectives: seenElectiveKeys.size,
      failedCount,
      elapsedMs: Math.round(performance.now() - t0),
      captchaRequired,
      stopped: stopRequested,
    };
  }

  async function runEnrichSyllabuses(courses) {
    stopRequested = false;
    const t0 = performance.now();
    const batcher = createBatchEmitter();
    let failedCount = 0;

    // Deduplicate targets by uppercase course code
    const seen = new Set();
    const targets = [];
    for (const c of courses || []) {
      if (!c?.code || c.enriched || (!c.directSyllabusUrl && !c.syllabusListUrl)) continue;
      const k = c.code.toUpperCase();
      if (seen.has(k)) continue;
      seen.add(k);
      targets.push(c);
    }

    const out = await runPool(targets, CONCURRENCY, async (c, _idx, nextDone, total) => {
      try {
        // Direct SyllabusDetails fetch (e.g. child courses expanded from subject groups like PEN101..PEN601)
        if (c.directSyllabusUrl) {
          const detRes = await fetchHtml(c.directSyllabusUrl, { validate: VALIDATORS.syllabus_detail });
          if (detRes.captcha) return { captcha: true };
          if (!detRes.doc) {
            if (!stopRequested) failedCount++;
            nextDone();
            return {};
          }
          const parsed = parser.parseSyllabusDetailsDoc(detRes.doc, detRes.finalUrl);
          const enrichedList = [];
          if (parsed) {
            const merged = {
              ...c,
              ...parsed,
              isStub: false,
              term: c.term ?? 0,
              category: (!c.isStub && c.category) ? c.category : parsed.category,
            };
            batcher.push('courses', merged);
            enrichedList.push(merged);
          } else {
            failedCount++;
          }
          const current = nextDone();
          if (current % 3 === 0 || current === total) {
            emit({ type: 'PROGRESS', current, total, elapsedMs: performance.now() - t0, label: `Enriched ${c.code}` });
          }
          return { value: enrichedList };
        }

        const listRes = await fetchHtml(c.syllabusListUrl, { validate: VALIDATORS.table_page });
        if (listRes.captcha) return { captcha: true };
        if (!listRes.doc) {
          if (!stopRequested) failedCount++;
          nextDone();
          return {};
        }
        const { semester, items: sylItems } = parser.parseSyllabusesAllDoc(listRes.doc, listRes.finalUrl);
        if (sylItems.length === 0) {
          nextDone();
          return {};
        }

        const isMultiOrAlias =
          sylItems.length > 1 ||
          (sylItems[0].subjectCode && sylItems[0].subjectCode.toUpperCase() !== c.code.toUpperCase());

        const enrichedList = [];
        for (const item of sylItems) {
          if (!item.detailUrl || stopRequested) continue;
          const detRes = await fetchHtml(item.detailUrl, { validate: VALIDATORS.syllabus_detail });
          if (detRes.captcha) return { captcha: true };
          if (!detRes.doc) {
            if (!stopRequested) failedCount++;
            continue;
          }
          const parsed = parser.parseSyllabusDetailsDoc(detRes.doc, detRes.finalUrl);
          if (parsed) {
            const merged = isMultiOrAlias
              ? { ...parsed, isStub: false, term: semester ?? c.term ?? 0, parentGroupCode: c.code }
              : { ...c, ...parsed, isStub: false, term: c.term ?? semester ?? 1, category: (!c.isStub && c.category) ? c.category : parsed.category };
            batcher.push('courses', merged);
            enrichedList.push(merged);
          } else {
            failedCount++;
          }
        }

        if (isMultiOrAlias && enrichedList.length > 0) {
          const parentUpdated = {
            ...c,
            enriched: true,
            isGroupPlaceholder: true,
            childCodes: enrichedList.map((e) => e.code),
          };
          batcher.push('courses', parentUpdated);
          batcher.push('subjectGroups', {
            parentCode: c.code,
            parentName: c.name,
            term: semester ?? c.term ?? 0,
            curriculumCodes: [],
            children: enrichedList.map((e) => ({
              code: e.code,
              name: e.name,
              rawName: e.rawName || e.name,
              detailUrl: e.materialLink || '',
              decisionNo: e.decisionNo || '',
              term: e.term,
            })),
          });
        }

        const current = nextDone();
        if (current % 3 === 0 || current === total) {
          emit({ type: 'PROGRESS', current, total, elapsedMs: performance.now() - t0, label: `Enriched ${c.code}` });
        }
        return { value: enrichedList };
      } catch {
        failedCount++;
        nextDone();
      }
      return {};
    });

    await batcher.flushAll();
    return {
      enriched: out.results.flat(),
      failedCount,
      elapsedMs: Math.round(performance.now() - t0),
      captchaRequired: out.captchaRequired,
      stopped: stopRequested,
    };
  }

  async function runAutoDiscover({
    keywords,
    majorFilters,
    fetchDetails,
    includeCombosElectives,
    includePoPlo,
    detailLimit,
    knownUrls,
    dedupeByCohort,
  }) {
    stopRequested = false;
    const t0 = performance.now();
    const batcher = createBatchEmitter();
    const discoveredMap = new Map();
    const skipSet = new Set(knownUrls || []);
    const list = (keywords || []).map((k) => k.trim()).filter(Boolean);
    const majorSet = new Set((majorFilters || []).map((m) => m.trim().toUpperCase()).filter(Boolean));
    let searchFailedCount = 0;

    const searchOut = await runPool(list, CONCURRENCY, async (kw, _idx, nextDone, total) => {
      try {
        const searchUrl = `https://flm.fpt.edu.vn/gui/role/guest/ListCurriculum?searchOn=Code&keyword=${encodeURIComponent(kw)}`;
        const { captcha, finalUrl, doc } = await fetchHtml(searchUrl, { useCache: false, validate: VALIDATORS.list });
        if (captcha) return { captcha: true };
        if (!doc) {
          if (!stopRequested) searchFailedCount++;
          emit({ type: 'PROGRESS', current: nextDone(), total, elapsedMs: performance.now() - t0, label: `Stopped "${kw}"` });
          return {};
        }
        const items = parser.parseListCurriculumDoc(doc, finalUrl);
        const filtered = majorSet.size > 0
          ? items.filter((it) => majorSet.has((it.majorCode || '').toUpperCase()) || Array.from(majorSet).some((m) => (it.curriculumCode || '').toUpperCase().includes(m)))
          : items;
        batcher.push('list', filtered);
        emit({ type: 'PROGRESS', current: nextDone(), total, elapsedMs: performance.now() - t0, label: `Found "${kw}" (${filtered.length})` });
        return { value: filtered };
      } catch {
        searchFailedCount++;
        emit({ type: 'PROGRESS', current: nextDone(), total, elapsedMs: performance.now() - t0, label: `Failed "${kw}"` });
        return {};
      }
    });
    await batcher.flushAll();

    for (const batch of searchOut.results) {
      for (const item of batch) {
        const key = item.detailUrl || item.curriculumCode;
        if (key && !discoveredMap.has(key)) discoveredMap.set(key, item);
      }
    }

    let discovered = Array.from(discoveredMap.values()).sort((a, b) =>
      (a.curriculumCode || '').localeCompare(b.curriculumCode || '') || (a.detailUrl || '').localeCompare(b.detailUrl || '')
    );
    if (dedupeByCohort) {
      const byCohort = new Map();
      for (const item of discovered) {
        const cohortList = Array.isArray(item.cohorts) && item.cohorts.length > 0
          ? item.cohorts
          : (item.cohort ? [item.cohort] : [null]);
        const itemId = Number(item.curId || parser.extractCurId(item.detailUrl || '')) || 0;
        for (const co of cohortList) {
          const cKey = co
            ? `${item.majorCode}::${item.majorName.toLowerCase()}::${co}`
            : (item.detailUrl || item.curriculumCode);
          const prev = byCohort.get(cKey);
          const prevId = prev ? (Number(prev.curId || parser.extractCurId(prev.detailUrl || '')) || 0) : -1;
          if (!prev || itemId > prevId || (itemId === prevId && (item.curriculumCode || '').localeCompare(prev.curriculumCode || '') > 0)) {
            byCohort.set(cKey, item);
          }
        }
      }
      const uniqueWinners = new Map();
      for (const item of byCohort.values()) {
        const key = item.detailUrl || item.curriculumCode;
        if (key && !uniqueWinners.has(key)) uniqueWinners.set(key, item);
      }
      discovered = Array.from(uniqueWinners.values());
    }

    let captchaRequired = searchOut.captchaRequired;
    let details = [];
    let completedUrls = [];
    let uniqueCombos = 0;
    let uniqueElectives = 0;
    let failedCount = searchFailedCount;

    if (fetchDetails && !captchaRequired && !stopRequested && discovered.length > 0) {
      const matched = discovered.filter((d) => d.detailUrl && !skipSet.has(d.detailUrl));
      const limitNum = Number(detailLimit) || 0;
      const targets = limitNum > 0 ? matched.slice(0, limitNum) : matched;
      if (targets.length > 0) {
        const detRes = await runFetchCurriculums(targets, { includeCombosElectives, includePoPlo });
        details = detRes.results || [];
        completedUrls = detRes.completedUrls || [];
        uniqueCombos = detRes.uniqueCombos || 0;
        uniqueElectives = detRes.uniqueElectives || 0;
        failedCount += detRes.failedCount || 0;
        if (detRes.captchaRequired) captchaRequired = true;
      }
    }

    return {
      discovered,
      details,
      completedUrls,
      uniqueCombos,
      uniqueElectives,
      failedCount,
      elapsedMs: Math.round(performance.now() - t0),
      captchaRequired,
      stopped: stopRequested,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'SCAN_PAGE') { sendResponse(scanCurrentPage()); return false; }
    if (msg.type === 'STOP_TASK') { stopRequested = true; sendResponse({ ok: true }); return false; }
    if (msg.type === 'CLEAR_CACHE') { htmlCache.clear(); sendResponse({ ok: true }); return false; }
    if (msg.type === 'AUTO_DISCOVER') { runAutoDiscover(msg).then(sendResponse).catch((err) => sendResponse({ error: err?.message || String(err), failedCount: 1 })); return true; }
    if (msg.type === 'FETCH_CURRICULUMS') { runFetchCurriculums(msg.items || [], msg.options || {}).then(sendResponse).catch((err) => sendResponse({ error: err?.message || String(err), failedCount: 1 })); return true; }
    if (msg.type === 'ENRICH_SYLLABUSES') { runEnrichSyllabuses(msg.courses || []).then(sendResponse).catch((err) => sendResponse({ error: err?.message || String(err), failedCount: 1 })); return true; }
    return false;
  });
})();
