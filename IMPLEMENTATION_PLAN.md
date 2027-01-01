# FriendCheck — Implementation Plan

**Status (2027-01-01):** The production custom domain is active and Cloudflare Pages production branch is `Development`. Creator Space phases 0–5 and Help & Support are implemented in Development source, but the earlier Phase 2–5 verification evidence predates the latest source. The current correction checkpoint `96c6349` adds quiz revision invalidation on delete/restore, dashboard revision guards, default quiz-language wiring, support-reference consistency, privacy-disclosure corrections, and regression coverage. Exact-head Backend and UI Verification are still pending. No Creator Space/support production migrations or deployment of this source have been performed.  
**Source branch:** Development  
**Product authority:** PRODUCT_SPEC.md  
**AI execution rules:** AI_INSTRUCTIONS.md  
**Architecture specification:** docs/ACCOUNTLESS_CREATOR_SPACE.md  
**Historical brief (archive-only):** docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md

## 1. Approved direction

The user has approved a complete rewrite of FriendCheck's technical implementation.

- **Hosting:** Cloudflare Pages Free.
- **Backend:** Cloudflare Pages Functions.
- **Database:** Cloudflare D1 (SQLite).
- **Bot protection:** Cloudflare Turnstile Free.
- **Source of truth:** GitHub Development branch.
- **Implementation lead:** ChatGPT (under the user's product authority).
- **Independent reviewer:** ChatGPT.
- **Deployment:** Separate, manually triggered GitHub Actions workflow using Wrangler.
- **Domain:** friendcheck.devdas74.com, added only after explicit user approval.

Do not preserve the current Express/PostgreSQL/Cloud SQL architecture just to avoid a rewrite. Preserve the agreed product behaviour in PRODUCT_SPEC.md.

The backend-free quiz/result share-link architecture remains a fallback only. It is not the primary implementation.

## 2. Incremental implementation model

The initial FriendCheck rewrite and Creator Space foundation have already been implemented and pushed. ChatGPT owns the remaining Creator Space corrective work on `Development`, following the phases and acceptance criteria in `docs/ACCOUNTLESS_CREATOR_SPACE.md`.

ChatGPT should make routine technical choices within the approved architecture without stopping for repeated approvals. It must stop and report only when a product requirement is genuinely ambiguous, a security/data-integrity issue requires an architectural decision, or a required capability conflicts with the no-payment/no-billing constraint.

Work incrementally: inspect, implement one phase, run focused checks, inspect the diff, update documentation, and report the checkpoint. Implementation progress does not imply production approval.

## 3. Implementation and verification model

1. ChatGPT inspects the pushed Development baseline and documents findings before changing source.
2. ChatGPT implements corrective phases directly on `Development`; no second working branch is created.
3. Run focused tests after each phase and full local verification at the planned checkpoint.
4. Inspect the final diff and update architecture, product, implementation, and verification documentation.
5. Manual GitHub Actions workflows require the user's approval before triggering because they consume the user's limited Actions minutes.
6. Never claim a fix is complete based only on code changes or an unverified local report.

## 4. Non-negotiable boundaries

- Development remains the only normal working branch. Do not create another working branch or modify archival backup branches.
- No payment card, Cloudflare billing activation, Workers Paid plan, paid API or usage-billed service.
- No production deployment until the user explicitly approves it.
- No DNS or nameserver changes during implementation.
- Keep devdas74.com and livestagix.devdas74.com unchanged.
- Add only the FriendCheck subdomain CNAME after approval and after associating the hostname with the Pages project.
- Do not commit secrets, recovery codes, session credentials, production data or database exports.
- Verification workflows never deploy; deployment is manually triggered and separate.
- Keep the product's existing security, privacy, deletion and recovery requirements unless the user approves a change.

## 5. Execution status

| Work                                                       | Status                                                                            |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Select free infrastructure direction                       | Approved                                                                          |
| Confirm Devdas74 subdomain architecture                    | Approved; DNS untouched                                                           |
| Document Cloudflare/ChatGPT implementation brief           | Complete                                                                          |
| Update AI instructions to authorize ChatGPT implementation | Complete                                                                          |
| Full ChatGPT implementation pass                           | Pushed to Development; initial audit completed                                    |
| Independent source/security review                         | Creator Space Phases 0–5 implemented; final verification pending                   |
| Automated backend and browser verification                 | Backend Verification #53087208767 passed on Phase 1 commit; current head pending   |
| Cloudflare Free no-card account check                      | Pending (manual)                                                                  |
| D1 export and restore verification                         | Synthetic local export/restore passed in Backend Verification #53087208767        |
| Production deployment approval                             | Initial production deployment completed; future releases remain approval-gated    |
| FriendCheck DNS CNAME approval and setup                   | Completed; friendcheck.devdas74.com is active                                     |
| Live-domain HTTPS and mobile verification                  | User-confirmed HTTPS and basic quiz journey tested                                |

See docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md for the complete architecture, quota limits, security invariants, implementation instructions, backup requirements, review loop and launch checklist.

## 6. Historical plan note

The previous stage-by-stage Google AI Studio/Express/PostgreSQL plan has been superseded and removed from the codebase. Current source and `docs/ARCHITECTURE.md` reflect the Cloudflare Pages + Pages Functions + D1 + Turnstile architecture.

## 7. First independent audit — ChatGPT correction pass

The initial implementation at Development commit `8a7c5c70d973b202b7a35aec7341b359dd068e1d` was reviewed. Six issues require correction before acceptance:

1. Turnstile must reject a successful Siteverify response when the expected `action` is missing or empty; add missing/empty/wrong action and hostname regression tests.
2. Replace active `friendcheck.ai.studio` origin defaults/test configuration with the intended production origin `https://friendcheck.devdas74.com` and explicit local origin `http://localhost:5173`.
3. Make the production deployment workflow fail before build if `VITE_TURNSTILE_SITE_KEY` is blank; keep the Turnstile Secret Key exclusively as a server-side Cloudflare secret.
4. Add `tests/d1-runtime.test.ts` to backend CI and ensure it uses isolated local/test D1 only.
5. Replace `npm install --no-package-lock` with deterministic installation from the committed lockfile using the matching frozen/immutable mode.
6. Audit `firebase-applet-config.json` and `metadata.json`; remove obsolete files/references if no active tooling requires them, otherwise document their active consumer.

Detailed evidence and acceptance criteria are in `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md`, section 15.

**Ownership:** ChatGPT owns these corrections. ChatGPT must not edit the same files concurrently. After ChatGPT pushes, ChatGPT will inspect the new diff. Manual backend/UI verification workflows will be run only after user approval because they consume GitHub Actions minutes. Production deployment, Cloudflare resource provisioning, billing and DNS remain separately gated.

## 8. Follow-up audit — ChatGPT owns all remaining corrections (2026-12-31)

A fresh inspection of the pushed Development source found three remaining issues after the six-item correction pass. They are documented with evidence and acceptance criteria in section 16 of `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md`:

1. Regenerate `bun.lock` so its root dependency declarations match current `package.json`, then prove `bun install --frozen-lockfile` succeeds on the exact committed tree without modifying the lockfile.
2. Define and enforce an explicit preview Turnstile hostname allowlist. Enforced preview must fail closed if the allowlist is missing and reject unexpected hostnames.
3. Change Turnstile action validation to raw exact equality. Whitespace-padded values such as `" create_quiz "` must be rejected; add regression tests.

**Ownership:** ChatGPT owns all three fixes, including the small action-validation change, because the user has now explicitly asked ChatGPT to fix all outstanding issues. ChatGPT will act as independent reviewer only after ChatGPT pushes. Do not edit overlapping source files concurrently.

**Restrictions:** Development branch only; no new working branch; no GitHub Actions runs without user approval; no production deployment, Cloudflare provisioning, billing activation, DNS or nameserver changes.

## 9. Accountless Creator Space — foundational project

**Status:** Initial implementation committed to Development; remaining corrective work is active.

The next major project is the accountless Creator Space and multi-device synchronization architecture. ChatGPT is the primary implementation agent. ChatGPT is the independent reviewer.

### 9.1 Source-of-truth documents

- PRODUCT_SPEC.md, section 12: approved product behavior.
- docs/ACCOUNTLESS_CREATOR_SPACE.md: complete architecture, security model, data model, pairing/recovery protocols, migration plan, implementation phases, and acceptance criteria.
- docs/ARCHITECTURE.md, section 10: architecture summary.
- AI_INSTRUCTIONS.md, section 11: ChatGPT ownership, technical autonomy, escalation rules, and verification requirements.

ChatGPT must follow these repository documents directly. A separate user-written implementation prompt is not required.

### 9.2 Approved ownership and access model

- One Creator Space is the ownership boundary for creator-owned data.
- Multiple devices can remain linked and active simultaneously.
- Each device has an independent revocable session.
- An existing authorized device explicitly approves QR/manual pairing.
- A separate recovery key restores access if every linked device is lost.
- D1 is authoritative for synchronized creator data.
- Future Premium entitlements attach to Creator Space; payments and billing are out of scope.

### 9.3 Migration and compatibility rules

- Preserve existing per-quiz recovery codes and creator-session behavior during transition.
- Never merge legacy quizzes based only on a shared browser cookie/session.
- Require explicit selection and ownership proof for each legacy quiz claim.
- Keep personal participant attempt history separate from creator-side participant submissions.
- Browser-local imports require explicit consent, server-side validation, deduplication, and safe retry behavior.
- Use additive D1 migrations; do not rewrite the initial migration or destroy legacy access.
- Resolve stale concurrent edits explicitly; never silently overwrite newer server state.

### 9.4 Implementation checkpoints

1. Source/schema/local-storage audit and final compatibility map.
2. Creator Space identity and first-device session foundation.
3. Secure QR/manual device pairing.
4. Device listing, rename, and server-enforced revocation.
5. Recovery-key creation, recovery, and rotation.
6. Creator data authorization and cross-device synchronization.
7. Explicit legacy quiz claiming.
8. Browser-local data import.
9. Integrated mobile/desktop UI.
10. Security, migration, concurrency, and end-to-end verification.
11. Rollout, backup, rollback/forward-repair, and production-readiness documentation.

The detailed phase requirements and tests are in docs/ACCOUNTLESS_CREATOR_SPACE.md. ChatGPT may choose routine technical details after source inspection, but must preserve the approved invariants.

### 9.5 Review and approval boundaries

ChatGPT owns major implementation and architectural corrections. It should stop only for genuine product, security, data-integrity, Free-tier, or irreversible-operation blockers. ChatGPT independently reviews completed checkpoints and returns major defects to ChatGPT with evidence.

Work on Development only. Avoid unnecessary Actions runs. Production deployment, production D1 migrations, Cloudflare provisioning, billing, DNS, and nameserver changes remain separately gated by explicit user approval.

### 9.6 Development implementation status

The original Creator Space foundation is at `0e21b50`. The documentation/ownership handoff was committed at `75ea3b0`. Pairing integrity (Phase 1) is implemented on Development at `952383e` and passed Backend Verification run [#53087208767](https://github.com/devdas74/FriendCheck/actions/runs/53087208767): frozen install, TypeScript, build, D1 migration/runtime/security tests, and synthetic backup/restore checks succeeded (55 tests across the reported test groups, zero failures).

The subsequent Phase 2–5 implementation is on corrective source checkpoint [`4f760e2`](https://github.com/devdas74/FriendCheck/commit/4f760e29baf9a41824fb0eef7b2b264ec6a8a7e3), followed only by documentation updates. It includes rolling session expiry, camera QR scanning, opt-in personal-history synchronization, synchronized display-name hydration, and atomic/revision-safe local preference import. **These later changes have not yet passed the Backend Verification workflow on the exact current head.** The earlier run must not be represented as verification of the later commits.

Phase 6 remains: run the existing manual Backend Verification workflow on the exact current head after user approval, inspect the full diff/results, then complete a real Android Chrome camera-scan check. See `docs/ACCOUNTLESS_CREATOR_SPACE.md` section 21 and `docs/VERIFICATION.md` for the exact acceptance gates.

No production D1 migration for `0003` or `0004`, Creator Space production rollout, or scheduled cleanup Worker deployment has been performed or approved.

## 9. Whole-site audit correction pass — current status (2027-01-01)

The read-only whole-site audit and the first approved source correction pass are recorded in the external audit record and summarized here. Source changes on Development currently include:

1. Quiz revision increments on deletion and restoration; dashboard Public/Private and Open/Closed toggles use optimistic concurrency. A D1 runtime regression test covers stale-editor republishing after restore.
2. Creator Space default quiz language is wired into new quiz creation; a Playwright regression journey verifies the Hindi locale is sent.
3. Support report reference formatting is consistent between the submitter receipt and admin inbox; a runtime assertion covers the reference.
4. Privacy disclosure now covers Creator Space sessions/device/recovery data, opt-in personal-history sync and its retention behaviour, private-link leaderboard visibility, and the actual support table location.

The exact-head Backend Verification and UI Verification workflows have not yet been triggered. Auto Format succeeded on source commit `96c6349`; it is not a substitute for TypeScript, build, backend or browser tests. The assistant's local checkout attempt was blocked by unavailable DNS resolution for GitHub, so no local tests are claimed.

### Remaining blockers and decisions

- Creator Space closure/deletion and personal-history erasure semantics remain a product decision; no destructive API is to be added until the user decides how owned quizzes, official participant submissions, linked devices and legacy per-quiz credentials are handled.
- The production backup workflow uploads a GitHub Artifact, which the user rejected. Do not run it. Production migrations remain blocked until an external backup method is agreed and verified.
- Confirm the Cloudflare Pages Git integration/automatic-deployment mode; the verified `production_branch=Development` setting alone does not prove automatic deployments are disabled.
- Preview deployment remains blocked by the placeholder preview D1 database ID.
- The cleanup Worker is configured but deployment/scheduling is unverified.
- Free-tier limits constrain high daily attempt volume; capacity must be based on measured D1/Workers usage rather than total registered users.

No production migration, deployment, Cloudflare provisioning, billing, DNS or nameserver change was performed.