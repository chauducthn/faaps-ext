// Injects a quick floating Export button on FAP Transcript pages and responds to popup messages.
(function () {
  function runExport(format, options) {
    const parsed = window.FaapsFapParser.parseFapTranscript(document, options);
    if (!parsed.records.length) return parsed;
    const baseName = `faaps-transcript-${parsed.curriculum.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (format === 'csv') {
      const blob = new Blob([window.FaapsFapParser.toCsv(parsed.records)], { type: 'text/csv;charset=utf-8' });
      window.FaapsXlsx.downloadBlob(blob, `${baseName}.csv`);
    } else {
      const rows = window.FaapsFapParser.toXlsxRows(parsed.records);
      const blob = window.FaapsXlsx.buildXlsx(rows, 'Transcript', [15, 15, 13, 16, 15]);
      window.FaapsXlsx.downloadBlob(blob, `${baseName}.xlsx`);
    }
    return parsed;
  }

  function injectFloatingButton() {
    if (document.getElementById('faaps-export-fab')) return;
    const probe = window.FaapsFapParser.parseFapTranscript(document);
    if (probe.counts.tablesFound === 0) return;

    const btn = document.createElement('button');
    btn.id = 'faaps-export-fab';
    btn.type = 'button';
    btn.textContent = `Export FAAPS (.xlsx · ${probe.counts.total})`;
    Object.assign(btn.style, {
      position: 'fixed',
      right: '20px',
      bottom: '20px',
      zIndex: '2147483647',
      background: '#F26F21',
      color: '#ffffff',
      border: 'none',
      borderRadius: '12px',
      padding: '10px 16px',
      fontFamily: 'system-ui, -apple-system, sans-serif',
      fontSize: '13px',
      fontWeight: '700',
      boxShadow: '0 8px 24px rgba(242, 111, 33, 0.35)',
      cursor: 'pointer',
    });
    btn.addEventListener('mouseenter', () => { btn.style.background = '#d95f15'; });
    btn.addEventListener('mouseleave', () => { btn.style.background = '#F26F21'; });
    btn.addEventListener('click', () => {
      const res = runExport('xlsx');
      btn.textContent = `Exported ${res.counts.total} rows ✓`;
      setTimeout(() => { btn.textContent = `Export FAAPS (.xlsx · ${res.counts.total})`; }, 2200);
    });
    document.body.appendChild(btn);
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === 'FAAPS_SCAN') {
        sendResponse(window.FaapsFapParser.parseFapTranscript(document, msg.options));
        return true;
      }
      if (msg && msg.type === 'FAAPS_EXPORT') {
        sendResponse(runExport(msg.format || 'xlsx', msg.options));
        return true;
      }
      return false;
    });
  }

  injectFloatingButton();
})();
