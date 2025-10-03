#!/usr/bin/env ts-node
import { PrismaClient } from '@prisma/client';
import { toSteamID64 } from '../src/utils/fetchSteamPersonas';
import { prismaScores } from '../src/lib/prismaScores';

const prisma = new PrismaClient();

async function main() {
  const CANDIDATE_LIMIT = parseInt(process.env.NAME_SEARCH_CANDIDATE_LIMIT || '5000', 10);
  const MAX_INSERT_PER_RUN = parseInt(process.env.DISCOVER_MAX_INSERT || '1000', 10);

  console.log('Discovery: scanning source tables for distinct steam IDs');

  try {
    // Get distinct steam values from motm_playerwins (classic STEAM_X:Y:Z)
    let winsRaw: any[] = [];
    try {
      winsRaw = await prisma.$queryRawUnsafe(`SELECT DISTINCT mw.steam AS raw FROM motm_playerwins mw`);
    } catch (e) {
      console.warn('Discovery: failed to query motm_playerwins via main prisma client, attempting via wins client', e);
      // If this fails, try to read via generated wins client if available (not required here)
      try {
        const rows = (await prisma.$queryRawUnsafe(`SELECT DISTINCT steam FROM motm_playerwins`)) as any[];
        winsRaw = rows.map((r: any) => ({ raw: r.raw || r.steam }));
      } catch (err) {
        console.warn('Discovery: failed to query motm_playerwins (fallback) - continuing', err);
      }
    }

    // Get distinct steamid from player_scores. Prefer prismaScores client if available for that DB.
    let scoresRaw: any[] = [];
    try {
      if (prismaScores) {
        const rows = await prismaScores.playerScores.findMany({ select: { steamid: true } });
        // rows may not be distinct, dedupe later
        scoresRaw = rows.map((r: any) => ({ raw: r.steamid }));
      } else {
        scoresRaw = await prisma.$queryRawUnsafe(`SELECT DISTINCT ps.steamid AS raw FROM player_scores ps`);
      }
    } catch (e) {
      console.warn('Discovery: failed to query player_scores - continuing', e);
    }

    const rawIds = new Set<string>();
    for (const r of winsRaw) if (r && r.raw) rawIds.add(String(r.raw));
    for (const r of scoresRaw) if (r && r.raw) rawIds.add(String(r.raw));

    // Convert raw ids to steam64 where possible
    const convertedSet = new Set<string>();
    for (const id of Array.from(rawIds)) {
      try {
        const s64 = toSteamID64(id);
        if (s64) convertedSet.add(s64);
      } catch (e) {
        // ignore unconvertible ids
      }
    }
    const converted = Array.from(convertedSet);

    if (converted.length === 0) {
      console.log('Discovery: no convertible steam IDs found.');
      await prisma.$disconnect();
      return;
    }

    // Query players for existing steam64 values so we only insert missing ones
    const chunkSize = 500; // parameterization limit safety
    const existing = new Set<string>();
    for (let i = 0; i < converted.length; i += chunkSize) {
      const chunk = converted.slice(i, i + chunkSize);
      const params = chunk.map(() => '?').join(', ');
      try {
        const rows: any[] = await prisma.$queryRawUnsafe(
          `SELECT steam64 FROM players WHERE steam64 IN (${params})`,
          ...chunk
        );
        for (const r of rows) if (r && r.steam64) existing.add(String(r.steam64));
      } catch (e) {
        console.warn('Discovery: failed to query existing players for chunk', e);
      }
    }

    const missing = converted.filter(s64 => !existing.has(s64));
    if (missing.length === 0) {
      console.log(`Discovery: no new steam64 IDs to add (all ${converted.length} convertible IDs already present).`);
      await prisma.$disconnect();
      return;
    }

    const toInsertLimited = missing.slice(0, MAX_INSERT_PER_RUN);

    // Upsert placeholders into players (use the limited slice)
    const placeholders: string[] = [];
    const params: any[] = [];
    for (const s64 of toInsertLimited) {
      placeholders.push('(?, ?, ?, ?)');
      params.push(s64, null, null, null);
    }
    const sql = `INSERT INTO players (steam64, personaname, avatar, persona_last_updated) VALUES ${placeholders.join(', ')} ON DUPLICATE KEY UPDATE steam64=VALUES(steam64)`;
    try {
      await prisma.$queryRawUnsafe(sql, ...params);
      console.log(`Discovery: inserted ${toInsertLimited.length} new placeholders into players (of ${missing.length} missing; converted ${converted.length} ids, ${existing.size} already existed).`);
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
