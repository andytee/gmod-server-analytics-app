#!/usr/bin/env ts-node
import { PrismaClient } from '@prisma/client';
import { toSteamID64 } from '../src/utils/fetchSteamPersonas';
import { prismaScores } from '../src/lib/prismaScores';

const prisma = new PrismaClient();

async function main() {
  const CANDIDATE_LIMIT = parseInt(process.env.NAME_SEARCH_CANDIDATE_LIMIT || '5000', 10);

  console.log('Discovery (LEFT JOIN style): finding raw steam IDs not present in players table');

  try {
    // Find distinct steam values in motm_playerwins that do not match any players.steam64 (using LIKE)
    const winsRaw: any[] = await prisma.$queryRawUnsafe(
      `SELECT DISTINCT mw.steam AS raw FROM motm_playerwins mw WHERE NOT EXISTS (SELECT 1 FROM players p WHERE mw.steam LIKE CONCAT('%', p.steam64, '%')) LIMIT ?`,
      CANDIDATE_LIMIT
    );

    // Find distinct steamid values in player_scores not present in players
    let scoresRaw: any[] = [];
    try {
      scoresRaw = await prisma.$queryRawUnsafe(
        `SELECT DISTINCT ps.steamid AS raw FROM player_scores ps WHERE NOT EXISTS (SELECT 1 FROM players p WHERE ps.steamid LIKE CONCAT('%', p.steam64, '%')) LIMIT ?`,
        CANDIDATE_LIMIT
      );
    } catch (err: any) {
      // If the table doesn't exist in this datasource, query the scores DB via the typed Prisma client
      const msg = String(err?.message || err);
      if (msg.includes("doesn't exist") || msg.includes('1146')) {
        try {
          const rows = await prismaScores.playerScores.findMany({ take: CANDIDATE_LIMIT, select: { steamid: true } });
          scoresRaw = rows.map((r: any) => ({ raw: r.steamid }));
        } catch (e) {
          console.error('Discovery: failed to query scores DB via prismaScores client', e);
        }
      } else {
        throw err;
      }
    }

    const rawIds = new Set<string>();
    for (const r of winsRaw) if (r && r.raw) rawIds.add(String(r.raw));
    for (const r of scoresRaw) if (r && r.raw) rawIds.add(String(r.raw));

    const toInsert: string[] = [];
    for (const id of Array.from(rawIds)) {
      try {
        const s64 = toSteamID64(id);
        if (s64) toInsert.push(s64);
      } catch (e) {
        // ignore unconvertible ids
      }
    }

    if (toInsert.length === 0) {
      console.log('Discovery: no new steam64 IDs to add.');
      await prisma.$disconnect();
      return;
    }

    // Upsert placeholders into players
    const placeholders: string[] = [];
    const params: any[] = [];
    for (const s64 of toInsert) {
      placeholders.push('(?, ?, ?, ?)');
      params.push(s64, null, null, null);
    }
    const sql = `INSERT INTO players (steam64, personaname, avatar, persona_last_updated) VALUES ${placeholders.join(', ')} ON DUPLICATE KEY UPDATE steam64=VALUES(steam64)`;
    try {
      await prisma.$queryRawUnsafe(sql, ...params);
      console.log(`Discovery: inserted/updated ${toInsert.length} placeholders into players`);
    } catch (e) {
      console.error('Discovery: failed to upsert placeholders', e);
    }
  } catch (e) {
    console.error('Discovery failed', e);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
