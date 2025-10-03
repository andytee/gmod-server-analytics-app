# GMod Server Analytics App

This is a simple Next.js application that serves as a starting point for building web applications using React and TypeScript.

## Getting Started

To get started with this project, follow the instructions below.

### Prerequisites

Make sure you have the following installed on your machine:

- Node.js (version 12 or later)
# gmod-server-analytics-app

Lightweight analytics and leaderboards UI for Garry's Mod servers — built with Next.js, TypeScript, Tailwind CSS and Prisma.

**What it does**
- **Dashboard & Leaderboards**: pages that display server stats, wins and scores leaderboards.
- **Server integrations**: fetches Steam persona data and reads two databases (motm wins and score tracker) via Prisma/raw SQL.

**Tech stack**
- **Frontend**: Next.js + React + TypeScript
- **Styling**: Tailwind CSS
- **ORM**: Prisma
- **Database**: MySQL/MariaDB (Prisma + raw SQL for cross-database queries)

**Quick Start (local)**
- **Clone**: `git clone <repo-url>`
- **Enter project**: `cd gmod-server-analytics-app`
- **Install**: `npm install`
- **Environment**: create a `.env` file at project root (see example below)
- **Generate Prisma client** (if you change Prisma schema): `npx prisma generate`
- **Run dev server**: `npm run dev` — open `http://localhost:3000`

Important: Prisma generated clients
---------------------------------

This project requires generated Prisma clients for its datasources before building or running the app. See `prisma/GENERATED_CLIENTS.md` for details. In short, run:

```bash
npx prisma generate --schema=prisma/wins.schema.prisma
npx prisma generate --schema=prisma/scores.schema.prisma
```

Then rebuild script artifacts:

```bash
npm run build:scripts
npm run build
```

**Important environment variables**
Create a `.env` with at least:

```
DATABASE_URL_MOTM=YOUR MOTM DATABASE
DATABASE_URL_SCORES=YOUR SCORES DATABASE
STEAM_API_KEY=YOUR_STEAM_WEB_API_KEY
```

- **`DATABASE_URL_MOTM`**: main MOTM/wins database used by Prisma.
- **`DATABASE_URL_SCORES`**: score tracker DB (the app performs cross-database SELECTs when both DBs are on the same server).
- **`STEAM_API_KEY`**: (server-side) Steam Web API key for fetching personas.

Note: On production hosts set these as encrypted/secret environment variables (not checked into source control).

**APIs and pages**
- `src/pages/api/playerwins.ts` — returns paginated wins data (Prisma-based).
- `src/pages/api/scores.ts` — returns paginated scores (cross-database SELECT via Prisma raw SQL).
- `src/pages/leaderboards/ttt.tsx` — TTT leaderboards page (Wins / Scores tabs).

**Developer notes**
- The app uses a single Prisma client (see `src/lib/prisma.ts`). Cross-database reads rely on fully-qualified table names and require both DBs to be on the same server with appropriate privileges.
- If you need a second Prisma client for the scores DB (different server), create a separate Prisma schema (e.g. `prisma-scores/schema.prisma`) and generate a second client.
- If `npx prisma generate` errors on Windows due to file locks, stop running Node/Next dev servers and retry, or reboot.

Multi-database (typed multi-client) workflow
-------------------------------------------

This project supports using a typed Prisma client per datasource. We provide a second schema at `prisma/scores/schema.prisma` which generates a client into `prisma/scores/generated/scores-client`.

To generate both clients locally run:

```bash
# generate the main (wins) client
npx prisma generate --schema=prisma/wins.schema.prisma
# generate the scores client
npx prisma generate --schema=prisma/scores.schema.prisma
```

After generating, rebuild scripts so TypeScript picks up the generated wrappers:

```bash
npm run build:scripts
```

Scripts and server-side routes will import the typed scores client via `src/lib/prismaScores.ts`. If the generated client is missing the code will fall back to a raw `DATABASE_URL_SCORES` connection in some scripts, but the typed client is recommended for safety and maintainability.


**UI / Components**
- `src/components/PlayerWinsTable.tsx` — wins leaderboard component
- `src/components/PlayerScoresTable.tsx` — scores leaderboard component (supports `asOf` display)
- `src/components/*` — other reusable UI components

**Contributing**
- Create a branch: `git checkout -b feat/your-feature`
- Make changes, run lint/tests (if present), then open a PR.

**License**
- MIT
