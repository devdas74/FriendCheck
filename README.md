# FriendCheck

A mobile-first social quiz website where friends create quick multiple-choice quizzes, share non-expiring links, take quizzes without signing up, compare scores on a live leaderboard, and manage results from a private creator dashboard.

## Features
- **Quiz Creation & Editing**: Starts with 5 questions (up to 10 max) with ready-made prompts, custom questions, private notes revealed after submission, and a **private-by-link** default (optional public listing on Discover).
- **One-Time Recovery Code**: Every published quiz returns a single-use-display recovery code (`FC-XXXX-XXXX-XXXX`) stored only as a salted `scrypt` hash for restoring creator access on any device.
- **Private My Quizzes & Creator Dashboard**: Browser-scoped `HttpOnly` creator cookie lists only quizzes you created or unlocked. Manage stats, live leaderboard, searchable participant answer reviews, read-only answer key, presentation editing, Discover visibility, close/reopen, soft delete, and sign out.
- **Participant Flow**: Open any `?quiz=<slug>` link or paste it into Discover's **Have a quiz link?** box. Optional nickname, server-timed scoring, answer review after submission, own-result persistence, shareable Score Card, copy challenge message, native share, and WhatsApp sharing.
- **Live Public Leaderboard**: Ranked by accuracy, score, and server-measured completion time — individual answer choices stay private.
- **Starter Packs**: Curated editorial starter quizzes run locally for instant exploration.

## Local Development
```bash
npm install
npm run dev      # Express 5 + Vite middleware on http://localhost:3000
npm run lint     # TypeScript check (tsc --noEmit)
npm run build    # Production Vite build
npm test         # Repeatable security & API test suite (requires running server + dev DB)
```

## Documentation
See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for schema details, API endpoints, security invariants, environment boundaries, and known limitations.
