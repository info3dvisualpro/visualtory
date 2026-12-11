# Publishing Visualtory on GitHub

This package uses the existing Visualtory 2.0.0-alpha.1 source. The application source is unchanged during the English documentation update. Its engine comes from Luxo V1.6.6.4; live testing of the new installer remains necessary.

1. Extract the ZIP. Create a repository named `visualtory` at https://github.com/new.
2. Description: AI-powered inventory on Google Apps Script. Your account, your data.
3. Choose **Public** if you are ready to share the source, or **Private** if further review is needed. Do not include customer data, private deployment IDs, API keys or tokens.
4. Upload the extracted contents, including `.gitignore`, `src/`, `assets/`, `docs/`, `tests/` and Markdown files. Do not upload only the ZIP as the repository contents.
5. Choose a reuse license before inviting users to copy or use the source. MIT is proposed but not yet approved. Use GitHub's official license template if you approve it. A public repository without a license is not automatically open source.
6. Create a GitHub Release tagged `v2.0.0-alpha.1`, mark it as a pre-release, and attach the ZIP as a source preview. Explain that live Google integration and independent two-account testing are pending.
7. Run `node tests/alpha.test.cjs` and complete the live checklist in [INSTALL.md](INSTALL.md). Do not market the preview as production-certified.

## For users

Download the source from GitHub and follow [INSTALL.md](INSTALL.md). Users do not need to rebuild the app or find folder or spreadsheet IDs manually. They create their own Apps Script project, install the three source files, configure the owner identity, deploy privately, and complete the one-time wizard. Each installation uses its own Google account, Drive, Sheets and Gemini key. GitHub does not run the Apps Script backend.

Technical users can alternatively use Google clasp to install the source in a new project without copying each file manually. See https://developers.google.com/apps-script/guides/clasp. Never commit `.clasp.json`, `.clasprc.json` or credentials; never push to the production Luxo project.

## License

No license has been assigned to this package. The owner must select and approve a license. See https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository.
