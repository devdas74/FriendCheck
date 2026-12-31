# FriendCheck — Implementation Plan

**Status:** Section 15 and Section 16 corrections implemented and verified locally; awaiting GitHub Development sync (no `.git` directory in this workspace), reviewer re-audit, and approval for manual CI workflows. Cloudflare setup and production approval remain pending.  
**Source branch:** Development  
**Product authority:** PRODUCT_SPEC.md  
**AI execution rules:** AI_INSTRUCTIONS.md  
**Detailed technical plan:** docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md

## 1. Approved direction

The user has approved a complete rewrite of FriendCheck's technical implementation.

- **Hosting:** Cloudflare Pages Free.
- **Backend:** Cloudflare Pages Functions.
- **Database:** Cloudflare D1 (SQLite).
- **Bot protection:** Cloudflare Turnstile Free.
- **Source of truth:** GitHub Development branch.
- **Primary implementation agent:** Gemini.
- **Independent reviewer:** ChatGPT.
- **Deployment:** Separate, manually triggered GitHub Actions workflow using Wrangler.
- **Domain:** friendcheck.devdas74.com, added only after explicit user approval.

Do not preserve the current Express/PostgreSQL/Cloud SQL architecture just to avoid a rewrite. Preserve the agreed product behaviour in PRODUCT_SPEC.md.

The backend-free quiz/result share-link architecture remains a fallback only. It is not the primary implementation.

## 2. One-pass implementation model

Gemini is authorized to implement the complete application in one coherent pass. It should inspect the whole repository, then deliver the full frontend, backend API, D1 schema and migrations, security controls, privacy and retention behaviour, local development setup, tests, deployment configuration and updated documentation.

Gemini should make routine technical choices within the approved architecture without stopping for repeated approvals. It must stop and ask only when a product requirement is genuinely ambiguous or a required capability conflicts with the no-payment/no-billing constraint.

A one-pass implementation does not mean skipping verification or production approval.

## 3. Review and correction model

After Gemini reports completion:

1. ChatGPT independently audits the diff against PRODUCT_SPEC.md and docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md.
2. Run the manual verification workflows and inspect actual logs/results.
3. ChatGPT may fix small, isolated and low-risk defects directly on Development, with tests.
4. Major rewrites, architectural defects or broad refactors are returned to Gemini with reproducible evidence and exact acceptance criteria.
5. Never let Gemini and ChatGPT edit the same files concurrently.
6. Re-test every correction. Do not accept a fix based only on a claim.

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

| Work                                                      | Status                                                                           |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Select free infrastructure direction                      | Approved                                                                         |
| Confirm Devdas74 subdomain architecture                   | Approved; DNS untouched                                                          |
| Document Cloudflare/Gemini implementation brief           | Complete                                                                         |
| Update AI instructions to authorize Gemini implementation | Complete                                                                         |
| Full Gemini implementation pass                           | Pushed to Development; initial audit completed                                   |
| Independent source/security review                        | Section 16 follow-up corrections implemented locally; awaiting sync & re-audit   |
| Automated backend and browser verification                | Local checks passed; manual GitHub workflows not yet run                         |
| Cloudflare Free no-card account check                     | Pending (manual)                                                                 |
| D1 export and restore verification                        | Gemini-reported local verification; reviewer has not independently reproduced it |
| Production deployment approval                            | Pending (manual)                                                                 |
| FriendCheck DNS CNAME approval and setup                  | Pending (manual)                                                                 |
| Live-domain HTTPS and mobile verification                 | Pending (manual)                                                                 |

See docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md for the complete architecture, quota limits, security invariants, implementation instructions, backup requirements, review loop and launch checklist.

## 6. Historical plan note

The previous stage-by-stage Google AI Studio/Express/PostgreSQL plan has been superseded and removed from the codebase. Current source and `docs/ARCHITECTURE.md` reflect the Cloudflare Pages + Pages Functions + D1 + Turnstile architecture.

## 7. First independent audit — Gemini correction pass

The initial implementation at Development commit `8a7c5c70d973b202b7a35aec7341b359dd068e1d` was reviewed. Six issues require correction before acceptance:

1. Turnstile must reject a successful Siteverify response when the expected `action` is missing or empty; add missing/empty/wrong action and hostname regression tests.
2. Replace active `friendcheck.ai.studio` origin defaults/test configuration with the intended production origin `https://friendcheck.devdas74.com` and explicit local origin `http://localhost:5173`.
3. Make the production deployment workflow fail before build if `VITE_TURNSTILE_SITE_KEY` is blank; keep the Turnstile Secret Key exclusively as a server-side Cloudflare secret.
4. Add `tests/d1-runtime.test.ts` to backend CI and ensure it uses isolated local/test D1 only.
5. Replace `npm install --no-package-lock` with deterministic installation from the committed lockfile using the matching frozen/immutable mode.
6. Audit `firebase-applet-config.json` and `metadata.json`; remove obsolete files/references if no active tooling requires them, otherwise document their active consumer.

Detailed evidence and acceptance criteria are in `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md`, section 15.

**Ownership:** Gemini owns these corrections. ChatGPT must not edit the same files concurrently. After Gemini pushes, ChatGPT will inspect the new diff. Manual backend/UI verification workflows will be run only after user approval because they consume GitHub Actions minutes. Production deployment, Cloudflare resource provisioning, billing and DNS remain separately gated.

## 8. Follow-up audit — Gemini owns all remaining corrections (2026-12-31)

A fresh inspection of the pushed Development source found three remaining issues after the six-item correction pass. They are documented with evidence and acceptance criteria in section 16 of `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md`:

1. Regenerate `bun.lock` so its root dependency declarations match current `package.json`, then prove `bun install --frozen-lockfile` succeeds on the exact committed tree without modifying the lockfile.
2. Define and enforce an explicit preview Turnstile hostname allowlist. Enforced preview must fail closed if the allowlist is missing and reject unexpected hostnames.
3. Change Turnstile action validation to raw exact equality. Whitespace-padded values such as `" create_quiz "` must be rejected; add regression tests.

**Ownership:** Gemini owns all three fixes, including the small action-validation change, because the user has now explicitly asked Gemini to fix all outstanding issues. ChatGPT will act as independent reviewer only after Gemini pushes. Do not edit overlapping source files concurrently.

**Restrictions:** Development branch only; no new working branch; no GitHub Actions runs without user approval; no production deployment, Cloudflare provisioning, billing activation, DNS or nameserver changes.
