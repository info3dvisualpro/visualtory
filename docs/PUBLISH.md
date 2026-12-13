# Publishing Visualtory

Review the draft pull request from `release/v2.0.0-alpha.3` into `main`. Keep the release candidate on the branch until the project owner approves publication. The root `index.html` is the GitHub Pages source. `src/Index.html` is the Apps Script app.

1. Run the local checks and record live acceptance in [VALIDATION.md](VALIDATION.md).
2. Verify that the source includes [LICENSE](../LICENSE), [SECURITY.md](../SECURITY.md), and [PRIVACY.md](../PRIVACY.md). Inspect the staged files for secrets, installation IDs, private URLs, and customer data.
3. After owner approval, merge into `main`, verify the GitHub Pages deployment, and create a GitHub prerelease tagged `v2.0.0-alpha.3`. Document any live tests still pending.
4. Link the source and the [installation guide](INSTALL.md). Users deploy a private copy with their own owner email and Gemini key.
