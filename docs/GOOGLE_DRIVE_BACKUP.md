# FriendCheck — Optional Google Drive Backup

**Status:** Approved product direction; core client-side encryption envelope and focused tests implemented on Development. Snapshot export/restore, Google OAuth/Drive transport, UI, and exact-head verification remain pending.  
**Working branch:** `Development`  
**Product authority:** `PRODUCT_SPEC.md`  
**Related architecture:** `docs/ACCOUNTLESS_CREATOR_SPACE.md`

## 1. Purpose

Provide an optional, user-controlled off-device backup for an accountless Creator Space. The user chooses their own Google account and can back up or restore their FriendCheck data without creating a mandatory FriendCheck account.

This is a snapshot/recovery feature, not a replacement for D1's live synchronization. D1 remains authoritative during normal operation.

## 2. Google Drive integration

- Use Google Drive API v3 with the narrow `https://www.googleapis.com/auth/drive.file` scope.
- Create a visible, app-owned `FriendCheck Backups` folder and a clearly named backup file. Users can see, download, move, or delete these files in Drive.
- Do not request full-Drive access (`drive`) or read-only access to the user's entire Drive.
- Do not use the hidden `appDataFolder`: Google documents that it is not visible in Drive UI and is deleted when the user uninstalls the app from Drive.
- Use Google's OAuth authorization-code flow for the web application. Keep the client secret server-side. Store any refresh token only as authenticated ciphertext in D1, protected by a dedicated Cloudflare secret. Never put OAuth tokens in browser storage, logs, source control, or the backup payload.
- Disconnecting removes the stored refresh token and revokes the Google grant where supported. The user is told that the Drive backup file remains in their account until they delete it.
- Google Drive API and the user's existing Drive quota are used; no paid Google storage or paid Cloudflare service is introduced.

## 3. Backup contents and boundaries

The first version backs up Creator Space-owned data:

- Creator Space preferences.
- Creator-owned active quizzes, questions, creator-only answer keys, and quiz settings.
- Official participant submissions, answer records, scores, and completion data for those quizzes.
- Synchronized personal participant history only when the existing `syncPersonalHistory` preference is enabled.

The backup does not contain device sessions, session tokens, pairing challenges, recovery-key verifiers, OAuth credentials, rate-limit state, support reports, or subscription entitlements. Device sessions and the Space recovery verifier are recreated through the normal Creator Space creation/recovery process; old device sessions are never restored.

Browser-local unclaimed quiz drafts and local-only participant history are outside the first version. Personal history must not be silently uploaded when its existing sync preference is OFF. A later extension may offer an explicit local-data selection/preview.

## 4. Encryption and recovery

- The complete snapshot is encrypted in the browser before upload using AES-256-GCM.
- Derive the encryption key locally from the high-entropy Creator Space recovery key using HKDF-SHA-256, a fresh random salt, and a versioned application-specific context string. The recovery key itself is never sent to the backup endpoint.
- Store only the KDF metadata, format version, nonce, and ciphertext in Drive. Do not include plaintext user data in filenames or Drive metadata.
- The Google Drive connection and the Creator Space recovery key serve different purposes: Google authorization locates the backup; the recovery key decrypts it.
- A Google account alone cannot decrypt the backup. If the user loses the Creator Space recovery key, the encrypted backup cannot be restored. Explain this before enabling backup.
- Recovery-key rotation means the next backup is encrypted with the new key. The user must retain the key corresponding to the latest successful backup.
- Restore must decrypt and validate the complete snapshot before any server write. Show a preview, require explicit confirmation, and restore only into a newly created/empty Creator Space. Never silently overwrite or merge with existing server-owned data.
- Preserve original quiz IDs/slugs where available. Detect collisions before writing; do not overwrite another user's quiz. Report conflicts and use a safe, explicit resolution path.
- Exclude soft-deleted quizzes from new snapshots so a later restore does not silently resurrect them. Older backup revisions and retention must be handled carefully; successful replacement should remove obsolete app-managed revisions where the Drive API permits.

## 5. Automatic backup behaviour

- Backup is optional and OFF until the user enables it.
- Offer manual `Back up now` and an optional automatic cadence.
- Automatic backup is best-effort while FriendCheck is open/active: check the last successful backup at app startup/foreground and after relevant Creator Space changes, then debounce/coalesce updates.
- A browser/PWA cannot guarantee scheduled execution while the app is closed or the device is offline. Do not describe this as a guaranteed nightly background backup.
- Show the last successful backup time, file size, backup status, and actionable quota/authentication errors.
- Keep one current app-managed snapshot by default rather than creating an unbounded backup history.

## 6. Subscription recovery boundary

Google Drive backup is not proof of a paid entitlement and backup files must not contain entitlement records that a client could replay or forge.

The existing accountless premium direction remains device-limited fixed-duration passes with QR transfer as the convenient path and a recovery key as fallback. A Google account may be investigated later as a second optional entitlement-recovery method, but it must be a separate verified identity-to-entitlement association. The payment/pass record remains server-authoritative. No payment provider, subscription, billing, or Premium implementation is introduced by this backup feature.

## 7. Google platform and launch requirements

- Configure a Google Cloud project, enable Drive API, and create a Web OAuth client for the FriendCheck origin and callback.
- Use only the non-sensitive `drive.file` scope. Google currently classifies it as non-sensitive; full `drive` is restricted and must not be requested.
- Publish the OAuth consent configuration for public use. Google documents that an External app left in Testing is limited to 100 listed test users and refresh-token authorizations for non-basic scopes expire after seven days.
- Complete any branding or verification steps Google actually requires for the final project configuration. Do not claim that public rollout is ready until the consent configuration and real-account flow have been tested.
- Required secrets are documented by name only; values must be added by the user through Cloudflare's secret manager, never committed to GitHub.

## 8. Acceptance criteria

1. Users can continue using FriendCheck without connecting Google.
2. Google authorization requests only `drive.file`; the user can identify and revoke the grant.
3. FriendCheck creates and updates a visible backup file in the user's Drive without reading unrelated Drive files.
4. Drive receives ciphertext only; backup plaintext and the recovery key never reach Google or the FriendCheck backup endpoint.
5. A modified/tampered ciphertext fails authentication and is never restored.
6. A wrong recovery key fails before any D1 mutation.
7. Restore validates format/version, data bounds, relationships, and ownership before an atomic restore into an empty Creator Space.
8. Restore cannot overwrite another Space's quizzes, revive soft-deleted quizzes, restore old device sessions, or grant subscription entitlements.
9. Manual and best-effort automatic backup report accurate timestamps, sizes, quota failures, revoked authorization, and offline conditions.
10. Backend, cryptography, UI, OAuth callback/state, Drive API integration, restore-conflict, and privacy-boundary tests pass on the exact Development source before production setup.

## 9. Implementation sequence

1. Implement and test the versioned snapshot format, scoped export, client-side encryption/decryption, and restore validation.
2. Implement the narrow OAuth connection lifecycle and encrypted refresh-token storage.
3. Implement Drive folder/file creation, replacement, download, disconnect, and error handling.
4. Add Creator Space settings UI, manual backup, restore preview, and best-effort automatic cadence.
5. Add privacy disclosure, operational setup instructions, and exact-head backend/UI verification.
6. Configure the Google Cloud OAuth client and Cloudflare secrets with the user; test using a non-production Creator Space before any production rollout.
