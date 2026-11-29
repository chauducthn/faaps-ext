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
   - **Prerequisites need Enrich.** FLM's curriculum page leaves the prerequisite column empty for many courses,
     and combo/elective courses (e.g. `DCD301` in `SE_COM11`) only have theirs on the **SyllabusDetails** page. Run
     **Enrich courses from Syllabus** before exporting courses; the Courses button shows how many are not enriched
     yet and warns after export.
4. Click **Export .xlsx** on any enabled FAAPS template:
   - `faaps-courses.xlsx` (7 columns)
   - `faaps-majors.xlsx` (5 columns)
   - `faaps-cohorts.xlsx` (7 columns)
   - `faaps-majors-cohorts.xlsx` (10 columns)
   - `faaps-cohorts-curriculum.xlsx` (13 columns)

## Prerequisites format
The `Prerequisites` column of `faaps-courses.xlsx` holds course codes only, built from FLM's text:
commas mean *all required*, `or` means *any one of* (`PRO192 or PRF192, MAE101`). Course names, sentences such as
"Sinh viên đạt … tín chỉ", and `None` are dropped. The FAAPS course import reads the same format.

Check the rules with `node tests/prerequisites.test.mjs`.

