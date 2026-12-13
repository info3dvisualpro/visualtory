# Visualtory alpha.3 validation

**Candidate status:** Local validation passed. Live acceptance remains open.

| Status | Check | Evidence |
| --- | --- | --- |
| PASS | JavaScript syntax and manifest | Node parses the backend and browser script. The manifest specifies `MYSELF` and `USER_ACCESSING`. |
| PASS | Setup, security boundaries and backend regression | 25 local checks. Mocked Apps Script covers account pinning, resource isolation, trigger identity, interrupted setup, legacy checkpoints, AI classification and retry logic, and replay of a finalization request. |
| PASS | Smart Collapsible Review | 16 Chromium checks at a 390px viewport with mocked Apps Script. Covers 0, 20, 21 and 41 entries, page-wide controls, both pagination bars, filters, deferred images, explicit photo retrieval, whole-session finalization and document order. |
| PASS | Secret and identifier scan | Gitleaks returned zero findings in the candidate. The pre-existing Git history match was a generated test key. A separate comparison checked private resource literals, configured deployment URLs, credential patterns and branding. |
| NOT TESTED | Independent account installation and real Google permissions | Two fresh personal Gmail accounts and their own Gemini projects are required. |
| NOT TESTED | Full live inventory workflow | Requires a privately deployed Apps Script app to exercise Gemini, Drive, Google Sheets, Docs and the clock trigger. |
| NOT TESTED | Mobile Safari | Requires camera, upload, recovery, downloading and end-of-page scroll tests on iPhone and iPad. |
| NOT TESTED | Performance acceptance | 500 reviewed entries from **Finalize Inventory & Create PDF** to a usable final PDF in under 60 minutes. Start timing at submission. Exclude uploading and AI recognition before submission. |

## Reproduce the local checks

- `node --test tests/alpha.test.cjs`
- `node tests/browser.test.cjs` with Node.js 22+ and Chromium. Set `VISUALTORY_CHROMIUM` to the executable path when the command is installed under a different name.
- `gitleaks dir --redact .` and `git diff --check` before staging.

## Live acceptance checklist

- [ ] Install in two unrelated personal Google accounts using separate credentials. Confirm distinct Drive roots and workbooks, private deployment settings, and rejection from a non-owner account.
- [ ] Confirm the clock trigger is installed by the owner. Run the diagnostic and check real photo recognition and schema handling with a synthetic room image.
- [ ] Capture and upload photos across areas. Verify directly visible items, reflection-only exclusions, crops, quantities, review corrections, moves and cancellation.
- [ ] Exercise temporary service failures in a test installation. Confirm that the original image remains recoverable and retry does not produce duplicate entries.
- [ ] Recover an unfinished session after a tab close or network interruption. Repeat on another device using cloud recovery. Verify an older open editor cannot replace the new checkpoint.
- [ ] Verify that project sheets and Drive folders are distinct across sessions. Check area rows, photo shortcuts, edits in Sheets, and visibility of the final PDF and area reports.
- [ ] Start a report, close the browser after cloud acceptance, and confirm that the owner trigger completes it. Repeat with 500 reviewed entries and record submission time, PDF-ready time and entry count.
- [ ] Validate iPhone and iPad Safari through the bottom controls, including camera capture, device recovery and photo backup.
- [ ] Test an upgrade and rollback with backed-up legacy data before modifying an existing installation.

Large exports depend on account quotas and trigger timing. Project media shortcuts point to retained source files. A change of area may leave an earlier shortcut in the old area. Browser recovery storage depends on the browser retaining the data.
