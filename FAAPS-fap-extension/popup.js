const $ = (id) => document.getElementById(id);

function readOptions() {
  return {
    includeInProgress: $('opt-progress').checked,
    includeExempted: $('opt-exempt').checked,
    includeExtraTables: $('opt-extra').checked,
  };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendToTab(payload) {
  const tab = await getActiveTab();
  if (!tab || !tab.id) throw new Error('No active tab');
  return chrome.tabs.sendMessage(tab.id, payload);
}

function renderSummary(data) {
  if (!data || !data.counts || data.counts.tablesFound === 0) {
    $('curriculum').textContent = 'No FAP transcript table found';
    $('empty').classList.remove('hidden');
    $('panel').classList.add('hidden');
    return;
  }
  $('empty').classList.add('hidden');
  $('panel').classList.remove('hidden');
  $('curriculum').textContent = `Curriculum: ${data.curriculum}`;
  $('stat-total').textContent = String(data.counts.total);
  $('stat-passed').textContent = String(data.counts.passed);
  $('stat-progress').textContent = String(data.counts.inProgress);
  $('stat-skipped').textContent = String(data.counts.skipped);
  $('btn-xlsx').disabled = data.counts.total === 0;
  $('btn-csv').disabled = data.counts.total === 0;
}

async function scan() {
  try {
    const res = await sendToTab({ type: 'FAAPS_SCAN', options: readOptions() });
    renderSummary(res);
  } catch {
    renderSummary(null);
  }
}

async function exportFile(format) {
  $('status').textContent = 'Exporting…';
  try {
    const res = await sendToTab({ type: 'FAAPS_EXPORT', format, options: readOptions() });
    $('status').textContent = `Exported ${res.counts.total} rows (${format.toUpperCase()}).`;
  } catch {
    $('status').textContent = 'Could not export. Reload the FAP page and try again.';
  }
}

['opt-progress', 'opt-exempt', 'opt-extra'].forEach((id) => $(id).addEventListener('change', scan));
$('btn-xlsx').addEventListener('click', () => exportFile('xlsx'));
$('btn-csv').addEventListener('click', () => exportFile('csv'));
scan();
