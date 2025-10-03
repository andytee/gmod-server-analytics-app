Persona Sync - design and runbook

This directory contains a Persona sync worker that populates and maintains a central `players` table with Steam persona information (personaname, avatar, persona_last_updated). It also updates cached persona fields on the `motm_playerwins` and `player_scores` tables.

How it works
1. Discovery: `scripts/discoverPlayers.ts` finds raw Steam IDs in source tables that are not yet present in `players` and inserts placeholders (no Steam API calls).
2. Sync: `scripts/syncPlayers.ts` selects stale entries from `players`, batches Steam API calls, and updates `players` with persona data.
3. Optional: source tables (`motm_playerwins`, `player_scores`) are still updated by the older sync, but with the new flow you can stop updating them and rely on `players` for persona data.

Deployment
- The repo includes a systemd unit and timer in `deploy/systemd/` that runs the *sync* job. The discovery job is intentionally separated so you can schedule it less frequently.
 - The repo includes a systemd unit and timer in `deploy/systemd/` that runs the *sync* job. The discovery job is intentionally separated so you can schedule it less frequently.
- Copy `deploy/systemd/persona-sync.service` and `deploy/systemd/persona-sync.timer` to `/etc/systemd/system/` on the server, then:

  sudo systemctl daemon-reload
  sudo systemctl enable --now persona-sync.timer
  sudo systemctl status persona-sync.timer

Scheduling recommendations
- Run `syncPlayers` nightly (systemd timer provided). This keeps personas fresh.
- Run `discoverPlayers` less frequently (daily or weekly) depending on player churn. You can create a separate systemd timer or cron job for discovery, e.g. weekly.

Environment
- Put secrets in `/etc/default/gmod-server-analytics-app` with content like:

  STEAM_API_KEY=xxxxx
  DATABASE_URL_MOTM=mysql://user:pass@host:3306/dink_ttt_motm
  DATABASE_URL_SCORES=mysql://user:pass@host:3306/dink_ttt_scoretracker
  PERSONA_BATCH=100
  PERSONA_STALE_DAYS=7
  NAME_SEARCH_CANDIDATE_LIMIT=5000

Multi-database (Prisma multi-client) notes
-----------------------------------------

This project supports multiple databases (motm and scores). For maintainability we use a typed Prisma client per datasource. The scores client is defined under `prisma/scores/schema.prisma` and will generate a client into `prisma/scores/generated/scores-client`.

When you add or change the schema for the scores DB, regenerate the client before running scripts/APIs:

```bash
# generate motm client (main schema)
npx prisma generate --schema=prisma/schema.prisma
# generate scores client
npx prisma generate --schema=prisma/scores/schema.prisma
```

The scripts and API routes will prefer the typed scores client (`src/lib/prismaScores.ts`) when available. If the generated client is not present, scripts fall back to a raw `DATABASE_URL_SCORES` connection or raw SQL, but the typed client is recommended for maintainability.


Example CRON/systemd for discovery (weekly)
Create `/etc/systemd/system/persona-discover.timer` with an appropriate OnCalendar or add a crontab entry:

  # run weekly at 04:00 UTC
  0 4 * * 0 cd /opt/gmod-server-analytics-app && /usr/bin/node dist/scripts/discoverPlayers.js >> /var/log/gmod/persona-discover.log 2>&1

Installing systemd units (sync + discovery)
1. Copy the unit and timer files to `/etc/systemd/system/`:

```bash
sudo cp deploy/systemd/persona-sync.service /etc/systemd/system/
sudo cp deploy/systemd/persona-sync.timer /etc/systemd/system/
sudo cp deploy/systemd/persona-discover.service /etc/systemd/system/
sudo cp deploy/systemd/persona-discover.timer /etc/systemd/system/
```

2. Reload systemd and enable timers:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now persona-sync.timer
sudo systemctl enable --now persona-discover.timer
sudo systemctl status persona-sync.timer persona-discover.timer
```

3. Check logs:

```bash
sudo journalctl -u persona-sync.service -f
sudo journalctl -u persona-discover.service -f
```

Using package.json scripts (build & run)
- Build TypeScript scripts to `dist/`:

```bash
npm run build:scripts
```

- Run discovery or sync directly (after build):

```bash
npm run discover:run
npm run sync:run
```

Or run directly with ts-node for development:

```bash
npm run discover:ts
npm run sync:ts
```

Notes
- The script uses a DB-level GET_LOCK to avoid concurrent runs.
- If your Prisma client types are out-of-sync with the schema, the script uses raw SQL for updates so it doesn't rely on regenerated Prisma types.
- Run the script manually once to verify:

  node dist/scripts/syncPersonas.js

Rollout strategy
1. Apply schema changes and migrate (add `players` table and persona columns).
2. Build/compile the sync script to `dist/` and copy to the server.
3. Run the script manually and verify DB updates.
4. Enable systemd timer for nightly runs.
