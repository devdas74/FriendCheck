> **ARCHIVE — historical implementation brief.** This document records earlier implementation instructions and historical checkpoints. It is retained for provenance only. It is not the current product specification, implementation backlog, AI operating policy, production status, or verification ledger. Follow `PRODUCT_SPEC.md`, `AI_INSTRUCTIONS.md`, `IMPLEMENTATION_PLAN.md`, and the current records under `docs/` instead. Historical claims in this file may be superseded; verify current state against the live Development source and exact workflow evidence.

# Historical Archive — FriendCheck Cloudflare + Gemini Implementation Brief

**Status:** Historical/archive-only. Superseded by `PRODUCT_SPEC.md`, `IMPLEMENTATION_PLAN.md`, `docs/ARCHITECTURE.md`, `docs/ACCOUNTLESS_CREATOR_SPACE.md`, `docs/VERIFICATION.md`, and `AI_INSTRUCTIONS.md`. Do not follow its Gemini ownership, rollout, or correction assignments as current instructions.  
**Source branch:** Development  
**Product requirements:** PRODUCT_SPEC.md  
**AI execution rules:** AI_INSTRUCTIONS.md  
**Historical purpose:** This document preserves the original Gemini-era implementation brief and its review history. Current implementation ownership belongs to ChatGPT under the user's product authority.

## 1. Decision and operating model

The user has approved a full rewrite of FriendCheck's technical implementation. Do not preserve the current Express/PostgreSQL architecture merely to avoid migration work.

**Primary target:** Cloudflare Pages + Pages Functions + Cloudflare D1, using Cloudflare Free plans only.

**Development agent:** Gemini is responsible for implementing the complete application and infrastructure configuration in one coherent implementation pass.

**Independent review:** ChatGPT reviews Gemini's result, finds defects, and verifies the important behaviours. Small, isolated corrections may be made by the reviewer. A defect requiring a substantial rewrite, architectural change, or broad refactor must be described clearly and returned to Gemini for correction. Do not let the reviewer and Gemini make overlapping edits to the same files.

The one-pass requirement applies to the initial implementation: Gemini should deliver the complete end-to-end application rather than stopping after a visual shell or asking for approval at every stage. It does not remove testing, security review, user checkpoints for account setup, or explicit production-release approval.

The backend-free quiz/result share-link design remains a documented fallback only. Do not implement it as the primary architecture unless the selected free backend proves unsuitable and the user approves the fallback.

## 2. Devdas74 domain and independent-project architecture

Devdas74 is the umbrella identity. Projects remain independently deployable and must not become one tightly coupled application.

| Hostname                 | Purpose                       | Instruction                                                                                  |
| ------------------------ | ----------------------------- | -------------------------------------------------------------------------------------------- |
| devdas74.com             | Central Devdas74 landing page | Leave its current hosting and DNS records unchanged.                                         |
| friendcheck.devdas74.com | FriendCheck                   | Connect to the FriendCheck Cloudflare Pages project only after deployment and user approval. |
| livestagix.devdas74.com  | LiveStagix                    | Leave existing hosting, DNS and repository untouched.                                        |
| Future subdomains        | Other independent projects    | Give each project its own source, deployment and data boundary where appropriate.            |

### DNS safety

The current DNS provider may remain in place. Cloudflare Pages supports a custom subdomain through a CNAME record even when the domain's nameservers are not moved to Cloudflare.

For FriendCheck:

1. Create and deploy the Pages project on its temporary pages.dev address.
2. Add friendcheck.devdas74.com through the Pages project's Custom domains workflow.
3. Follow the exact CNAME target Cloudflare displays and add only that record at the current DNS provider.
4. Verify HTTPS and the application before considering the custom hostname live.

Do not change nameservers. Do not change the apex/root record, www, email/MX records, verification TXT records, or any LiveStagix record. Do not add a wildcard DNS record. Do not claim that a CNAME alone is sufficient: the hostname must first be associated with the Pages project.

Cloudflare Pages custom apex domains have different requirements and can require the domain to be an active Cloudflare zone. This plan uses a subdomain specifically to avoid that migration.

## 3. Target technical architecture

| Layer              | Target                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------- |
| UI                 | React + TypeScript                                                                                                |
| Build              | Vite                                                                                                              |
| Styling            | Existing visual language may be retained or improved; use accessible, responsive components                       |
| Hosting            | Cloudflare Pages                                                                                                  |
| Server-side API    | Cloudflare Pages Functions (Workers runtime)                                                                      |
| Database           | Cloudflare D1 (SQLite)                                                                                            |
| Database changes   | Versioned SQL migrations committed to the repository                                                              |
| Validation         | Zod or an equivalent strict server-side schema validator                                                          |
| Bot challenge      | Cloudflare Turnstile Free, verified server-side                                                                   |
| Source control     | Existing devdas74/FriendCheck repository, Development branch                                                      |
| Deployment         | Manually triggered GitHub Actions + Wrangler Pages deployment; no automatic production deployment on every commit |
| AI implementation  | Gemini                                                                                                            |
| Independent review | ChatGPT                                                                                                           |

Use Pages Functions for API routes, preferably under /api/*. Configure and test _routes.json so only API paths invoke Functions. Static asset requests must remain static and must not consume the Workers request allowance. Inspect the generated build output to confirm this; do not assume the framework generated the correct route manifest.

Pages is selected over Workers Custom Domains because Pages supports attaching a subdomain using an external DNS CNAME. A Workers Custom Domain requires an active Cloudflare zone. Preserving the current Devdas74 DNS arrangement is more important than adopting the newest deployment surface.

Use D1 prepared statements and bound parameters for all database input. Gemini may choose Drizzle's D1/SQLite adapter or a small typed data-access layer, but it must avoid a database abstraction that is unsupported in the Workers runtime or obscures transaction behaviour. Keep the implementation small and maintainable.

## 4. Free-tier and no-billing constraints

The target is **₹0 recurring infrastructure cost** while within the published Free allowances. Domain registration/renewal is separate.

Do not:

- add a payment card;
- activate Cloudflare Workers Paid or any other paid plan;
- enable usage-billed products;
- create R2 buckets, paid Queues, paid Durable Objects, paid email services, or paid analytics;
- use paid APIs or introduce a paid dependency;
- silently upgrade a plan or accept a charge.

If Cloudflare requires a payment method, billing activation, or a paid feature for any required step, stop and report the exact blocker. Do not work around it by enabling billing.

### Published Free-plan limits to design against

These are account-level/shared limits where specified. Verify them again in the Cloudflare dashboard and official documentation at setup time because provider limits can change.

| Service                 | Free allowance / restriction                                                                                     | Design implication                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Pages projects          | Up to 100 projects per account                                                                                   | Enough for the initial Devdas74 project set; not unlimited.                           |
| Pages custom domains    | Up to 100 per project                                                                                            | More than sufficient for FriendCheck.                                                 |
| Pages builds            | 500 per month; one concurrent build                                                                              | Avoid unnecessary builds and duplicate deployment runs.                               |
| Pages files             | 20,000 files per project; 25 MiB per file                                                                        | Keep bundles and uploaded assets controlled.                                          |
| Pages static assets     | Unlimited static asset requests when Functions are not invoked                                                   | Correct _routes.json is essential.                                                    |
| Workers/Pages Functions | 100,000 requests per day shared across Workers and Pages Functions; 10 ms CPU time per invocation; 128 MB memory | Keep API handlers efficient; quota exhaustion can reject API requests until reset.    |
| D1 databases            | 10 per account                                                                                                   | Reserve one production DB and one isolated test/preview DB for FriendCheck initially. |
| D1 size                 | 500 MB per database; 5 GB total per account                                                                      | Monitor database growth and avoid storing unnecessary data.                           |
| D1 reads                | 5 million rows read per day                                                                                      | Add indexes; avoid unbounded table scans and N+1 queries.                             |
| D1 writes               | 100,000 rows written per day                                                                                     | Batch related writes and avoid needless polling/writes.                               |
| D1 queries              | 1,000 queries per Worker invocation on Free                                                                      | Bound query counts and pagination.                                                    |
| D1 recovery             | 7 days of Time Travel on Free                                                                                    | Not a substitute for independent exports and a tested restore process.                |
| Turnstile               | Up to 20 widgets; unlimited challenges; up to 10 hostnames per widget                                            | Use one appropriate widget for FriendCheck and verify hostname configuration.         |

The Workers daily request limit is shared at account level; it is not 100,000 requests for every app. D1 database count, storage and usage are also constrained at account level. If a quota is exceeded, requests/operations may fail; never imply that the free plan guarantees uninterrupted service at any traffic level.

### Free-tier verification before implementation is considered deployable

The user must be able to create/use a Cloudflare Free account without entering payment details. Verify this in the actual account before provisioning. The implementation must work without any paid service. A plan page showing "$0" is not proof that every optional product or account operation is no-card.

## 5. Data isolation and environments

Use at least two distinct D1 databases:

- **Local/test database:** used by local development and automated tests; contains synthetic data only.
- **Production database:** used only by the deployed FriendCheck application.

If a Cloudflare Pages preview environment is used, bind it to the test database, never the production database. Do not run test fixtures, destructive migrations, or automated cleanup against production.

Keep database identifiers in Wrangler configuration where they are non-secret resource identifiers. Keep API tokens, Turnstile secret keys, and any other credentials in Cloudflare secrets or GitHub Actions secrets. Never commit secrets, production exports, recovery codes, session tokens, or real participant records.

Use ordered, repeatable SQL migrations. A fresh database must be buildable from the repository migrations alone. Include migration status/verification commands and a documented rollback or forward-fix strategy. Do not rely on manually editing a live database without recording the change.

## 6. Product behaviour to preserve

PRODUCT_SPEC.md remains authoritative for user-facing behaviour. Preserve its requirements unless the user explicitly approves a product change.

The rewrite must include:

- mobile-first home, quiz creation, private pre-publish preview, participant welcome/question/result, creator recovery and dashboard journeys;
- 5 questions by default and a maximum of 10;
- ready-made, custom and mixed questions;
- private-by-link default and optional public listing;
- no participant account requirement;
- optional nickname and generated guest name;
- hard-to-guess quiz links and no automatic quiz expiry;
- closed quizzes remain viewable but reject new submissions;
- presentation edits remain possible after first submission, while questions and answer keys lock;
- server-authoritative scoring and server-recorded start/submission timing;
- participant result and correct answers only after accepted submission;
- private creator dashboard with participant list, leaderboard and individual answer review;
- one-time-display creator recovery code, securely hashed on the server;
- shareable score card and challenge loop;
- immediate hide/close and creator-session revocation on deletion;
- 30-day restore using the original recovery code, with restored quiz private and closed;
- permanent deletion from the live database after the recovery window, with backup retention accurately disclosed;
- privacy notice and proportionate abuse protection.

Do not introduce mandatory accounts, email collection, payments, subscriptions, automatic expiry, guaranteed person-level duplicate prevention, or other non-goals from the product specification.

## 7. Security and correctness requirements

These are release-blocking invariants, not optional enhancements.

### Answer keys and scoring

- Correct answers, private notes, recovery-code hashes and creator-only fields must never appear in public quiz responses, HTML, page metadata, client bundles, source maps or public APIs before the appropriate authorized event.
- The client submits selected options only. The trusted Function validates and calculates the score.
- Never accept a client-supplied score, percentage, duration, correctness flag or answer key as authoritative.
- After a submission is accepted, return only that participant's result and the correct-answer review permitted by the product specification.
- Public leaderboard responses contain only intended public ranking data; never expose individual answer choices or creator data.

### Creator access and recovery

- Generate a cryptographically secure, high-entropy recovery code and display it once.
- Store only a secure verifier/hash. Never put the plaintext code in a URL, logs, analytics, error response, repository, or client storage.
- Use opaque, random creator session tokens. Store only token hashes server-side.
- Set creator cookies HttpOnly, Secure, SameSite=Lax (or stricter where compatible), with a narrow path and sensible expiry.
- Verify authorization server-side on every creator endpoint. Hiding dashboard controls is not authorization.
- Apply persistent, bounded recovery-code rate limiting and lockout. Do not rely only on per-isolate in-memory counters.
- Use a cryptographic/KDF approach supported by the Workers runtime and suitable for the entropy of the recovery code. Do not silently weaken the existing scrypt-based security without documenting and reviewing the replacement.

### D1/SQLite concurrency

- D1 is SQLite, not PostgreSQL. Do not port PostgreSQL-only SQL or assume PostgreSQL row-locking syntax such as FOR UPDATE.
- Use atomic conditional updates, unique constraints, transactions/batches and conflict handling to enforce first-submission question locking, duplicate-attempt prevention, recovery lockout and deletion/restore boundaries.
- Add concurrency-focused tests for two simultaneous first submissions, submission versus question edit, duplicate attempt races, recovery lockout races, and restore versus expiry.
- All queries use prepared statements and bound parameters. Validate input sizes before database operations.
- Add indexes for lookup, leaderboard ordering, pagination, cleanup and rate-limit access. Paginate participant data; never load an unbounded result set.

### Request security and abuse controls

- Validate all creator and participant input on the server, including lengths, option counts, IDs, locale, category and nickname/text filtering.
- Use same-origin/Origin checks for state-changing browser requests; do not add permissive wildcard CORS.
- Trust Cloudflare-provided client IP metadata only in the documented Cloudflare runtime context; do not trust user-supplied leftmost X-Forwarded-For values.
- Use persistent or platform-supported rate limiting for sensitive endpoints. Avoid a process-local limiter as the only protection in a distributed serverless runtime.
- Integrate Turnstile where abuse risk warrants it (creation, submission and/or recovery). Verify tokens server-side with Siteverify; client-side widget success alone is not proof.
- Turnstile does not replace authorization, validation, rate limits or spam controls.
- Add secure response headers and a restrictive Content Security Policy compatible with the app.
- Return generic safe server errors; never return stack traces, SQL errors, secret values or internal tokens.
- Do not log recovery codes, cookies, authorization headers, participant answers or other sensitive payloads.

### Privacy and deletion

- Collect only data required by the product.
- Disclose cookies, local storage, IP-derived abuse/rate-limit data, retention, backups and deletion accurately.
- The 30-day restore cutoff is enforced using server time even if physical cleanup is delayed.
- Deleting from the live database does not prove deletion from backups. Do not claim backup erasure unless the backup lifecycle is implemented and verified.

## 8. Gemini one-pass implementation brief

Gemini must read, in this order:

1. AI_INSTRUCTIONS.md
2. PRODUCT_SPEC.md
3. IMPLEMENTATION_PLAN.md
4. docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md
5. Current docs/ARCHITECTURE.md, docs/VERIFICATION.md and relevant source/tests to understand existing behaviour worth preserving.

Then perform one complete implementation pass on Development:

1. Inspect the complete repository and identify every current app, API, database, test, workflow, environment and deployment dependency.
2. Design the final Cloudflare Pages + Functions + D1 architecture against the requirements in this document.
3. Rewrite the application and remove obsolete Express/PostgreSQL/Cloud SQL/Google AI Studio runtime assumptions where they are no longer needed. Do not leave two competing production backends.
4. Implement the complete frontend, all API routes, D1 schema/migrations, security controls, privacy/retention behaviour, seed/test utilities, local development setup and deployment configuration.
5. Update README.md, docs/ARCHITECTURE.md, docs/VERIFICATION.md, IMPLEMENTATION_PLAN.md and environment/setup documentation so they describe the actual new system, not the old one.
6. Add automated unit, API/integration and browser end-to-end tests. Use local D1 or an isolated test database; tests must not require production credentials.
7. Add manually triggered GitHub Actions workflows for verification and, separately, deployment. Do not deploy on every push.
8. Run all feasible checks and fix failures before reporting completion.
9. Inspect the final diff for leaked secrets, dead code, stale PostgreSQL references, unused dependencies, broken routes, missing migrations and inconsistent documentation.

Gemini should make reasonable technical choices within these constraints without stopping for approval on ordinary implementation details. If a product requirement is genuinely ambiguous or cannot be implemented safely within the free/no-card constraints, record the exact issue and ask rather than silently changing behaviour.

### Required Gemini completion report

Gemini must report:

- final architecture and why each service is used;
- complete list of important files created/changed/deleted;
- database schema and migration process;
- environment variables/secrets required, with no secret values;
- commands to run locally;
- every test/check executed and its actual result;
- security invariants verified and any not yet verified;
- known limitations and free-tier quota risks;
- exact manual Cloudflare account/resource setup still required;
- exact manual DNS change required later (do not perform it);
- exact production deployment command/workflow and its approval gate.

Do not mark the migration complete merely because code was generated or the build passes.

## 9. Deployment and account safety

- The repository's Development branch remains the source of truth. Do not create a new working branch or modify archival backup branches.
- Use a Cloudflare Pages **Direct Upload** project deployed by a manually triggered GitHub Actions workflow using Wrangler. Do not enable automatic production deployment on every commit.
- The deployment workflow must use least-privilege Cloudflare API credentials stored as GitHub Actions secrets. Never place API tokens in repository files, prompts, source code or logs.
- Verification workflows must not deploy.
- Keep the custom domain unattached until the user has reviewed the implementation and approved the deployment/domain step.
- Do not alter Devdas74 nameservers or DNS records as part of code implementation.
- Do not create production resources or activate billing without the user's explicit go-ahead after the no-card account check.
- A passing CI workflow or a Gemini preview is not production approval.

## 10. Backup and recovery plan

Implementation status on Development (2026-12-31):

1. `npm run db:export:local` now uses Wrangler's supported local export syntax (no unsupported `--persist-to` flag).
2. `scripts/d1-backup.ts` implements AES-256-GCM encryption with a scrypt-derived key, random salt and nonce, authenticated decryption, private temporary plaintext files, and cleanup. Production export remains an explicit local operator action; it is not automated.
3. `npm run db:restore:recovery` decrypts and restores only to a separately named `friendcheck-recovery-<label>` database. It rejects production, preview and local targets. The target D1 database must be separately provisioned; this repository change does not create it.
4. Backend Verification tests encryption/tamper rejection and exercises the package local-export command, then restores a synthetic probe into a separate local D1 persistence state and verifies the row survived.
5. A manual policy is documented: weekly encrypted backups and before migrations/releases; retain manual copies no longer than seven days; keep them in user-controlled encrypted storage, never GitHub.
6. A recovery drill must inspect schema, representative row counts, and foreign keys in the isolated recovery database. Never replace live production from an old dump because it can resurrect records deleted after the backup was taken.

A separate scheduled Worker (`wrangler.cleanup.toml`) runs bounded expired-quiz and rate-limit cleanup every 15 minutes. It is not auto-deployed and contains a placeholder production D1 ID. Production provisioning/deployment still requires explicit user approval. Pages middleware cleanup remains an opportunistic fallback.

Limitations that remain launch gates:

- No production backup has been taken and no remote recovery drill has been performed. Production D1 does not yet exist/configuration still contains placeholders.
- Manual backup creation/retention is not automated and does not guarantee a recovery-point objective.
- D1 Time Travel may retain deleted data for up to its documented seven-day window; manual backup retention does not control provider snapshots.
- The 30-day in-product restore window is independent from the 7-day disaster-recovery backup retention policy. Privacy copy must explain backup/snapshot retention.
- Do not add R2 or any paid/usage-billed backup destination under the no-card/free constraint.

## 11. Independent review and correction loop

After Gemini's one-pass implementation:

1. ChatGPT audits the repository diff and updated documentation against this plan and PRODUCT_SPEC.md.
2. Run the manual verification workflows and inspect their logs/results.
3. Review database migrations, API authorization, answer-key secrecy, scoring, concurrency, cookies, rate limits, Turnstile verification, deletion/restore and privacy behaviour.
4. Check the Pages build output and _routes.json to prove static assets do not invoke Functions.
5. Check that no paid Cloudflare product, billing requirement, secret, production DNS edit or automatic deployment was introduced.
6. Small, isolated and low-risk defects may be fixed by ChatGPT directly on Development, with tests and documentation updated.
7. Major rewrites, architectural defects, broad refactors, or issues requiring coordinated changes must be returned to Gemini with reproducible evidence and precise acceptance criteria.
8. Re-run affected tests after every correction. Do not accept a claimed fix without verification.

Never have Gemini and ChatGPT edit the same files concurrently. Record which agent owns the current correction.

## 12. Launch gates

FriendCheck is not ready for public launch until all are true:

- [ ] Cloudflare Free account works without payment information or billing activation.
- [ ] The full app builds and runs on the local/test D1 database.
- [ ] Automated backend and browser tests pass.
- [ ] Answer-key secrecy and server-side scoring are verified.
- [ ] Creator recovery/session security is verified.
- [ ] D1 concurrency and duplicate-attempt behaviour are verified.
- [ ] Rate limiting and Turnstile server verification are tested.
- [ ] Deletion, 30-day restoration cutoff and cleanup are verified.
- [ ] Privacy notice matches actual behaviour and backup limitations.
- [ ] Independent SQL export and restore test succeeds.
- [ ] Pages static assets bypass Functions and API routes invoke Functions as intended.
- [ ] Free-tier quotas and account-level sharing are understood.
- [ ] The user approves the production deployment.
- [ ] The user approves adding only the FriendCheck subdomain CNAME.
- [ ] HTTPS, mobile journeys and the live custom domain are verified.

## 13. Official Cloudflare references

Check these pages again at implementation/deployment time; provider limits and setup requirements can change.

- [Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- [Pages Functions routing and static assets](https://developers.cloudflare.com/pages/functions/routing/)
- [Pages Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/)
- [Pages Functions D1 bindings](https://developers.cloudflare.com/pages/functions/bindings/)
- [Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- [Pages Git integration and deployment controls](https://developers.cloudflare.com/pages/configuration/git-integration/)
- [Workers Free limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/)
- [D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [D1 import/export](https://developers.cloudflare.com/d1/best-practices/import-export-data/)
- [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/)

---

This plan records the user's approved direction. It does not mean a Cloudflare account, database, Pages project, DNS record, production deployment or billing change has already been created.

---

## 15. Independent review findings — correction pass required (2026-12-31)

The initial Gemini rewrite has been pushed to Development. The reviewer inspected the source and configuration at commit `8a7c5c70d973b202b7a35aec7341b359dd068e1d`. The implementation is substantial, but it is **not accepted as complete** until the following findings are corrected and verified.

Gemini owns this focused correction pass. Do not ask ChatGPT to edit these same files while Gemini is working.

### 15.1 Turnstile action must be mandatory

**Observed:** `src/worker/turnstile.ts` rejects a mismatched Siteverify `action`, but a successful Siteverify response with the `action` field absent can pass the action check.

**Required correction:**

- Require `data.action === expectedAction`; missing, empty, or mismatched action must fail closed.
- Keep hostname validation exact and fail closed when the hostname is missing or unexpected.
- Add regression tests for missing action, empty action, wrong action, missing hostname, wrong hostname, and valid matching action/hostname.
- Do not weaken server-side Siteverify verification or rely on client-side widget success.

**Acceptance:** all invalid cases are rejected; only a valid Siteverify success with the exact expected action and configured hostname is accepted.

### 15.2 Remove retired AI Studio origin from active defaults

**Observed:** the retired `https://friendcheck.ai.studio` origin remains in `src/shared/seo.ts`, `wrangler.toml` default variables, and the backend verification workflow. `.env.example` does not currently provide a useful canonical production default. Preview and production Wrangler environment sections already point to `https://friendcheck.devdas74.com`.

**Required correction:**

- Make `https://friendcheck.devdas74.com` the canonical production fallback wherever a production/default origin is required.
- Keep `http://localhost:5173` as the explicit local-development origin.
- Ensure backend verification tests use a deliberate test origin or the intended canonical hostname, not the retired AI Studio hostname.
- Search the entire active source, workflows and docs for `friendcheck.ai.studio`; remove stale runtime/config references. Historical notes may mention the old hostname only when clearly labelled historical.
- Ensure sitemap, canonical metadata, robots and IndexNow URL generation use the configured origin consistently.

**Acceptance:** no active build, test or deployment path emits URLs for `friendcheck.ai.studio`; local development and production origins are explicit and tested.

### 15.3 Fail deployment early when the public Turnstile Site Key is missing

**Observed:** `.github/workflows/deploy-production.yml` injects `VITE_TURNSTILE_SITE_KEY` from the GitHub Actions repository variable `vars.VITE_TURNSTILE_SITE_KEY`, but does not fail early when the value is empty.

**Required correction:**

- Add a pre-build validation step that fails with a clear message if `VITE_TURNSTILE_SITE_KEY` is unset or blank.
- Keep the public Site Key as a GitHub Actions **repository variable** (not a secret is required for this public value) or another explicitly documented public build-time configuration.
- The Turnstile **Secret Key** must remain a Cloudflare Pages/Workers secret and must never be injected into Vite, written to build output, committed, or printed in logs.
- Document the exact variable/secret names and where each belongs.

**Acceptance:** deployment cannot proceed to build/deploy when the public Site Key is missing; source and built assets contain no Turnstile Secret Key.

### 15.4 Include the full D1 runtime suite in backend verification

**Observed:** `tests/d1-runtime.test.ts` contains the D1 migration/runtime lifecycle, concurrency, trigger, lockout, pagination and backup/restore checks, but `.github/workflows/backend-verification.yml` does not run this file. The workflow currently runs selected worker tests and `tests/security.test.ts`.

**Required correction:**

- Add `tests/d1-runtime.test.ts` to the backend verification workflow.
- Ensure it runs against an isolated local/test D1 database with synthetic data only.
- Keep production D1 inaccessible to all verification workflows.
- Update `docs/VERIFICATION.md` so its command and workflow descriptions match what CI actually runs.

**Acceptance:** the manual backend workflow log visibly shows the D1 runtime suite executing and passing; no production database binding or credentials are available to the job.

### 15.5 Use deterministic dependency installation in CI

**Observed:** verification workflows use `npm install --no-package-lock`, while the repository has `bun.lock` and no committed `package-lock.json`. This does not provide a frozen dependency install.

**Required correction:**

- Choose one package manager and one committed lockfile as the repository's source of dependency resolution.
- Update CI setup/install steps to use the matching frozen/immutable lockfile mode (for example, Bun with `bun install --frozen-lockfile`, if supported by the repository's Bun version).
- Align documented local commands and CI with that package manager.
- Do not delete or regenerate the lockfile without checking the package manifest and lockfile format/version.

**Acceptance:** CI fails if the lockfile and package manifest are inconsistent and does not resolve floating dependency versions.

### 15.6 Audit obsolete Firebase/AI Studio files

**Observed:** `firebase-applet-config.json` and `metadata.json` remain in the repository and contain old Firebase/AI Studio environment references.

**Required correction:**

- Search all workflows, scripts, source, package scripts and tooling to determine whether either file is still consumed.
- If not required by an active tool, remove them and any obsolete related configuration safely.
- If a file is still required, document its consumer and remove only obsolete fields/values that are no longer valid.
- Do not remove Google Search Console verification files or other unrelated site-verification assets.

**Acceptance:** every remaining Firebase/AI Studio artifact has a documented active purpose; otherwise obsolete files/references are removed.

### 15.7 Correction-pass completion report

After pushing the correction pass to Development, Gemini must report:

1. commit SHA and complete changed-file list;
2. how each finding 15.1–15.6 was addressed, with file/line references;
3. regression tests added and exact commands/results;
4. lockfile/package-manager decision and frozen CI install evidence;
5. a repository-wide search result for the retired hostname and Firebase/AI Studio references;
6. confirmation that production deployment, Cloudflare provisioning, billing, DNS and nameservers were not changed.

Do not trigger production deployment. The reviewer will inspect the correction commit and then request approval before running manual GitHub verification workflows, because those workflows consume Actions minutes.

## 16. Follow-up independent audit — three remaining corrections (2026-12-31)

A subsequent inspection of the pushed Development source found that the prior correction-pass report overstated completion. The six items above must not be treated as accepted merely because a local report says they passed. The following three focused corrections remain required, and Gemini owns all three in one sequential correction pass:

### 16.1 Regenerate and verify the Bun lockfile

**Observed:** the root workspace dependency declarations in `bun.lock` still include retired packages such as Express, PostgreSQL (`pg`), Drizzle ORM/Kit, cookie-parser and their type packages, although these are absent from the current `package.json`. The lockfile also classifies `tsx` differently from the manifest.

**Required:** regenerate/update `bun.lock` from the current `package.json` using the repository's pinned Bun version. Do not restore obsolete dependencies just to match the stale lockfile. Commit the resulting lockfile and run `bun install --frozen-lockfile` against the exact final committed tree. Report the command's actual exit status and ensure it does not modify the lockfile.

**Acceptance:** manifest and lockfile root declarations agree; no retired direct dependencies remain; frozen installation succeeds without changing tracked files.

### 16.2 Enforce an explicit preview Turnstile hostname policy

**Observed:** `wrangler.toml` sets `TURNSTILE_REQUIRED = "true"` for preview but does not define `ALLOWED_TURNSTILE_HOSTNAMES`. In `src/worker/turnstile.ts`, missing allowlist currently fails closed only when `ENVIRONMENT === "production"`. Consequently, a successful Siteverify response from an otherwise unexpected hostname can pass in preview.

**Required:** decide and document the actual preview hostname policy, configure the correct allowlist for preview, and make enforced environments fail closed when the required allowlist is absent. Do not guess a wildcard or assume all preview deployment URLs share one hostname. Ensure local tests remain practical without weakening preview/production enforcement.

**Tests:** missing preview allowlist fails closed; unexpected preview hostname is rejected; explicitly allowed preview hostname succeeds; production enforcement remains intact.

### 16.3 Require exact raw Turnstile action equality

**Observed:** `src/worker/turnstile.ts` trims `data.action` before comparing it with `expectedAction`. This accepts whitespace-padded values such as `" create_quiz "`, despite the requirement for exact action matching.

**Required:** compare the raw Siteverify action string directly with `expectedAction`. Do not trim or normalize the returned action. Missing, empty, whitespace-padded, or otherwise mismatched values must fail closed.

**Tests:** exact `create_quiz` succeeds; `" create_quiz "` and `"create_quiz "` fail; missing, empty and wrong actions continue to fail.

### 16.4 Ownership, sequence and completion report

Gemini owns all three corrections above. Complete them in one coherent pass on the existing `Development` branch. Do not create another working branch. ChatGPT will independently review the pushed source after Gemini finishes; do not make concurrent edits.

The completion report must include:

1. final commit SHA and complete changed-file list;
2. exact lockfile regeneration command and frozen-install result on the final committed tree;
3. the chosen preview hostname policy and the exact configured hostnames (no secrets);
4. code/test references proving preview allowlist enforcement and raw exact action matching;
5. regression test commands and actual results;
6. confirmation that no production deployment, Cloudflare provisioning, billing activation, DNS or nameserver changes were made.

Do not trigger GitHub Actions workflows as part of this pass; they consume the user's limited Actions minutes. Ask before running manual verification workflows. Production deployment, Cloudflare resource creation, billing and DNS remain separately gated by explicit user approval.
