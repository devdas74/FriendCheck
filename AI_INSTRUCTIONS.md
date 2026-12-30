# FriendCheck — Google AI Studio Deployment Instructions

**Repository:** `devdas74/FriendCheck`  
**Source branch:** `Development`

## Purpose

Google AI Studio is used only as the import, preview, and manual publishing surface for FriendCheck. It is not the source of truth and is not used for routine maintenance.

## Source of truth and maintenance

- The GitHub `Development` branch is the single source of truth.
- Development, testing, security fixes, maintenance, and regular improvements are performed directly on `Development` through GitHub.
- Do not create a second source repository or working branch.
- Do not use Gemini/AI Studio to edit application code, update dependencies, modify database schema, or create maintenance commits.
- Do not push AI Studio-generated changes back to GitHub. If the imported project appears to need a change, report the issue for correction in GitHub instead.
- Existing backup branches are archival checkpoints and must not be modified as part of normal work.

## Import and publishing procedure

1. The user manually imports or refreshes the latest `Development` source in Google AI Studio.
2. Confirm the imported source corresponds to the current `Development` commit before previewing.
3. Use AI Studio preview to check the imported version.
4. Publishing is a separate, deliberate user action. Do not publish automatically or imply that a GitHub commit has deployed.
5. Do not publish until the user has reviewed the version and explicitly decided to release it.

GitHub Actions verification workflows are manually triggered and do not deploy the application. A passing workflow is a verification result, not publishing approval.

## Product and security constraints

Treat `PRODUCT_SPEC.md` as the authority for agreed product behaviour. Preserve the existing architecture and imported source during preview and publishing.

- Do not enable billing, paid services, paid APIs, or incur a charge without first explaining the reason and obtaining explicit user approval.
- Never expose correct answer keys before a participant's submission is accepted.
- Creator recovery codes and session credentials must remain private.
- Do not weaken production security to accommodate preview limitations.
- Do not implement payment processing in the MVP.
- Do not silently change agreed product behaviour.
- Creator deletion must follow the approved 30-day recovery policy: hide/close immediately, revoke sessions, require the original recovery code to restore, and restore as private/closed.
- New quiz creation must show a private preview before any publish request or recovery-code generation.
- Apply server-side content validation to creator quiz text and participant nicknames; do not rely on client-only checks.
- Keep the privacy notice aligned with actual cookies, local storage, request metadata, retention and backup limitations.

If preview or publishing requires a code change, permission change, paid service, or material security/privacy trade-off, stop and report it. Make the correction in GitHub only after it has been reviewed through the normal maintenance workflow.
