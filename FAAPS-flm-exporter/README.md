# FAAPS FLM Exporter (Chrome Extension)

Chrome Extension (Manifest V3, zero build step) that reads FPT University FLM pages after you complete CAPTCHA in Chrome and exports FAAPS-ready `.xlsx` import templates.

## Install in Chrome (30 seconds)
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select `/Users/nhatprx/FAAPS/FAAPS-flm-exporter`.

## Usage
1. Open `https://flm.fpt.edu.vn` in Chrome and complete CAPTCHA as usual.
2. Navigate to **ListCurriculum**, **CurriculumDetails**, or **SyllabusDetails**.
3. Click the **FAAPS FLM Exporter** extension icon:
   - On **ListCurriculum**: filter by code/major (e.g. `SE`, `IS`, `K19`), choose how many rows, and click **Capture list only** or **Fetch details**.
   - On **CurriculumDetails**: courses, major, cohort, and term mappings are captured automatically; optionally click **Enrich courses from Syllabus** to fetch exact English names, `IsActive` status, and `SyllabusDetails` URLs.
   - If FLM requests CAPTCHA again mid-batch, the extension pauses safely and keeps your collected pool.
4. Click **Export .xlsx** on any enabled FAAPS template:
   - `faaps-courses.xlsx` (7 columns)
   - `faaps-majors.xlsx` (5 columns)
   - `faaps-cohorts.xlsx` (7 columns)
   - `faaps-majors-cohorts.xlsx` (10 columns)
   - `faaps-cohorts-curriculum.xlsx` (13 columns)
