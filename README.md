# FriendCheck

A mobile-first social quiz website. Create a quiz about yourself, share a link with friends (no accounts required), and review scores and answers in a protected creator dashboard.

## Current Status (Stage 1 Complete)

- **Frontend:** React 19 + TypeScript + Vite 6 + Tailwind CSS v4 (existing UI prototype preserved).
- **Backend:** Express (`server.ts`) mounting Vite middleware in development and serving `dist/` in production on port `3000`.
- **Database:** Google AI Studio Cloud SQL for PostgreSQL (Developer Edition) — instance `ai-studio-c1739b07` in project `cohesive-chain-l2w8r` (`asia-southeast1`, PostgreSQL 18.7).
- **Schema & ORM:** Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`, `src/db/drizzle.config.ts`).

See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for verified integration details, schema structure, security invariants, billing boundaries, and the staged roadmap.

## Commands

- `npm run dev` — Start Express + Vite dev server on `http://0.0.0.0:3000`
- `npm run build` — Build frontend bundle into `dist/`
- `npm run start` — Start production Express server serving `dist/` and `/api/*`
- `npm run lint` — Type-check with TypeScript (`tsc --noEmit`)
