# FAAPS Extensions

Chrome extensions (Manifest V3, no build step) that export FPT University data into files FAAPS can import.

| Folder | What it does | Used by |
| --- | --- | --- |
| [FAAPS-fap-extension](FAAPS-fap-extension) | Exports the FAP "Grade report for transcript" to the FAAPS 5-column `.xlsx` (`CourseCode`, `SemesterCode`, `FinalScore`, `Status`, `AttemptNumber`) | Students |
| [FAAPS-flm-exporter](FAAPS-flm-exporter) | Reads FLM curriculum and syllabus pages and exports FAAPS-ready `.xlsx` import templates | Admins |
| [FAAPS-extension](FAAPS-extension) | Earlier FLM exporter that writes Curriculum and Course / Syllabus CSV files | Admins |

## Install an extension

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose one of the folders above.
3. Follow that folder's README.

Code lives in [faaps-be](https://github.com/chauducthn/faaps-be) and [faaps-fe](https://github.com/chauducthn/faaps-fe);
documentation in [faaps-doc](https://github.com/chauducthn/faaps-doc).
