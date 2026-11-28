// Minimal dependency-free XLSX writer (stored ZIP, single & multi-sheet) for FAAPS Excel templates.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ data[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

const enc = new TextEncoder();

function buildZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const pushU16 = (arr, v) => arr.push(v & 0xff, (v >>> 8) & 0xff);
  const pushU32 = (arr, v) => arr.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = [];
    pushU32(local, 0x04034b50);
    pushU16(local, 20); pushU16(local, 0x0800); pushU16(local, 0);
    pushU16(local, 0); pushU16(local, 0);
    pushU32(local, crc); pushU32(local, e.data.length); pushU32(local, e.data.length);
    pushU16(local, nameBytes.length); pushU16(local, 0);
    const localHeader = new Uint8Array(local);
    chunks.push(localHeader, nameBytes, e.data);

    const cen = [];
    pushU32(cen, 0x02014b50);
    pushU16(cen, 20); pushU16(cen, 20); pushU16(cen, 0x0800);
    pushU16(cen, 0); pushU16(cen, 0); pushU16(cen, 0);
    pushU32(cen, crc); pushU32(cen, e.data.length); pushU32(cen, e.data.length);
    pushU16(cen, nameBytes.length); pushU16(cen, 0); pushU16(cen, 0);
    pushU16(cen, 0); pushU16(cen, 0); pushU32(cen, 0); pushU32(cen, offset);
    central.push(new Uint8Array(cen), nameBytes);
    offset += localHeader.length + nameBytes.length + e.data.length;
  }

  const centralStart = offset;
  let centralSize = 0;
  for (const c of central) centralSize += c.length;
  const end = [];
  pushU32(end, 0x06054b50);
  pushU16(end, 0); pushU16(end, 0);
  pushU16(end, entries.length); pushU16(end, entries.length);
  pushU32(end, centralSize); pushU32(end, centralStart); pushU16(end, 0);

  return new Blob([...chunks, ...central, new Uint8Array(end)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function escapeXml(s) {
  return String(s)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function sanitizeSheetName(name) {
  return String(name || 'Sheet1').replace(/[\\/*?:[\]]/g, '_').slice(0, 31) || 'Sheet1';
}

function colName(i) {
  let n = i + 1;
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function sheetXml(rows, widths) {
  const safeRows = rows.length > 0 ? rows : [['']];
  const body = safeRows.map((row, r) => {
    const cells = row.map((v, c) => {
      const ref = `${colName(c)}${r + 1}`;
      if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="1"><v>${v}</v></c>`;
      return `<c r="${ref}" s="${r === 0 ? 2 : 1}" t="inlineStr"><is><t>${escapeXml(v ?? '')}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  let maxCols = 1;
  for (let i = 0; i < safeRows.length; i++) {
    if (safeRows[i].length > maxCols) maxCols = safeRows[i].length;
  }
  const lastCol = colName(maxCols - 1);
  const colsXml = (widths || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}"/>`).join('');
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<dimension ref="A1:${lastCol}${safeRows.length}"/>` +
    `<sheetViews><sheetView workbookViewId="0"><selection activeCell="A1" sqref="A1"/></sheetView></sheetViews>` +
    `<sheetFormat defaultRowHeight="18"/>` +
    (colsXml ? `<cols>${colsXml}</cols>` : '') +
    `<sheetData>${body}</sheetData></worksheet>`
  );
}

const RELS =
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts><font><sz val="11"/><name val="Calibri"/></font><font><sz val="11"/><b/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>` +
  `<fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
  `<fill><patternFill patternType="solid"><fgColor rgb="FFF26F21"/><bgColor indexed="64"/></patternFill></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="3">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
  `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1"/>` +
  `</cellXfs></styleSheet>`;

export function buildMultiSheetXlsx(sheets) {
  const list = (sheets || []).filter((s) => s && Array.isArray(s.rows));
  const overrides = list.map(
    (_s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('');
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    overrides +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  const sheetTags = list.map(
    (s, i) => `<sheet name="${escapeXml(sanitizeSheetName(s.sheetName || `Sheet${i + 1}`))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
  ).join('');
  const wbXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>${sheetTags}</sheets></workbook>`;

  const relTags = list.map(
    (_s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ).join('') +
    `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
  const wbRels =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relTags}</Relationships>`;

  const entries = [
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(RELS) },
    { name: 'xl/workbook.xml', data: enc.encode(wbXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(wbRels) },
    { name: 'xl/styles.xml', data: enc.encode(STYLES) },
    ...list.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: enc.encode(sheetXml(s.rows, s.widths)),
    })),
  ];
  return buildZip(entries);
}

export function buildXlsx(rows, { sheetName = 'Sheet1', widths = [] } = {}) {
  return buildMultiSheetXlsx([{ rows, sheetName, widths }]);
}
