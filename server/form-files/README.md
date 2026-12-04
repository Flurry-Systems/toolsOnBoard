# Form files

Each agency's own files go here, in a folder named by the agency's id:

    form-files/org-1/employee-handbook.pdf        the Employee Handbook
    form-files/org-1/employment-application.pdf   the blank Employment Application

**Handbook:** new hires open it from their onboarding packet before signing
the Handbook Acknowledgment. The signed acknowledgment records the handbook
file's SHA-256 fingerprint, so it's clear which version they read. When the
handbook changes, replace the file (and bump `version` of `handbook_ack` in
services/forms.js if the acknowledgment wording changes).

**Application:** the new hire answers the questions online, and the app writes
each answer onto this blank form at the positions in
services/applicationLayout.js. Those positions fit the Paychex "Application for
Employment" (version 11/21, 4 pages) only. If an agency uses a different paper
form, its positions must be measured and added first; until then the app makes
a plain PDF instead (and warns in the server log if the file has the wrong
number of pages).

Find an agency's id with: `psql onboarding -c "SELECT id, name FROM organizations"`.
On your laptop, World of Hope is agency 1. Ids on the live server may differ.
