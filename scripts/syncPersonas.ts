#!/usr/bin/env ts-node
import { PrismaClient } from '@prisma/client';
import { fetchSteamPersonas, toSteamID64 } from '../src/utils/fetchSteamPersonas';
import { prismaScores } from '../src/lib/prismaScores';

const prisma = new PrismaClient();

async function acquireLock(): Promise<boolean> {
  try {
    const res: any = await prisma.$queryRawUnsafe("SELECT GET_LOCK('persona_sync', 0) as got");
    // res may be [{ got: 1 }] or similar depending on driver
    const val = Array.isArray(res) && res[0] ? res[0].got ?? Object.values(res[0])[0] : null;
    return Number(val) === 1;
  } catch (e) {
    console.error('Lock check failed', e);
    return false;
  }
}

async function releaseLock() {
  try {
    await prisma.$queryRawUnsafe("SELECT RELEASE_LOCK('persona_sync')");
  } catch (e) {
    console.warn('Failed to release lock', e);
  }
}

async function main() {
  const STEAM_API_KEY = process.env.STEAM_API_KEY;
  if (!STEAM_API_KEY) {
    console.error('STEAM_API_KEY not set; aborting');
    process.exit(1);
  }

  const acquired = await acquireLock();
  if (!acquired) {
    console.log('Another persona sync is running; exiting.');
    process.exit(0);
  }

  try {
    const BATCH = parseInt(process.env.PERSONA_BATCH || '100', 10);
    const STALE_DAYS = parseInt(process.env.PERSONA_STALE_DAYS || '7', 10);
    const CANDIDATE_LIMIT = parseInt(process.env.NAME_SEARCH_CANDIDATE_LIMIT || '5000', 10);

    const staleCutoff = new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000);

    // DISCOVERY: find new steam IDs in source tables and insert into players as placeholders
    console.log('Discovery: finding new steam IDs in source tables');
    try {
      // Collect distinct raw IDs from source tables
      const winsDistinct: any[] = await prisma.$queryRawUnsafe('SELECT DISTINCT steam FROM motm_playerwins LIMIT ?', CANDIDATE_LIMIT);
      let scoresDistinct: any[] = [];
      if (prismaScores) {
        try {
          const rows = await prismaScores.playerScores.findMany({ take: CANDIDATE_LIMIT, select: { steamid: true } });
          scoresDistinct = rows.map((r: any) => ({ steamid: r.steamid }));
        } catch (e) {
          console.warn('Failed to read player_scores from scores client', e);
          scoresDistinct = [];
        }
      } else {
        scoresDistinct = await prisma.$queryRawUnsafe('SELECT DISTINCT steamid FROM player_scores LIMIT ?', CANDIDATE_LIMIT);
      }
      const rawIds = new Set<string>();
      for (const w of winsDistinct) if (w && w.steam) rawIds.add(String(w.steam));
      for (const s of scoresDistinct) if (s && s.steamid) rawIds.add(String(s.steamid));

      const toInsert: string[] = [];
      for (const id of Array.from(rawIds)) {
        try {
          const s64 = toSteamID64(id);
          if (s64) toInsert.push(s64);
        } catch (e) {
          // ignore
        }
      }

      // Upsert placeholders into players with null persona fields so sync can pick them up
      if (toInsert.length > 0) {
        const placeholders: string[] = [];
        const params: any[] = [];
        const nowPlaceholder = null; // keep persona fields null for initial discovery
        for (const s64 of toInsert) {
          placeholders.push('(?, ?, ?, ?)');
          params.push(s64, null, null, nowPlaceholder);
        }
        const sql = `INSERT INTO players (steam64, personaname, avatar, persona_last_updated) VALUES ${placeholders.join(', ')} ON DUPLICATE KEY UPDATE steam64=VALUES(steam64)`;
        try {
          await prisma.$queryRawUnsafe(sql, ...params);
          console.log(`Discovery: upserted ${toInsert.length} player placeholders`);
        } catch (e) {
          console.warn('Discovery: failed to upsert player placeholders', e);
        }
      } else {
        console.log('Discovery: no new steam IDs found');
      }
    } catch (e) {
      console.warn('Discovery failed, continuing to sync players table only', e);
    }

    // SYNC: select stale players from players table and fetch personas for them
    console.log('Sync: selecting stale players from players table');
    let stalePlayers: any[] = [];
    try {
      stalePlayers = await prisma.$queryRawUnsafe(
        'SELECT steam64 FROM players WHERE persona_last_updated IS NULL OR persona_last_updated < ? ORDER BY persona_last_updated IS NULL DESC, persona_last_updated ASC LIMIT ?',
        staleCutoff,
        CANDIDATE_LIMIT
      );
    } catch (e) {
      console.error('Failed to select stale players from players table', e);
      stalePlayers = [];
    }

    const steam64s = stalePlayers.map(r => r && r.steam64).filter(Boolean) as string[];
    console.log(`Found ${steam64s.length} stale players to update`);

    // Batch fetch personas and upsert into Player table
    for (let i = 0; i < steam64s.length; i += BATCH) {
      const batch = steam64s.slice(i, i + BATCH);
      try {
        const personas = await fetchSteamPersonas(batch);
        const now = new Date();

        // Upsert into players table using raw SQL (MySQL ON DUPLICATE KEY UPDATE)
        const upsertValues: string[] = [];
        const params: any[] = [];
        for (const s64 of Object.keys(personas)) {
          const p = personas[s64];
          upsertValues.push('(?, ?, ?, ?)');
          params.push(s64, p.personaname ?? null, p.avatar ?? null, now);
        }
        if (upsertValues.length > 0) {
          const sql = `INSERT INTO players (steam64, personaname, avatar, persona_last_updated) VALUES ${upsertValues.join(', ')} ON DUPLICATE KEY UPDATE personaname=VALUES(personaname), avatar=VALUES(avatar), persona_last_updated=VALUES(persona_last_updated)`;
          try {
            await prisma.$queryRawUnsafe(sql, ...params);
          } catch (e) {
            console.error('Failed to upsert players via raw SQL', e);
          }
        }

        // Update source tables (motm_playerwins and player_scores) to cache persona fields where steam matches
        for (const s64 of batch) {
          const p = personas[s64];
          if (!p) continue;
          try {
            // Update motm_playerwins where steam contains the steam64
            await prisma.$queryRawUnsafe(
              'UPDATE motm_playerwins SET personaname = ?, avatar = ?, persona_last_updated = ? WHERE steam LIKE ?',
              p.personaname ?? null,
              p.avatar ?? null,
              now,
              `%${s64}%`
            );
          } catch (e) {
            console.warn('Failed to update motm_playerwins for', s64, e);
          }
          try {
            // Update player_scores where steamid contains the steam64
            try {
              await prismaScores.$executeRawUnsafe(
                'UPDATE player_scores SET personaname = ?, avatar = ?, persona_last_updated = ?, steam64 = ? WHERE steamid LIKE ? OR steamid = ?',
                p.personaname ?? null,
                p.avatar ?? null,
                now,
                s64,
                `%${s64}%`,
                s64
              );
            } catch (e) {
              console.warn('Failed to update player_scores for', s64, e);
            }
          } catch (e) {
            console.warn('Failed to update player_scores for', s64, e);
          }
        }

        console.log(`Processed batch ${i / BATCH + 1}: upserted ${Object.keys(personas).length} players`);
      } catch (e) {
        console.error('Error processing batch', e);
        // Consider implementing backoff/retry here
      }
    }

    console.log('Persona sync complete');
  } finally {
    await releaseLock();
    await prisma.$disconnect();
  }
}

main().catch(err => { console.error('Sync failed', err); process.exit(1); });
