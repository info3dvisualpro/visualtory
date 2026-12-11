# Visualtory

![Visualtory wordmark](assets/visualtory-wordmark.png)

**See it. Scan it. Own it.**

AI-powered inventory by Visual Pro. Visualtory turns photographs into reviewable inventory entries, stores drafts in your Google Drive, finalizes entries to Google Sheets, and generates PDF reports.

## V2.0.0-alpha.1 — Community source preview

This is a self-hosted Google Apps Script application. Each person installs a separate copy, supplies their own Gemini API key, and uses their own Google account and Drive. There is no central Visualtory server, shared login database, or public multi-tenant endpoint. The alpha runs directly at its own Apps Script web app URL, not in Elementor or GitHub Pages. GitHub can distribute the source; it does not run the Apps Script backend.

**Pre-release source preview; not production-certified.** Based on the existing Luxo inventory engine. Live testing of the independent installation is pending. A public repository is a distribution channel, not a shared hosted app. The maintainer must select a license before granting general reuse rights. Do not publish customer data, configuration or API keys. See [security](SECURITY.md), [privacy](PRIVACY.md), and the [installation guide](docs/INSTALL.md).

## Installation summary

1. In your own Google account, create a **new standalone** project at https://script.google.com/home. Do not import into a live inventory project.
2. Paste `src/Code.gs` into Code.gs and `src/Index.html` into an HTML file named Index. Enable the manifest in Project Settings and replace `appsscript.json` with `src/appsscript.json`.
3. In Project Settings > Script Properties, create `VISUALTORY_OWNER_EMAIL` with the exact email of the Google account deploying and using this copy. Do not share editor access.
4. Deploy as Web app: execute as **User accessing the web app**; access **Only myself**. Check the actual deployment settings; never switch to Anyone to bypass an error.
5. Open the deployment `/exec` URL directly in the same account. Grant the necessary Google permissions. The setup wizard asks for company name, own Gemini API key, model ID and timezone. Obtain a key at https://aistudio.google.com/apikey. The installer probes structured text output and creates the workspace automatically.
6. After setup, run `diagnoseVisualtoryPipeline` in the Apps Script editor and review all individual checks. Test a synthetic room photo, cloud sync, finalization and PDF generation. See the live acceptance checklist.

The default model is `gemini-3.5-flash-lite` from the previous private baseline. Availability, rates and quotas vary; choose an available image-capable Gemini model with structured output. Setup checks text schema support only; a photo test is still needed.

## Workflow

- Capture or upload photos, review AI suggestions, and finalize once to save to Sheets and create a PDF.
- Fresh startup does not load any previous sessions or photos. Use **Load history** then **Open** for manual recovery, and **Open Reports folder** for previously generated PDFs.
- A new session asks for confirmation; cloud sync must succeed before it is cleared. Export and unfinished work trigger a best-effort browser navigation warning, not a guarantee on mobile.
- The private Drive workspace contains Photos, Reports, Visualtory Sessions, and Visualtory Inventory Database.
- Limit inherited from the baseline: 50 inventory entries per session. Photos are compressed; uncropped backup is not the original full-resolution camera file. Review AI output for mistakes.

## Local tests

Run `node tests/alpha.test.cjs` using Node.js 18+ (no dependencies). These are mocked setup/access tests and static regression checks, not live Google integration tests.

## Release status

The existing inventory workflow is reused, not rebuilt. Live validation of the new installer, account isolation, image detection, PDF creation and mobile behavior is still pending. A shared URL with public Google login is not part of this preview. See [publishing checklist](docs/PUBLISH.md).
