# FriendCheck — Optional Google Drive Backup

**Implementation status:** Implemented in Development; verification is in progress. Do not treat the feature as production-ready until the exact Development commit passes Backend Verification and the browser workflow is tested with a configured Google OAuth client.

**Working branch:** `Development`  
**API:** `POST /api/creator-space/restore` (authenticated, same-origin)  
**Migration:** `0006_creator_space_backup_restore.sql`

## Product behaviour

- Backup is optional and manually initiated. FriendCheck does not promise scheduled backups while the app is closed.
- The browser exports the snapshot, encrypts it locally and communicates directly with Google Drive.
- Google Identity Services uses the `drive.file` scope. No OAuth client secret, refresh token or backup plaintext is sent to FriendCheck.
- Drive contains one visible app-managed file in the `FriendCheck Backups` folder. A successful new upload replaces the previous app-managed backup file.
- Before a replacement upload, the UI displays a newly generated independent recovery code. The user must confirm saving it before upload begins. If upload fails, the same encrypted payload and recovery code remain available for retry; the previous Drive backup is not deliberately replaced before that confirmation.
- The last successful backup timestamp is stored on the current device only.

## Backup contents

Included:

- Local quizzes, local completed attempts and saved player name.
- Creator Space preferences.
- Active Creator Space-owned quizzes, questions and answer keys.
- Official participant submissions and selected answers.
- Already-synchronized personal participant history, including when future personal-history sync is OFF.

Excluded:

- Device sessions, session cookies, pairing challenges/secrets and recovery-key verifiers.
- Google OAuth access tokens, outbox state, sync cursors and rate-limit state.
- Support reports and subscription/entitlement data.
- Soft-deleted quizzes.

Personal-history export is a read-only owner-authenticated operation. It does not enable or change the sync preference; the existing POST sync route remains gated by that preference.

## Encryption and size limits

- Recovery code: locally generated, independent of the Creator Space recovery key.
- Key derivation: HKDF-SHA-256 from the high-entropy recovery code.
- Encryption: AES-256-GCM with authenticated envelope metadata.
- Envelope version: 3; compressed with gzip before encryption.
- Maximum uncompressed JSON snapshot: 64 MiB.
- Maximum compressed payload before encryption: 16 MiB.
- The snapshot schema bounds individual collections; these limits are safety ceilings, not a promise that every combination of maximum collection counts fits. If a snapshot exceeds either byte ceiling, export stops before Drive upload and leaves the existing backup untouched.
- Participant answer snapshots store only question IDs and selected option indexes; quiz prompts, options and answer keys are stored once with the quiz rather than repeated for every participant.

The recovery code is the only way to decrypt the file. It must be stored separately from Google Drive. FriendCheck cannot recover a lost code.

## Restore safety and semantics

1. The browser downloads and decrypts the file, then validates the complete versioned snapshot locally.
2. It starts an authenticated restore session and uploads bounded manifest chunks.
3. The server checks record counts, references, IDs, quiz slugs, ownership collisions, every official participant answer against the quiz answer key, and personal-history record consistency during preflight.
4. The UI asks for confirmation only after preflight succeeds. A conflict fails before any restored quiz or attempt becomes live.
5. Restore is resumable and idempotent. Pending quizzes remain hidden until finalization. Each bounded database batch is atomic; this is not one global transaction spanning all HTTP requests.
6. Same-Space restore preserves original IDs/share links when available and fails rather than overwriting existing records. A restore into a different Space clones quizzes with new IDs/slugs; the old links continue to refer to the original records and must be reshared.
7. Official participant submissions receive new server-side participant-token hashes. The previous browser-level duplicate-prevention identity is not included in the backup and cannot be restored. The confirmation explains this.
8. If the user cancels after preflight, the pending restore session is aborted before live records are created.

The restore endpoint accepts small bounded requests; the global JSON request-size limit is unchanged. Manifest chunks contain at most 50 items and are byte-bounded below the existing 32 KiB parser limit. Participant and personal-history restore writes use batches of at most 25 records.

## Request protection and retry

- Restore requests use a persistent per-client-IP ceiling of 30,000 requests per 24 hours. This accommodates the multi-request manifest, preflight and restore process for large snapshots while retaining a daily abuse limit.
- Personal-history export remains under the existing public-read limiter.
- The browser retries backup export and restore requests when the API returns a short `Retry-After` value. Long retry windows are surfaced so the user can resume later rather than leaving the page waiting for many minutes.

## Configuration

Set the public build-time variable `VITE_GOOGLE_CLIENT_ID` to a Google OAuth Web client ID. It is documented in `.env.example`.

In Google Cloud:

- Enable Google Drive API.
- Configure an OAuth Web client with the FriendCheck origin in authorized JavaScript origins.
- Configure the consent screen and any Google branding/verification requirements for the intended public release.
- Do not create or store a client secret for this browser token flow.

The Google OAuth client ID and consent configuration are external setup requirements. Source code presence alone does not mean Drive backup is enabled in a deployed build.

## Verification checklist

- [ ] `npm run lint` (client and Worker TypeScript).
- [ ] `npm run build` and Pages output validation.
- [ ] Full focused unit, security and D1 runtime test set.
- [ ] Migration 0006 applies in isolated local D1.
- [ ] Full clone restore and same-Space conflict tests.
- [ ] Invalid official participant answers fail during preflight, before any quiz is created.
- [ ] Cross-device interrupted restore resumes using the same backup fingerprint.
- [ ] Backup recovery code is shown and acknowledged before an existing Drive file can be replaced.
- [ ] Failed upload preserves the pending encrypted payload and recovery code for retry.
- [ ] Gzip envelope round-trip, wrong-key and tamper tests.
- [ ] Real Google Drive create, replace and download flow with a configured test OAuth client.
- [ ] UI verification on desktop and mobile.

Do not apply migration 0006 to remote D1, change the Cloudflare Pages production branch, deploy, or modify a production resource as part of Development verification.
