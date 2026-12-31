# FriendCheck — Implementation Plan

**Status:** Approved for Gemini-led full rewrite; not yet implemented.  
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

| Work                                                      | Status                  |
| --------------------------------------------------------- | ----------------------- |
| Select free infrastructure direction                      | Approved                |
| Confirm Devdas74 subdomain architecture                   | Approved; DNS untouched |
| Document Cloudflare/Gemini implementation brief           | Complete                |
| Update AI instructions to authorize Gemini implementation | Complete                |
| Full Gemini implementation pass                           | Pending                 |
| Independent source/security review                        | Pending                 |
| Automated backend and browser verification                | Pending                 |
| Cloudflare Free no-card account check                     | Pending                 |
| D1 export and restore verification                        | Pending                 |
| Production deployment approval                            | Pending                 |
| FriendCheck DNS CNAME approval and setup                  | Pending                 |
| Live-domain HTTPS and mobile verification                 | Pending                 |

See docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md for the complete architecture, quota limits, security invariants, implementation instructions, backup requirements, review loop and launch checklist.

## 6. Historical plan note

The previous stage-by-stage Google AI Studio/Express/PostgreSQL plan is superseded by the approved Cloudflare + Gemini plan. Existing source and docs/ARCHITECTURE.md describe the pre-migration implementation until Gemini replaces and verifies them. Do not treat those old technical descriptions as the target architecture.
