#!/usr/bin/env ts-node
import { PrismaClient } from '@prisma/client';
import { fetchSteamPersonas } from '../src/utils/fetchSteamPersonas';

const prisma = new PrismaClient();

async function acquireLock(): Promise<boolean> {
  try {
    const res: any = await prisma.$queryRawUnsafe("SELECT GET_LOCK('persona_sync', 0) as got");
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

    for (let i = 0; i < steam64s.length; i += BATCH) {
      const batch = steam64s.slice(i, i + BATCH);
      try {
        const personas = await fetchSteamPersonas(batch);
        const now = new Date();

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

        console.log(`Processed batch ${i / BATCH + 1}: upserted ${Object.keys(personas).length} players`);
      } catch (e) {
        console.error('Error processing batch', e);
      }
    }

    console.log('Persona sync complete');
  } finally {
    await releaseLock();
    await prisma.$disconnect();
  }
}

main().catch(err => { console.error('Sync failed', err); process.exit(1); });
