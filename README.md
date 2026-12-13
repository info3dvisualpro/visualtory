# Visualtory V2.0.0-alpha.3 Community Edition

![Visualtory wordmark](assets/visualtory-wordmark.png)

Visualtory turns property photos into reviewable inventory entries, project spreadsheets, and PDF reports. Each installation runs in your own Google Apps Script project, uses your Gemini API key, and stores its data in your Google Drive.

**Designed & Developed by 3D Visual Pro.**

## Install and use

1. Open [Get started](https://info3dvisualpro.github.io/visualtory/#install) to copy the source files, create a standalone Apps Script project, and deploy the web app for **Only myself**. The [installation guide](docs/INSTALL.md) provides the same setup as a reference.
2. Open your private web app and use the setup wizard to check your Gemini model, create storage, and install the background worker.
3. Create an inspection, choose a room or area, and take or upload photos. Review AI descriptions, categories, quantities, and crops. Reflection and boundary filtering can make mistakes, so compare results with the scene.
4. Use the 20-entry review pages, search, and area filter to check the inventory. Finalize below the review to save the whole session and generate its PDF. The progress panel and document links appear below the button.

Drafts can be recovered from the device or Drive. New sessions receive a project spreadsheet and a Drive folder with photo shortcuts organized by area. The worker can retry temporary AI failures and continue an accepted report when the browser closes. See [Privacy](PRIVACY.md) and [Security](SECURITY.md) for data handling.

## Validation and release status

This MIT-licensed alpha is a release candidate. Live Google integration, account isolation, mobile Safari, and the 500-entry report target are listed in the [validation checklist](docs/VALIDATION.md). Use synthetic inventory for initial checks.

Run `node tests/alpha.test.cjs` for the mocked backend and static checks. Run `node tests/browser.test.cjs` with Node.js 22+ and Chromium installed for the mocked browser flow. See the [changelog](CHANGELOG.md) and [license](LICENSE).
