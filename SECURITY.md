# Security — Alpha

One user, one independent Apps Script project. Keep the web app restricted to Only myself and use the designated owner account. The manifest defaults to MYSELF / USER_ACCESSING; verify actual deployment settings. Server public entry points require an explicit VISUALTORY_OWNER_EMAIL matching both active and effective identity; blank identity fails closed. Do not share editor access: editors can access configuration and secrets. Script Properties are not a dedicated secret vault.

Never include keys, resource IDs, deployment URLs, access tokens, customer photos or reports in a public repository. Never set access to Anyone to fix authentication. Private Alpha does not permit external iframe embedding. Separate installations are not a centralized multi-tenant service. Do not use real confidential inventory until live isolation and authorization tests pass. Review Google's granted scopes; the app uses Drive, Sheets, Docs, external requests and email identity.

If a key is exposed, revoke/rotate it at its provider. If an unintended deployment is public, restrict or archive it and review access. Do not delete existing storage during recovery. Report security issues privately to the project maintainer; no public vulnerability disclosure channel is established yet.
