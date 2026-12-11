# Visualtory — Personal installation (preview)

## Important

Do not replace your existing Luxo Inventory project. Create a new Apps Script project using a test Google account. Use synthetic or non-confidential photos. Do not deploy with access set to Anyone or Anyone anonymous. Never include API keys, Script Properties, folder IDs, customer data or private deployment URLs in a public repository.

## A. Install the source

1. Open https://script.google.com/home using your test Google account.
2. Select **New project** and name it `Visualtory Alpha`.
3. Open Code.gs and replace its contents with `src/Code.gs`.
4. Select **+ > HTML**, name the file `Index`, and paste `src/Index.html`.
5. Open Project Settings (gear icon) and enable **Show appsscript.json manifest file in editor**. In the editor, replace the manifest with `src/appsscript.json`. Save the project.
6. Go to Project Settings > Script Properties > Add script property. Set the property name to `VISUALTORY_OWNER_EMAIL` and the value to the full email address of your own test Google account. Save. This restricts server RPCs to the designated account; access is denied if the required identity is unavailable.

## B. Deploy

Select Deploy > New deployment > Web app. Set the description to `Visualtory 2.0.0-alpha.1`, Execute as to **User accessing the web app**, and Who has access to **Only myself**. Deploy and grant the required permissions. Verify the actual access settings. If your account or organization does not support this configuration, stop and review the issue before expanding access. Open the `/exec` URL directly in a browser tab using the same Google account. Do not use Elementor for this alpha.

## C. Automatic setup

On the setup screen, enter your workspace name, your own Gemini API key, model ID and timezone (for example, `Asia/Makassar`). Acknowledge the privacy notice and select **Initialize my workspace**. The key is not returned to the UI after setup; it is stored as a Script Property in your private project. If the key or model is invalid, setup stops before creating folders. If setup fails after some resources have been created, retry using the recorded resource IDs. An interruption between resource creation and ID recording may leave an orphaned resource. Do not delete Script Properties or folders to resolve errors without a backup.

After successful setup, open Google Drive and verify the Visualtory folder, Photos, Reports, Visualtory Sessions and Visualtory Inventory Database. You can update the API key and model in Script Properties (`GEMINI_API_KEY`, `GEMINI_MODEL`). Do not change resource IDs or the owner setting to switch accounts. Another account must create its own project.

## D. First live acceptance tests

- Run `diagnoseVisualtoryPipeline` in the editor after setup. Verify the setup checks, Gemini success, structured output and PDF checks. The diagnostic makes a small API request and creates a temporary PDF that is moved to the trash.
- Open `/exec`: verify zero entries and no photos from previous sessions.
- Photograph a non-confidential room with multiple objects. Verify descriptions, crops and categories; edit as needed.
- Wait for successful synchronization and verify the draft in Drive. Select **Finalize Inventory & Create PDF**, then verify the actual spreadsheet rows and PDF file.
- Refresh after completion: the session should be empty and the PDF should remain in Reports. Select **Open Reports folder** to locate it. To recover an older draft, select **Load history**, choose a session, then select **Open**.
- Test New Session (Cancel and Confirm), export warnings, and Safari on iPhone.
- Install a separate project using a second Google account and its own API key. Verify different resource IDs, that the first account's Drive is inaccessible, and that the first deployment rejects the second account. Do not use real customer data until these tests pass.

## E. GitHub distribution

The ZIP contains generic source code, not a deployed project. The source may be published as a preview with clear test status once the owner approves publication and chooses a license. Never upload the private Luxo version, credentials or customer reports. See [the publishing guide](PUBLISH.md).
