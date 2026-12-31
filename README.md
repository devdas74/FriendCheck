# FriendCheck

FriendCheck is a mobile-first social quiz website. Creators make quizzes about themselves, share links with friends, and view participant scores and answers in a private creator dashboard. Participants do not need accounts.

## Current project status

The existing Development source is the pre-migration Express/PostgreSQL implementation. A complete rewrite to Cloudflare Pages + Pages Functions + D1 has been approved but has **not** yet been implemented or deployed.

Do not assume the old architecture documentation or local commands describe the approved target.

## Start here

Read these documents before making implementation changes:

1. [AI implementation instructions](AI_INSTRUCTIONS.md)
2. [Product specification](PRODUCT_SPEC.md)
3. [Implementation plan](IMPLEMENTATION_PLAN.md)
4. [Complete Cloudflare + Gemini implementation brief](docs/CLOUDFLARE_GEMINI_IMPLEMENTATION.md)

The detailed implementation brief is the technical source for the approved Cloudflare architecture, no-billing rules, Gemini one-pass implementation, security requirements, testing, deployment gates and independent review process.

## Repository rules

- GitHub Development is the source of truth and normal working branch.
- Gemini is authorized to implement the complete rewrite in one coherent pass.
- ChatGPT independently reviews Gemini's work, fixes small isolated defects, and returns major rewrites to Gemini.
- Do not modify archival backup branches.
- Do not deploy production or change Devdas74 DNS without explicit user approval.
- Do not add payment information, activate billing, or introduce paid services.

## Domain structure

- devdas74.com — central Devdas74 landing page; leave current hosting and DNS unchanged.
- friendcheck.devdas74.com — intended FriendCheck hostname; connect only after implementation review and approval.
- livestagix.devdas74.com — independent LiveStagix project; leave untouched.

## Product requirements

See [PRODUCT_SPEC.md](PRODUCT_SPEC.md). Product behaviour remains authoritative during the technical rewrite. The backend-free share-link design is a fallback only, not the approved primary architecture.
