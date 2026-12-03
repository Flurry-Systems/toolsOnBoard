# Form files

Each agency's Employee Handbook goes here, named by the agency's id:

    form-files/org-1/employee-handbook.pdf

New hires open it from their onboarding packet before signing the
Handbook Acknowledgment. The signed acknowledgment records the handbook
file's SHA-256 fingerprint, so it's clear which version they read. When
the handbook changes, replace the file (and bump `version` of
`handbook_ack` in services/forms.js if the acknowledgment wording changes).

Find an agency's id with: `psql onboarding -c "SELECT id, name FROM organizations"`
