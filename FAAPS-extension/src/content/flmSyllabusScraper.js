export const COURSE_HEADERS = [
  'Subject Code',
  'Course Name',
  'Credits',
  'Category',
  'Description',
  'Pre-Requisite',
  'Objectives',
  'Learning Outcomes',
  'Syllabus URL',
];

function extractDetailPairs(doc) {
  const pairs = {};
  const rows = Array.from(doc.querySelectorAll('table tr'));
  for (const row of rows) {
    const cells = Array.from(row.querySelectorAll('th, td'));
    if (cells.length < 2) continue;
    const key = (cells[0].textContent || '').trim().toLowerCase().replace(/:$/, '');
    const value = (cells[1].textContent || '').trim();
    if (key && value && !pairs[key]) {
      pairs[key] = value;
    }
  }
  return pairs;
}

function pickValue(pairs, keys) {
  for (const key of keys) {
    const match = Object.keys(pairs).find((k) => k.includes(key));
    if (match && pairs[match]) return pairs[match];
  }
  return '';
}

export function scrapeFlmSyllabus(doc = document, pageUrl = window.location.href) {
  const pairs = extractDetailPairs(doc);
  const code = pickValue(pairs, ['subject code', 'course code', 'mã môn']).toUpperCase();
  const name = pickValue(pairs, ['syllabus name', 'course name english', 'course name', 'tên môn']);
  const creditsRaw = pickValue(pairs, ['no credit', 'nocredit', 'credits', 'tín chỉ']);
  const creditsMatch = creditsRaw.match(/\d+/);

  if (!code || !name) {
    return [];
  }

  return [
    {
      'Subject Code': code,
      'Course Name': name,
      Credits: creditsMatch ? Number(creditsMatch[0]) : 3,
      Category: pickValue(pairs, ['department', 'category', 'chuyên ngành']) || 'MAJOR',
      Description: pickValue(pairs, ['description', 'mô tả']),
      'Pre-Requisite': pickValue(pairs, ['pre-requisite', 'prerequisite', 'tiên quyết']),
      Objectives: pickValue(pairs, ['student tasks', 'objectives', 'mục tiêu']),
      'Learning Outcomes': pickValue(pairs, ['learning outcomes', 'chuẩn đầu ra']),
      'Syllabus URL': pageUrl,
    },
  ];
}
