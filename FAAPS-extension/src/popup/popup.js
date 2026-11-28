import { buildCsv, downloadCsv } from '../utils/csvExporter.js';
import { CURRICULUM_HEADERS, scrapeFlmCurriculum } from '../content/flmCurriculumScraper.js';
import { COURSE_HEADERS, scrapeFlmSyllabus } from '../content/flmSyllabusScraper.js';

const statusEl = document.getElementById('status');
const curriculumBtn = document.getElementById('exportCurriculum');
const syllabusBtn = document.getElementById('exportSyllabus');

function setStatus(message) {
  if (statusEl) statusEl.textContent = message;
}

async function runExport(mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith('https://flm.fpt.edu.vn/')) {
    setStatus('Please open a page on https://flm.fpt.edu.vn/ first.');
    return;
  }

  try {
    const fn = mode === 'curriculum' ? scrapeFlmCurriculum : scrapeFlmSyllabus;
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fn });
    const rows = Array.isArray(result) ? result : [];
    if (rows.length === 0) {
      setStatus(`No ${mode} rows found on this FLM page.`);
      return;
    }

    const headers = mode === 'curriculum' ? CURRICULUM_HEADERS : COURSE_HEADERS;
    const filename = mode === 'curriculum' ? 'flm-curriculum-faaps.csv' : 'flm-syllabus-course-faaps.csv';
    downloadCsv(filename, buildCsv(headers, rows));
    setStatus(`Exported ${rows.length} row(s) to ${filename}.`);
  } catch (error) {
    setStatus(`Export failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

curriculumBtn?.addEventListener('click', () => runExport('curriculum'));
syllabusBtn?.addEventListener('click', () => runExport('syllabus'));
