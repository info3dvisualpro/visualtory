# Visualtory — Complete Installation Guide

**See it. Scan it. Own it.**

AI-Powered Inventory Management  
Designed & Developed by 3D Visual Pro

---

## 1. Introduction

Visualtory is a self-hosted, AI-powered inventory management application that transforms photographs into structured inventory records using Google Gemini, Google Drive, Google Sheets, and Google Apps Script.

Each installation runs independently within your own Google account.

No dedicated server, additional hosting, programming experience, or external database is required.

**Release:** v2.0.0-alpha.3
**Status:** Community Preview  
**Estimated installation time:** 15–30 minutes  
**Installation:** One-time setup

Once installed, you can access your personal Visualtory application directly from your computer, tablet, or smartphone.

## 2. Requirements

Before starting, prepare the following:

- A personal Google account.
- Access to Google Drive.
- Access to Google Apps Script.
- A Gemini API key from Google AI Studio.
- An internet connection.
- A modern web browser.
- A few non-confidential photographs for initial testing.

We recommend using a desktop or laptop computer for the initial installation.

Google service quotas and Gemini API pricing may apply. Free usage depends on model availability, account eligibility, and applicable usage limits.

## 3. Download Visualtory

1. Visit the official Visualtory website:

   https://info3dvisualpro.github.io/visualtory/

2. Open the GitHub repository:

   https://github.com/info3dvisualpro/visualtory

3. Click the green **Code** button.
4. Select **Download ZIP**.
5. Extract the downloaded ZIP file.
6. Open the extracted folder.
7. Locate the `src` folder.

The `src` folder contains three required application files:

| File | Purpose |
|---|---|
| Code.gs | Application backend and Google services |
| Index.html | Application user interface |
| appsscript.json | Application configuration and permissions |

Keep this folder available throughout the installation.

## 4. Create Your Gemini API Key

Visualtory uses Google Gemini to identify objects, generate descriptions, categorize items, and determine image crop areas.

1. Open Google AI Studio:

   https://aistudio.google.com/apikey

2. Sign in with your Google account.
3. Locate the API Keys section.
4. Select **Create API key**, or use an existing eligible API key.
5. Select or create a Google Cloud project if requested.
6. Copy your API key.
7. Store it temporarily in a secure location.

You will enter this key into the Visualtory setup wizard later.

**Important:** Never publish your API key on GitHub, share it with other users, or include it directly in your source code.

Check current Gemini pricing and model availability at:

https://ai.google.dev/gemini-api/docs/pricing

## 5. Create a Google Apps Script Project

1. Open Google Apps Script:

   https://script.google.com/home

2. Sign in with the Google account that will own your inventory data.
3. Click **New project**.
4. Click the default project name, usually called Untitled project.
5. Rename the project to `Visualtory`.
6. Confirm the new project name.

You should now see the Apps Script editor with a default file named `Code.gs`.

## 6. Install the Backend — Code.gs

1. Open the downloaded Visualtory folder on your computer.
2. Open the `src` folder.
3. Open `Code.gs` using a plain-text editor.
4. Select and copy the entire file content.
5. Return to the Google Apps Script editor.
6. Select the existing `Code.gs` file.
7. Delete all default code.
8. Paste the complete Visualtory backend code.
9. Click **Save project**.

Use a plain-text editor rather than a word processor to avoid formatting changes.

Do not modify any source code or add your API key directly to this file.

## 7. Install the User Interface — Index.html

1. In the Google Apps Script editor, locate the Files section.
2. Click the **+** button next to Files.
3. Select **HTML**.
4. Enter `Index` as the filename.

Google Apps Script will automatically create `Index.html`.

5. Open `src/Index.html` from the downloaded Visualtory source folder using a plain-text editor.
6. Copy the complete file content.
7. Return to the Apps Script editor.
8. Delete the default HTML content.
9. Paste the complete Visualtory HTML code.
10. Click **Save project**.

Make sure the filename is exactly `Index.html`, including the capital letter I.

Do not open the downloaded HTML file directly as your application. Visualtory must run through Google Apps Script.

## 8. Configure the Application Manifest

The application manifest defines the runtime environment and Google service permissions required by Visualtory.

1. Click the **Project Settings** gear icon in the Apps Script sidebar.
2. Locate the option **Show "appsscript.json" manifest file in editor**.
3. Enable this option.
4. Return to the Editor.
5. Select the newly visible `appsscript.json` file.
6. Open `src/appsscript.json` from the downloaded Visualtory folder.
7. Copy its entire content.
8. Replace the existing manifest content in Apps Script.
9. Click **Save project**.

Your Apps Script project should now contain exactly the three required application files:

- Code.gs
- Index.html
- appsscript.json

## 9. Configure Account Ownership

Visualtory Community Preview is designed for private, independent installations.

This configuration prevents other Google accounts from using your personal application.

1. Open **Project Settings**.
2. Scroll down to **Script Properties**.
3. Click **Add script property**.

Enter the following values:

| Property | Value |
|---|---|
| VISUALTORY_OWNER_EMAIL | Your full Google account email address |

For example:

Property: `VISUALTORY_OWNER_EMAIL`

Value: `yourname@gmail.com`

4. Replace the example email with your actual Google account email.
5. Click **Save script properties**.

The email address must match the account used to create, deploy, and access the application.

The setup wizard creates the remaining workspace properties.

## 10. Deploy Visualtory as a Web Application

1. Return to the Apps Script editor.
2. Click **Deploy** in the upper-right corner.
3. Select **New deployment**.
4. Click the deployment type settings icon.
5. Select **Web app**.

Configure the deployment as follows:

| Setting | Value |
|---|---|
| Description | Visualtory v2.0.0-alpha.3 |
| Execute as | User accessing the web app |
| Who has access | Only myself |

6. Verify all deployment settings.
7. Click **Deploy**.

**Security warning:** Do not select Anyone, anonymous access, or other public access options.

If your account does not allow the required deployment configuration, stop and review your account or organization restrictions.

Do not expand application access to resolve authorization problems.

## 11. Authorize Google Permissions

Google may request permission for Visualtory to access the services it requires.

1. Select **Authorize access** if prompted.
2. Choose the Google account used to create the application.
3. Review the requested permissions.
4. Grant the required permissions if you understand and approve them.

Visualtory requires access to:

| Service | Purpose |
|---|---|
| Google account identity | Verify application ownership |
| Google Drive | Create folders and store photographs and reports |
| Google Sheets | Create and maintain inventory records |
| Google Docs | Generate PDF reports |
| External requests | Connect to the Gemini API |
| Apps Script trigger management | Install the owner’s clock trigger for AI retries and reports |

As this is a personally deployed preview application, Google may display an unverified application notice.

Proceed only if you have reviewed the source code, recognize the project as your own, and understand the requested permissions.

Do not bypass organization security policies.

## 12. Open Your Personal Visualtory Application

After successful deployment:

1. Locate the **Web app URL** in the deployment dialog.
2. Click **Copy**.
3. Open a new browser tab.
4. Paste the URL.
5. Press Enter.

Your application URL should end with `/exec`.

This is your personal Visualtory application.

Bookmark this URL for future use.

The official Visualtory website is used for product information and distribution. Your personal Apps Script URL is used to perform inventory work.

## 13. Initialize Your Workspace

When Visualtory opens for the first time, you should see the **Connect your workspace** screen.

Complete the following fields:

| Field | Example |
|---|---|
| Company / workspace name | My Property Inventory |
| Your Gemini API key | Your personal API key |
| Gemini model ID | gemini-3.5-flash-lite |
| Timezone (IANA) | Asia/Makassar |

The model shown above is the default configured in this release. Model availability may change. If the default model is unavailable, use a supported Gemini model that accepts image input and structured JSON output.

Timezone examples:

| Location | Timezone |
|---|---|
| Bali | Asia/Makassar |
| Jakarta | Asia/Jakarta |
| Singapore | Asia/Singapore |
| Tokyo | Asia/Tokyo |
| London | Europe/London |
| New York | America/New_York |
| Sydney | Australia/Sydney |

Read the AI data processing and privacy notice.

If you understand and accept it, select the acknowledgment checkbox.

Click **Initialize my workspace**.

Visualtory will validate your Gemini configuration and automatically create the necessary Google Drive and Google Sheets resources.

You do not need to create folders, spreadsheets, or resource IDs manually.

## 14. Verify Your Google Drive Workspace

Open Google Drive:

https://drive.google.com/

Locate the folder named **Visualtory**.

The automatically generated workspace should contain:

- Visualtory Inventory Database
- Photos
- Reports
- Visualtory Sessions

The Inventory Database stores finalized inventory records.

The Photos folder stores finalized item photographs.

The Reports folder stores generated PDF inventory reports.

The Visualtory Sessions folder stores synchronized drafts and associated photographs.

Keep these folders and the spreadsheet in place. Do not delete them or change their IDs while the application is configured.

## 15. Create Your First Inventory

Return to your personal Visualtory application.

### A. Inspection details

Enter the property or location information.

For example:

- Property: Demo Residence
- Room / Area: Living Room
- Inventory date: Today's date

### B. Capture photographs

Select **Take photo** to use your camera, or **Upload photos** to select existing images.

Allow camera access if requested.

You can photograph individual objects or several visible objects in the same scene.

### C. AI analysis

Visualtory analyzes the photographs and attempts to generate:

- Individual inventory entries.
- Item descriptions.
- Estimated quantities.
- Inventory categories.
- Cropped photographs.

AI-generated results may contain inaccuracies. Always review the results before finalizing.

### D. Review inventory

Review and correct each item's description, quantity, category, and photograph.

Remove unwanted or duplicate entries.

Wait until the application confirms successful cloud synchronization.

### E. Finalize and export

Click **Finalize Inventory & Create PDF**.

Visualtory will save the reviewed inventory records, store the corresponding photographs, and generate a PDF report.

Keep the application open until Visualtory confirms that the cloud job was accepted. After completion, the links appear below the review.

## 16. Access Your Reports

After successful finalization, use the generated report link to open your PDF.

You can also:

1. Select **Open Reports folder** in Visualtory.
2. Locate the PDF in your Google Drive.
3. Open, download, print, or share the report using Google Drive's sharing controls.

PDF reports that have been successfully saved remain in Google Drive after refreshing or closing the application.

## 17. Start Another Inventory

Select **New Session** when you are ready to create another inventory.

Review the confirmation message before proceeding.

If the current session has unsynchronized changes, allow synchronization to complete.

A new session clears the current application screen without deleting previously saved reports.

When Visualtory detects unfinished work at startup, it offers to recover the session or start a new one. You can also reopen a synchronized unfinished draft from another device using the same owner account.

1. In **Cloud status**, select **Recover Existing Session**.
2. Choose the inventory from the recovery list.
3. Select **Recover Selected Session**. Photos load on demand.

## 18. Run the Application Diagnostic

This optional technical check helps identify installation or service configuration problems.

1. Return to your Google Apps Script project.
2. Open `Code.gs`.
3. Locate the function selector at the top of the editor.
4. Select `diagnoseVisualtoryPipeline`.
5. Click **Run**.
6. Authorize any required permissions.
7. Open the Execution log.

Review the reported results for:

- Workspace configuration.
- Google Drive access.
- Google Sheets access.
- Gemini API connection.
- Structured AI output.
- PDF generation.

Run this diagnostic after initializing your workspace. Confirm that the background worker is installed. If the app requests worker setup, select `installVisualtoryBackgroundWorker` in the editor, click **Run** as the owner, and select **Retry connection** in the web app.

The diagnostic may consume a small amount of Gemini API quota and create a temporary PDF test file.

## 19. Troubleshooting

| Problem | Recommended action |
|---|---|
| Access denied | Check VISUALTORY_OWNER_EMAIL and your signed-in Google account. |
| Setup wizard does not appear | Verify all three source files and the deployment version. |
| Gemini HTTP 400 | Check the model ID and request compatibility. |
| Gemini HTTP 401 or 403 | Check the API key, its restrictions, and project permissions. |
| Gemini HTTP 404 | Verify that the model is available for your account. |
| Gemini HTTP 429 | Check API quotas, rate limits, and billing status. |
| Camera unavailable | Review browser camera permissions or use Upload photos. |
| Cloud synchronization failed | Check your connection and select Retry sync. |
| PDF export failed | Run the diagnostic and retry finalization after checking the reported error. |
| Application still shows an older version | Update the existing Apps Script deployment to a new version. |

If workspace initialization fails, retry using the existing configuration. Do not delete Script Properties or create replacement folders unless you have backed up your data and understand the consequences.

If the problem persists, report it through GitHub Issues without including credentials, private URLs, customer photographs, or personal data.

## 20. Update Visualtory

When a new compatible version becomes available:

1. Back up your existing application source and inventory data.
2. Read the release notes and migration instructions.
3. Download the latest Visualtory source.
4. Replace the required application files as instructed.
5. Save the Apps Script project.
6. Open **Deploy → Manage deployments**.
7. Select your existing Visualtory deployment.
8. Click the Edit icon.
9. Select **New version**.
10. Confirm that the deployment remains private.
11. Click **Deploy**.
12. Refresh your existing application URL.

Do not create a new workspace or reset Script Properties unless the update instructions explicitly require it.

## 21. Privacy and Security

Your Visualtory installation runs within your own Google account.

Inventory files and reports are stored in your configured Google Drive workspace. Photographs are also transmitted to Google Gemini for AI analysis.

Gemini's data handling depends on your API service tier and applicable Google terms.

Always:

- Keep your Gemini API key private.
- Use a private, owner-only deployment.
- Review AI-generated inventory results.
- Confirm successful synchronization before closing the application.
- Back up important inventory records.
- Obtain permission before processing third-party property photographs.
- Use non-confidential test data during the Community Preview.

## 22. Installation Checklist

- [ ] Visualtory source downloaded.
- [ ] Gemini API key created.
- [ ] Google Apps Script project created.
- [ ] Code.gs installed.
- [ ] Index.html installed.
- [ ] appsscript.json configured.
- [ ] Owner email configured.
- [ ] Private web application deployed.
- [ ] Google permissions authorized.
- [ ] Workspace initialized and background worker installed.
- [ ] Google Drive folders verified.
- [ ] First inventory photograph analyzed.
- [ ] Spreadsheet records verified.
- [ ] First PDF report generated.
- [ ] Personal application URL bookmarked.

## 23. Updating an existing personal installation

Validate the candidate in a fresh project first. Before an in-place update, back up your Drive data and finish outstanding exports. Keep the same standalone Apps Script project and Script Properties. Replace the three `src` files together, create a new version for the existing private deployment, and reauthorize the new trigger permission as the owner. Install the worker from the editor if prompted. Reopen existing drafts through cloud recovery or history. Run [live validation](VALIDATION.md) on a copy before relying on this upgrade path.

To roll back, reselect the previous deployed script version and remove the newer clock trigger from **Triggers** after outstanding jobs are settled. Keep the workspace and checkpoint files. The previous version may omit changes recorded only in newer checkpoints, so export or back up those changes before rolling back.

## 24. Support and Feedback

Visualtory is currently available as a Community Preview.

We welcome feedback, installation reports, bug reports, and suggestions from early users.

Official website:

https://info3dvisualpro.github.io/visualtory/

GitHub repository:

https://github.com/info3dvisualpro/visualtory

Issue tracker:

https://github.com/info3dvisualpro/visualtory/issues

Independent account compatibility and mobile browser behavior are still being evaluated. Please complete the initial tests before using Visualtory for important production inventory work.

---

**VISUALTORY**

See it. Scan it. Own it.

Your account. Your inventory. Your data.

Designed & Developed by 3D Visual Pro.
