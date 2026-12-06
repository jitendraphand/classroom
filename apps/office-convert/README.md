# office-convert

Converts Word, PowerPoint and Excel files (.docx .doc .pptx .xlsx) to PDF for
the teacher's whiteboard import (Dec 6, #123). The web app then turns the PDF
into page pictures with poppler, as it already does for PDFs.

How it is kept safe:

- **No network**: `network_mode: none` in docker-compose; a document cannot
  fetch anything or call out.
- **No macros, no links**: every conversion starts from a fresh LibreOffice
  profile (`registrymodifications.xcu`) with macros disabled and linked
  content never updated; the profile is deleted afterwards. The web app also
  refuses macro-enabled files (.docm/.pptm/.xlsm, or a VBA project inside).
- **Unprivileged and boxed in**: user 1001, read-only root filesystem, `/tmp`
  as a small tmpfs, no Linux capabilities, `no-new-privileges`, memory and
  process caps.
- **Time limit**: 90 s per file, then killed.
- **One at a time**: the worker converts jobs in order.
- **Nothing kept**: the web app removes each job folder; leftovers older than
  10 minutes are swept.
- **Limits** (web app): 40 MB per file, the first 40 pages, and a rate limit
  per class.

The web app and this container share only the `office-jobs` volume
(web: `OFFICE_JOBS_DIR=/office-jobs`, here: `/jobs`). Without
`OFFICE_JOBS_DIR` the web app answers that Office import is not set up.
