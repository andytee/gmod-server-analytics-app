#!/usr/bin/env ts-node
import { PrismaClient } from '@prisma/client';
import { fetchSteamPersonas, toSteamID64, fromSteamID64 } from '../src/utils/fetchSteamPersonas';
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
  const BATCH = Math.max(10, parseInt(process.env.PERSONA_BATCH || '50', 10));
    const STALE_DAYS = parseInt(process.env.PERSONA_STALE_DAYS || '7', 10);
    const CANDIDATE_LIMIT = parseInt(process.env.NAME_SEARCH_CANDIDATE_LIMIT || '5000', 10);

    const staleCutoff = new Date(Date.now() - STALE_DAYS * 24 * 60 * 60 * 1000);

    // Discovery is handled by a separate discoverPlayers script. Sync will only refresh stale players.

    // SYNC: select stale players from players table and fetch personas for them
    console.log('Sync: selecting stale players from players table');
    console.log(`Sync: staleCutoff=${staleCutoff.toISOString()} (STALE_DAYS=${STALE_DAYS})`);
    let stalePlayers: any[] = [];
    try {
      // Consider rows stale when:
      // - personaname is NULL (placeholder), OR
      // - persona_last_updated is NULL (never updated), OR
      // - persona_last_updated is older than the cutoff.
      // Prioritize placeholders (personaname IS NULL) first, then null timestamps, then oldest timestamps.
      stalePlayers = await prisma.$queryRawUnsafe(
        `SELECT steam64 FROM players
         WHERE personaname IS NULL OR persona_last_updated IS NULL OR persona_last_updated < ?
         ORDER BY (personaname IS NULL) DESC, (persona_last_updated IS NULL) DESC, persona_last_updated ASC
         LIMIT ?`,
        staleCutoff,
        CANDIDATE_LIMIT
      );
    } catch (e) {
      console.error('Failed to select stale players from players table', e);
      stalePlayers = [];
    }


    // Map stale steam64s and attempt to prioritize by motm wins
    let steam64s = stalePlayers.map(r => r && r.steam64).filter(Boolean) as string[];
    console.log(`Found ${steam64s.length} stale players to update`);

    // Optionally skip players that have been marked 'missing' by discovery and are older than X days
    const SKIP_MISSING_DAYS = parseInt(process.env.PERSONA_SKIP_MISSING_DAYS || '30', 10);
    if (SKIP_MISSING_DAYS > 0 && steam64s.length > 0) {
      const skipCutoff = new Date(Date.now() - SKIP_MISSING_DAYS * 24 * 60 * 60 * 1000);
      const playersHasPersonaFetchStatus = await columnExists(prisma, 'players', 'persona_fetch_status');
      if (playersHasPersonaFetchStatus) {
        // Prefer created_at if present; otherwise fall back to persona_last_updated
        const playersHasCreatedAt = await columnExists(prisma, 'players', 'created_at');
        const timeCol = playersHasCreatedAt ? 'created_at' : 'persona_last_updated';
        console.log(`Sync: skipping players with persona_fetch_status='missing' and ${timeCol} < ${skipCutoff.toISOString()} (PERSONA_SKIP_MISSING_DAYS=${SKIP_MISSING_DAYS})`);
        const toSkip = new Set<string>();
        const chunkSize = 500;
        for (let i = 0; i < steam64s.length; i += chunkSize) {
          const chunk = steam64s.slice(i, i + chunkSize);
          const params = chunk.map(() => '?').join(',');
          try {
            const rows: any[] = await prisma.$queryRawUnsafe(
              // persona_fetch_status must be 'missing' and the chosen time column older than cutoff
              `SELECT steam64 FROM players WHERE steam64 IN (${params}) AND persona_fetch_status = 'missing' AND ${timeCol} < ?`,
              ...chunk,
              skipCutoff
            );
            for (const r of rows) if (r && r.steam64) toSkip.add(String(r.steam64));
          } catch (e) {
            console.warn('Sync: failed to query players for skip candidates (chunk)', e);
          }
        }
        if (toSkip.size > 0) {
          const before = steam64s.length;
          steam64s = steam64s.filter(s => !toSkip.has(s));
          console.log(`Sync: skipped ${before - steam64s.length} players (marked missing and older than cutoff)`);
        }
      } else {
        console.log('Sync: players.persona_fetch_status column not present; skip-by-missing disabled');
      }
    }

    // Detect whether motm_playerwins and player_scores have persona columns we expect
    async function columnExists(client: any, tableName: string, columnName: string) {
      try {
        const rows: any[] = await client.$queryRawUnsafe(
          `SELECT COUNT(*) AS cnt FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?`,
          tableName,
          columnName
        );
        const first = Array.isArray(rows) && rows[0] ? rows[0] : null;
        const val = first ? (first.cnt ?? Object.values(first)[0]) : 0;
        return Number(val) > 0;
      } catch (e) {
        return false;
      }
    }

    const motmHasPersonaname = await columnExists(prisma, 'motm_playerwins', 'personaname');
    const motmHasPersonaUpdated = await columnExists(prisma, 'motm_playerwins', 'persona_last_updated');
    let scoresHasPersonaname = false;
    let scoresHasSteam64 = false;
    if (prismaScores) {
      try {
        scoresHasPersonaname = await columnExists(prismaScores, 'player_scores', 'personaname');
        scoresHasSteam64 = await columnExists(prismaScores, 'player_scores', 'steam64');
      } catch (e) {
        scoresHasPersonaname = false;
        scoresHasSteam64 = false;
      }
    } else {
      scoresHasPersonaname = await columnExists(prisma, 'player_scores', 'personaname');
      scoresHasSteam64 = await columnExists(prisma, 'player_scores', 'steam64');
    }

    if (!motmHasPersonaname && !scoresHasPersonaname) {
      console.log('Note: neither motm_playerwins nor player_scores contain persona columns - skipping source table updates');
    } else {
      if (!motmHasPersonaname) console.log('Note: motm_playerwins missing persona columns; will skip motm updates');
      if (!scoresHasPersonaname) console.log('Note: player_scores missing persona columns; will skip player_scores updates');
    }

    // Build a map of classic steam IDs -> steam64 so we can query motm_playerwins
    const classicTo64: Record<string, string> = {};
    for (const s64 of steam64s) {
      try {
        const base = fromSteamID64(s64);
        classicTo64[base] = s64;
        // also include alternate universe variant
        if (base.startsWith('STEAM_0:')) classicTo64[base.replace('STEAM_0:', 'STEAM_1:')] = s64;
        else if (base.startsWith('STEAM_1:')) classicTo64[base.replace('STEAM_1:', 'STEAM_0:')] = s64;
      } catch (e) {
        // ignore conversion failures
      }
    }

    // Query motm_playerwins for any matching classic steam IDs to get wins
    const classicList = Object.keys(classicTo64);
    const winsBy64: Record<string, number> = {};
    if (classicList.length > 0) {
      const params = classicList.map(() => '?').join(', ');
      try {
        const rows: any[] = await prisma.$queryRawUnsafe(`SELECT steam, wins FROM motm_playerwins WHERE steam IN (${params})`, ...classicList);
        for (const r of rows) {
          const s = String(r.steam);
          const s64 = classicTo64[s];
          if (!s64) continue;
          winsBy64[s64] = Math.max(winsBy64[s64] || 0, Number(r.wins || 0));
        }
      } catch (e) {
        console.warn('Failed to query motm_playerwins for wins prioritization', e);
      }
    }

    // Sort steam64s by wins (desc) so we update highest-impact players first
    steam64s.sort((a, b) => (winsBy64[b] || 0) - (winsBy64[a] || 0));

    // Batch fetch personas and upsert into Player table; add retries and extra logging
    for (let i = 0; i < steam64s.length; i += BATCH) {
      const now = new Date();
      const batch = steam64s.slice(i, i + BATCH);
      let attempt = 0;
      const maxAttempts = 3;
  let personas: Record<string, any> | null = null;
      let lastFetchError: any = null;
      while (attempt < maxAttempts) {
        attempt++;
        try {
          console.log(`Sync: fetching personas for batch ${i / BATCH + 1} (attempt ${attempt}) ids=${batch.slice(0,10).join(',')}${batch.length>10? ',...':''}`);
          personas = await fetchSteamPersonas(batch);
          break;
        } catch (e) {
            console.warn(`Sync: fetchSteamPersonas failed on attempt ${attempt} for batch ${i / BATCH + 1}`, e);
            lastFetchError = e;
          if (attempt >= maxAttempts) {
            console.error('Sync: max fetch attempts reached for batch, skipping this batch');
          } else {
            // small backoff
            await new Promise(r => setTimeout(r, 1000 * attempt));
          }
        }
      }
    if (!personas) {
      // Mark batch as error so we don't continualy retry until stale cutoff
      try {
        const placeholders = batch.map(() => '?').join(',');
        const errMsg = lastFetchError ? String(lastFetchError).slice(0, 1000) : 'fetch_failed_no_error';
        await prisma.$queryRawUnsafe(
          `UPDATE players SET persona_last_updated = ?, persona_fetch_status = ?, persona_fetch_error = ? WHERE steam64 IN (${placeholders})`,
          now,
          'error',
          errMsg,
          ...batch
        );
        console.log(`Marked ${batch.length} players with persona_fetch_status=error (batch fetch failure)`);
      } catch (e) {
        console.warn('Failed to mark batch players with error status', e);
      }
      continue;
    }

  const keys = Object.keys(personas);
      // If the batch fetch returned fewer personas than requested, attempt
      // per-id fetches for the missing IDs to be resilient to partial failures.
      if (keys.length < batch.length) {
        const missing = batch.filter(s => !keys.includes(s));
        if (missing.length > 0) {
          console.log(`Sync: batch returned ${keys.length}/${batch.length} personas; will try per-id fetch for ${missing.length} ids`);
          const stillMissing: string[] = [];
          for (const mid of missing) {
            let singleAttempt = 0;
            let singleLastError: any = null;
            while (singleAttempt < 2) {
              singleAttempt++;
              try {
                const single = await fetchSteamPersonas([mid]);
                const k = Object.keys(single || {});
                if (k.length > 0) {
                  Object.assign(personas, single);
                  break;
                }
              } catch (e) {
                  console.warn(`Sync: single-id fetch failed for ${mid} attempt ${singleAttempt}`, e);
                  singleLastError = e;
                await new Promise(r => setTimeout(r, 200 * singleAttempt));
              }
            }
            // if still not present after attempts, record for marking as missing
            if (!Object.prototype.hasOwnProperty.call(personas, mid)) {
              stillMissing.push(mid);
              // Optionally record the last error for this id
              try {
                const msg = singleLastError ? String(singleLastError).slice(0,1000) : null;
                await prisma.$queryRawUnsafe(
                  `UPDATE players SET persona_last_updated = ?, persona_fetch_status = ?, persona_fetch_error = ? WHERE steam64 = ?`,
                  now,
                  'missing',
                  msg,
                  mid
                );
              } catch (e) {
                // non-fatal
              }
            }
          }
          if (stillMissing.length > 0) {
            console.log(`Marked ${stillMissing.length} ids as missing after per-id attempts`);
          }
        }
      }
      console.log(`Processing batch ${i / BATCH + 1}: fetched ${keys.length} personas; sampleKeys=${keys.slice(0,10).join(',')}`);
      if (keys.length === 0) {
        console.log('No personas returned for this batch — will mark these players as checked to avoid immediate retries');
        // Mark these players as checked so we don't continually retry missing/removed/private accounts,
        // and record a fetch status so we can inspect later.
        try {
          const placeholders = batch.map(() => '?').join(',');
          await prisma.$queryRawUnsafe(
            `UPDATE players SET persona_last_updated = ?, persona_fetch_status = ? WHERE steam64 IN (${placeholders})`,
            now,
            'missing',
            ...batch
          );
          console.log(`Marked ${batch.length} players with persona_last_updated=${now.toISOString()} and persona_fetch_status=missing`);
        } catch (e) {
          console.warn('Failed to mark missing players as attempted', e);
        }
      }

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
          console.log(`Upserted ${upsertValues.length} players into players table`);
        } catch (e) {
          console.error('Failed to upsert players via raw SQL', e);
        }
      }

      // After upserting, also set persona_fetch_status='ok' and clear persona_fetch_error for those we have data for
      try {
        const okIds = Object.keys(personas);
        if (okIds.length > 0) {
          const placeholders = okIds.map(() => '?').join(',');
          await prisma.$queryRawUnsafe(
            `UPDATE players SET persona_fetch_status = ?, persona_fetch_error = NULL WHERE steam64 IN (${placeholders})`,
            'ok',
            ...okIds
          );
        }
      } catch (e) {
        console.warn('Failed to update persona_fetch_status for upserted players', e);
      }

      // Update source tables (motm_playerwins and player_scores) to cache persona fields where steam matches
      for (const s64 of batch) {
        const p = personas[s64];
        if (!p) continue;
        try {
          // Update motm_playerwins where steam contains the classic variant(s)
          if (motmHasPersonaname) {
            const base = fromSteamID64(s64);
            const alt = base.startsWith('STEAM_0:') ? base.replace('STEAM_0:', 'STEAM_1:') : base.replace('STEAM_1:', 'STEAM_0:');
            try {
              await prisma.$queryRawUnsafe(
                'UPDATE motm_playerwins SET personaname = ?, avatar = ?, persona_last_updated = ? WHERE steam IN (?, ?) ',
                p.personaname ?? null,
                p.avatar ?? null,
                now,
                base,
                alt
              );
            } catch (e) {
              // Fallback to LIKE update if exact match not found (legacy rows may store steam64)
              try {
                await prisma.$queryRawUnsafe(
                  'UPDATE motm_playerwins SET personaname = ?, avatar = ?, persona_last_updated = ? WHERE steam LIKE ?',
                  p.personaname ?? null,
                  p.avatar ?? null,
                  now,
                  `%${s64}%`
                );
              } catch (err) {
                console.warn('Failed to update motm_playerwins for', s64, err);
              }
            }
          }
        } catch (e) {
          console.warn('Failed to update motm_playerwins for', s64, e);
        }
        try {
          // Update player_scores where steamid contains the steam64
          if (scoresHasPersonaname || scoresHasSteam64) {
            try {
              // Only include steam64 param if the column exists in the scores DB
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
          }
        } catch (e) {
          console.warn('Failed to update player_scores for', s64, e);
        }
      }

      console.log(`Processed batch ${i / BATCH + 1}: upserted ${Object.keys(personas).length} players`);
      // small delay between batches to be polite to the Steam API
      await new Promise(r => setTimeout(r, 500));
    }

    console.log('Persona sync complete');
  } finally {
    await releaseLock();
    await prisma.$disconnect();
  }
}

main().catch(err => { console.error('Sync failed', err); process.exit(1); });
