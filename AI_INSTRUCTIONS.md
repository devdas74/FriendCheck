# FriendCheck — AI Implementation Instructions

**Repository:** devdas74/FriendCheck  
**Authoritative source branch:** Development  
**Product requirements:** PRODUCT_SPEC.md  
**Current execution plan:** IMPLEMENTATION_PLAN.md
**Architecture specification:** docs/ACCOUNTLESS_CREATOR_SPACE.md
**Historical brief (archive-only):** docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md

## 1. Source of truth and branch policy

Documentation authority: `PRODUCT_SPEC.md` defines product behaviour; `IMPLEMENTATION_PLAN.md` defines current backlog/status; `docs/ARCHITECTURE.md` describes the implemented system; `docs/VERIFICATION.md` records test evidence; `docs/ACCOUNTLESS_CREATOR_SPACE.md` defines Creator Space architecture; this file defines agent and workflow rules. `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md` is historical/archive-only and must not be followed as an active implementation assignment.

- The GitHub Development branch is the single source of truth.
- Perform implementation, testing, security fixes, maintenance and documentation updates directly on Development.
- Do not create a second source repository or working branch.
- Do not modify archival backup branches.
- Keep all meaningful implementation decisions and verification results documented in the repository.
- Do not commit secrets, API tokens, recovery codes, session credentials, production data or database exports.

## 2. ChatGPT is the implementation lead

The user has transferred the remaining FriendCheck implementation from the prior ChatGPT-led phase to ChatGPT. The user remains product owner and final authority for material product and production decisions.

- ChatGPT is authorized to inspect, create, edit, replace and remove application source, tests, additive migrations and documentation on Development as required by the approved plan.
- Work incrementally through the approved phases; do not repeat completed implementation.
- ChatGPT should make routine technical choices within the approved architecture without stopping for repeated approvals.
- Workflow changes may be made when required by the plan, but manual workflow runs require explicit user approval.
- Never claim a fix is complete until the resulting source and relevant test evidence have been inspected.

## 3. Implementation ownership and verification

ChatGPT is responsible for implementation, focused testing, documentation, and independent inspection of its own changes on Development.

- Do not delegate implementation back to ChatGPT or allow multiple agents to edit the same files concurrently.
- The user approves material product changes, production actions, and manual workflow runs.
- Routine engineering choices that preserve approved invariants are delegated to ChatGPT.
- Never claim an issue is fixed until the resulting source and relevant test evidence have been inspected.

## 4. Approved infrastructure direction

Primary target:

- Cloudflare Pages for hosting.
- Cloudflare Pages Functions for server-side API routes.
- Cloudflare D1 for SQLite storage.
- Cloudflare Turnstile Free for proportionate bot challenges, verified server-side.
- GitHub Development as source of truth.
- Manually triggered GitHub Actions and Wrangler for deployment.

The Devdas74 domain structure is important:

- devdas74.com remains the central landing page.
- friendcheck.devdas74.com is the intended FriendCheck hostname.
- livestagix.devdas74.com and all existing LiveStagix infrastructure remain untouched.
- Keep the current DNS provider and nameservers. Add only the FriendCheck CNAME after the user approves the deployment/domain step.

The backend-free quiz/result share-link design is a fallback only. Do not substitute it for the approved backend architecture without the user's approval.

## 5. No-payment and no-billing policy

The target is a genuine $0 Cloudflare Free implementation, with domain registration/renewal treated separately.

- Do not add a payment card.
- Do not activate Workers Paid, Cloudflare billing, or another paid plan.
- Do not enable paid or usage-billed products such as R2 under this plan.
- Do not use paid APIs or paid email delivery.
- If any required operation asks for payment details, billing activation or a paid upgrade, stop and report the exact blocker.
- Do not silently accept charges, upgrade plans or work around a free-tier restriction by enabling billing.
- Re-check current quotas and account requirements against official provider documentation before deployment.

## 6. Product and security guardrails

Treat PRODUCT_SPEC.md and the security requirements in docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md as mandatory.

At minimum:

- Keep correct answers and creator-only data server-side.
- Calculate scores and submission timing in trusted backend code.
- Never trust client-supplied scores, correctness flags or duration.
- Protect creator dashboards and every privileged API route with server-side authorization.
- Generate high-entropy recovery codes, display them once and store only secure verifiers.
- Use secure, HttpOnly cookies and hashed session tokens.
- Apply strict server-side validation, safe SQL prepared statements, persistent/platform-supported rate limits and proportionate abuse controls.
- Verify Turnstile tokens server-side.
- Enforce the 30-day deletion/restore policy using server time.
- Do not claim person-level duplicate prevention without identity verification.
- Keep privacy disclosures accurate, including cookies, IP-derived abuse controls, retention and backup limitations.
- D1 is SQLite, not PostgreSQL. Do not carry over PostgreSQL-only SQL or locking assumptions. Test concurrency with atomic SQL operations, constraints and transactions/batches.

## 7. Deployment and publishing controls

- Verification workflows must not deploy.
- Deployment must be a separate manually triggered workflow.
- Do not enable automatic production deployment on every Development commit.
- Do not connect the FriendCheck custom domain until the user has reviewed the implementation and explicitly approved the deployment/domain step.
- Do not change nameservers or existing Devdas74/LiveStagix DNS records.
- Do not provision production resources, create paid services or activate billing without explicit user approval.
- A passing build, test workflow or ChatGPT preview is not production approval.

## 8. Required completion report

After the one-pass implementation, ChatGPT must report:

- final architecture and service choices;
- important files created, changed and removed;
- database schema and migration instructions;
- required environment variables/secrets by name only;
- local development commands;
- every test/check executed and its actual result;
- security properties verified and not verified;
- known issues and free-tier quota risks;
- remaining manual Cloudflare setup;
- deployment procedure and the production approval gate.

Do not mark the work complete based only on code generation or a successful frontend build.

## 9. Required ChatGPT correction pass after independent audit

The initial Cloudflare rewrite has been pushed and independently reviewed. Before the implementation can be accepted, ChatGPT must complete the six-item correction pass in section 15 of `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md`.

ChatGPT owns this pass. ChatGPT must not edit overlapping files while ChatGPT is working.

Required outcomes:

1. Turnstile Siteverify must require an exact, non-empty expected `action` and exact configured hostname. Missing, empty or mismatched values fail closed. Add regression tests for each case.
2. Remove retired `https://friendcheck.ai.studio` from all active defaults, tests and runtime configuration. Use `https://friendcheck.devdas74.com` for production/canonical fallback and `http://localhost:5173` for local development. Preserve historical references only when explicitly labelled historical.
3. Production deployment must stop before build when `VITE_TURNSTILE_SITE_KEY` is missing/blank. This is the public Site Key and may be a GitHub Actions repository variable. The Turnstile Secret Key must remain a server-side Cloudflare secret and must never appear in Vite variables, build assets, Git or logs.
4. Add `tests/d1-runtime.test.ts` to backend verification, using isolated local/test D1 and synthetic data only. No verification workflow may access production D1.
5. Replace non-frozen `npm install --no-package-lock` with deterministic dependency installation using the package manager and committed lockfile selected by the project. CI must use its frozen/immutable mode.
6. Audit `firebase-applet-config.json` and `metadata.json` plus all Firebase/AI Studio references. Remove obsolete files/configuration only if no active tooling consumes them; otherwise document the consumer and retain only what is necessary.

After the correction commit, provide a file-by-file report, regression tests and exact command results, lockfile/frozen-install evidence, repository-wide searches for stale origins/Firebase references, and the commit SHA. Do not deploy, provision Cloudflare resources, change DNS/nameservers, activate billing or create paid services. Manual verification workflows require user approval before triggering because they consume GitHub Actions minutes.

## 10. Mandatory follow-up correction pass — three findings

The latest independent source audit found three remaining issues documented in section 16 of `docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md`. ChatGPT owns all three; ChatGPT is the independent reviewer and must not edit the same files concurrently.

1. **Bun lockfile:** regenerate `bun.lock` from the current `package.json` using the pinned Bun version. Remove stale direct dependencies from the root lockfile declarations; do not reintroduce obsolete Express/PostgreSQL/Drizzle packages. Run `bun install --frozen-lockfile` on the exact final committed tree and report the actual result. The lockfile must remain unchanged by the frozen install.
2. **Preview Turnstile hostname policy:** define the actual preview hostname(s), configure `ALLOWED_TURNSTILE_HOSTNAMES` appropriately, and make every environment where Turnstile is enforced fail closed if its required allowlist is absent. Add tests for missing allowlist, unexpected preview hostname, allowed preview hostname, and preserved production enforcement. Do not use an unjustified wildcard.
3. **Exact action matching:** compare raw `data.action` directly with `expectedAction`; do not trim or normalize. Add regression tests proving whitespace-padded values are rejected, while exact matching continues to succeed.

Work directly on the existing `Development` branch. Do not create another working branch. Update implementation/verification documentation to match the final code. Provide the final commit SHA, changed-file list, exact commands and results, preview hostname policy, and test evidence.

Do not trigger GitHub Actions, deploy, provision Cloudflare resources, activate billing, or change DNS/nameservers. Manual workflows and all production/domain steps require the user's explicit approval.

## 11. Accountless Creator Space implementation assignment

The user has approved the Creator Space product direction and has assigned ChatGPT as the primary implementation agent for this major project. The complete implementation specification is:

- PRODUCT_SPEC.md, section 12 — approved product behavior.
- docs/ACCOUNTLESS_CREATOR_SPACE.md — complete architecture, implementation sequence, security requirements, migration plan, and acceptance criteria.
- docs/ARCHITECTURE.md, section 10 — architecture summary.
- IMPLEMENTATION_PLAN.md — project execution and checkpoints.

**ChatGPT must follow these repository documents as the implementation plan.** Do not ask the user to restate the plan or provide a separate prompt. Do not stop for approval for routine technical choices that preserve the approved behavior.

### 11.1 Scope and ownership

ChatGPT owns the major Creator Space implementation on the existing Development branch. This includes source, tests, additive D1 migrations, API routes, UI integration, and affected documentation as required by the approved specification.

Work incrementally through the documented phases. Inspect the current source, schema, APIs, and tests before choosing exact table names, route shapes, or component boundaries. The logical schema and API names in the architecture document are design guidance; ChatGPT may choose better exact names if the approved invariants are preserved.

Do not create another working branch. Do not modify Stable/main or archival branches.

### 11.2 Technical autonomy

ChatGPT is expected to make ordinary engineering decisions independently, including:

- Exact table/column names and normalized relationships.
- API route names and request/response shapes.
- Component boundaries and UI composition.
- Cryptographic implementation details selected after inspecting existing utilities and Workers constraints.
- Indexes, constraints, transaction patterns, and migration organization.
- Test organization, helper abstractions, and safe implementation refinements.
- Efficient polling/backoff and server-refresh behavior within the Free-tier budget.

Keep documentation synchronized with verified implementation decisions. Distinguish proposed design from implemented and tested behavior.

### 11.3 Mandatory invariants

Do not violate these decisions:

- One Creator Space is the ownership boundary.
- Multiple linked devices remain simultaneously usable.
- Each device has its own independently revocable session.
- QR pairing requires explicit approval by an already-authorized device.
- QR credentials are temporary and one-time; they are not recovery keys or permanent sessions.
- Recovery uses a separate high-entropy recovery key.
- D1 is authoritative for synchronized creator data.
- Existing per-quiz recovery remains functional during migration.
- Legacy quizzes require explicit per-quiz ownership proof and user confirmation; never auto-merge from a shared cookie.
- Personal participant history stays separate from creator-side participant records.
- Local-data import is explicit, validated, deduplicated, and safe to retry.
- Stale updates must not silently overwrite newer server state.
- Cross-Space access is denied server-side.
- No mandatory email, phone, password, external identity provider, paid infrastructure, payment, or billing.
- No production changes without separate explicit approval.

### 11.4 Escalation — stop only for genuine blockers

ChatGPT should stop and report when it encounters:

- A contradiction with an approved product decision.
- A security or data-integrity defect that requires changing the architecture.
- An unavoidable risk to existing quiz ownership, creator access, recovery, or participant data.
- A required capability that cannot be delivered reliably within the Cloudflare Free constraints.
- A need for paid infrastructure, an external identity provider, email/SMS, or payment integration.
- An irreversible production-impacting operation.
- A product decision that cannot safely be inferred from the documented requirements.

The report must explain the exact issue, evidence, impact, and viable alternatives. Do not stop merely because an ordinary implementation detail was not specified; choose the safest maintainable option and document it.

### 11.5 Checkpoints and verification

At each major phase, ChatGPT must:

1. Implement the phase and its tests.
2. Run focused tests and relevant existing regression tests.
3. Inspect the resulting diff.
4. Update the architecture/implementation documentation where behavior or schema has become concrete.
5. Report changed files, migration details, exact commands/results, unresolved risks, and commit SHA.

Do not claim a phase complete because code was written. A phase is complete only after its acceptance criteria are verified.

Avoid unnecessary GitHub Actions runs to conserve the user's minutes. Do not trigger workflows without the user's approval. Use local checks where available, then request approval when a manual workflow is genuinely needed.

### 11.6 Implementation ownership and file discipline

ChatGPT owns the implementation and must inspect each checkpoint against its acceptance criteria. Do not claim completion without reproducible evidence. The user remains the product owner and approves material product or production decisions.

## 11.7 Production boundary

All implementation and testing occur on Development with isolated local/test data. Do not run Development migrations against production D1. Do not deploy, provision Cloudflare resources, change DNS/nameservers, activate billing, or modify production configuration without separate explicit user approval.
