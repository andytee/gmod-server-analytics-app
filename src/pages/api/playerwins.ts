import type { NextApiRequest, NextApiResponse } from "next";
import { toSteamID64, fetchSteamPersonas, fromSteamID64 } from "../../utils/fetchSteamPersonas";
import { prisma } from "../../lib/prisma";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    // Pagination params
    const page = parseInt((req.query.page as string) || "1", 10);
    const pageSize = parseInt((req.query.pageSize as string) || "50", 10);
    const search = (req.query.search as string) || "";

    // Determine if search looks like a name (contains letters) or an ID
    const looksLikeName = !!search && /[A-Za-z]/.test(search) && !/^STEAM_|^7656\d+|^\d{17}$/.test(search);

    let total = 0;
    let data: { steam: string; wins: number }[] = [];
    const debugMode = (req.query.debug === '1' || req.query.debug === 'true');
    const debugInfo: any = {
      search,
      looksLikeName,
      playersFound: null as null | any[],
      classicIds: null as null | string[],
      motmCountQuery: null as null | any,
      fallback: null as null | any,
    };

    if (search && looksLikeName) {
      // Fast path: query the centralized `players` table for matching personaname.
      // Convert matching steam64s to classic STEAM_X:Y:Z and then query motm_playerwins
      // for those steam IDs ordered by wins. This avoids schema changes and is fast
      // when `players` is populated.
      let playerRows: any[] = [];
      try {
        const qParam = `%${search.toLowerCase()}%`;
        playerRows = await prisma.$queryRawUnsafe(
          `SELECT steam64 FROM players WHERE personaname IS NOT NULL AND LOWER(personaname) LIKE ?`,
          qParam
        );

        const steam64s = playerRows.map(r => r.steam64).filter(Boolean) as string[];
  if (debugMode) debugInfo.playersFound = playerRows.slice(0, 200);
        if (steam64s.length > 0) {
          // Convert steam64s to classic SteamIDs. motm_playerwins only stores
          // classic STEAM_X:Y:Z values (possibly using STEAM_0 or STEAM_1).
          // Generate the canonical classic id and the alternate universe
          // variant for each steam64 to be resilient to either prefix.
          const classicSet = new Set<string>();
          for (const s64 of steam64s) {
            if (!s64) continue;
            try {
              const base = fromSteamID64(String(s64).trim()); // returns STEAM_0:Y:Z
              classicSet.add(base);
              if (base.startsWith('STEAM_0:')) {
                classicSet.add(base.replace('STEAM_0:', 'STEAM_1:'));
              } else if (base.startsWith('STEAM_1:')) {
                classicSet.add(base.replace('STEAM_1:', 'STEAM_0:'));
              }
            } catch (e) {
              // ignore conversion failures for this steam64
            }
          }
          const classicIds = Array.from(classicSet);
          if (debugMode) debugInfo.classicIds = classicIds.slice(0, 200);

          if (classicIds.length > 0) {
            // Count total matches
            const params = classicIds.map(() => '?').join(', ');
            const countRes: any = await prisma.$queryRawUnsafe(
              `SELECT COUNT(*) as cnt FROM motm_playerwins WHERE steam IN (${params})`,
              ...classicIds
            );
            if (debugMode) debugInfo.motmCountQuery = countRes && countRes[0] ? countRes[0] : countRes;
            total = countRes && countRes[0] && (countRes[0].cnt ?? countRes[0].CNT ?? countRes[0].Cnt) ? Number(countRes[0].cnt ?? countRes[0].CNT ?? countRes[0].Cnt) : 0;

            if (total > 0) {
              const offset = (page - 1) * pageSize;
              const rows: any[] = await prisma.$queryRawUnsafe(
                `SELECT steam, wins FROM motm_playerwins WHERE steam IN (${params}) ORDER BY wins DESC LIMIT ? OFFSET ?`,
                ...classicIds,
                pageSize,
                offset
              );
              data = rows.map(r => ({ steam: r.steam, wins: Number(r.wins) }));
            } else {
              data = [];
            }
          }
        }
      } catch (err) {
        console.warn('playerwins: players-table lookup failed, falling back to candidate+Steam', err);
      }

      // If fast-path didn't populate data, or the players table returned only
      // a small number of matches (so we might be missing other relevant
      // personas), fall back to the candidate+Steam approach.
      const FALLBACK_THRESHOLD = 50;
      const shouldFallback = data.length === 0 || (Array.isArray(playerRows) && playerRows.length > 0 && playerRows.length < FALLBACK_THRESHOLD);
      if (shouldFallback) {
        if (debugMode) debugInfo.fallback = { started: true, playersReturned: Array.isArray(playerRows) ? playerRows.length : 0 };
        if (debugMode) debugInfo.fallback = { started: true };
        // Search by persona name: fetch a candidate set (top N by wins) and filter by Steam persona
        const CANDIDATE_LIMIT = 5000;
        const candidates: { steam: string; wins: number }[] = await prisma.playerWins.findMany({
          orderBy: { wins: 'desc' },
          take: CANDIDATE_LIMIT,
          select: { steam: true, wins: true },
        });

        const steamIds = candidates.map((c: { steam: string; wins: number }) => c.steam).filter(Boolean) as string[];
          const steam64s: string[] = [];
          if (debugMode && debugInfo.fallback) debugInfo.fallback.candidateCount = steamIds.length;
          for (const s of steamIds) {
            try {
              steam64s.push(toSteamID64(s));
            } catch (e) {
              // ignore conversion failures
            }
          }

        const STEAM_API_KEY = process.env.STEAM_API_KEY || process.env.NEXT_PUBLIC_STEAM_API_KEY;
        if (!STEAM_API_KEY) {
          // Can't search by name without Steam API key; fall back to steam ID search
          const where = { steam: { contains: search } };
          total = await prisma.playerWins.count({ where });
          data = await prisma.playerWins.findMany({ where, orderBy: { wins: 'desc' }, skip: (page - 1) * pageSize, take: pageSize });
        } else {
          // Batch fetch personas (Steam allows many ids per call; keep batches reasonable)
          const BATCH = 100;
          const personaMap: Record<string, { personaname: string; avatar: string }> = {};
          for (let i = 0; i < steam64s.length; i += BATCH) {
            const batch = steam64s.slice(i, i + BATCH);
            try {
              const batchPersonas = await fetchSteamPersonas(batch);
              Object.assign(personaMap, batchPersonas);
              // Persist any newly fetched personas into the centralized `players`
              // table so future fast-path searches can use them. Use ON DUPLICATE
              // KEY UPDATE to upsert personaname, avatar and timestamp.
              try {
                const now = new Date();
                const upsertValues: string[] = [];
                const params: any[] = [];
                for (const s64 of Object.keys(batchPersonas)) {
                  const p = batchPersonas[s64];
                  upsertValues.push('(?, ?, ?, ?)');
                  params.push(s64, p.personaname ?? null, p.avatar ?? null, now);
                }
                if (upsertValues.length > 0) {
                  const sql = `INSERT INTO players (steam64, personaname, avatar, persona_last_updated) VALUES ${upsertValues.join(', ')} ON DUPLICATE KEY UPDATE personaname=VALUES(personaname), avatar=VALUES(avatar), persona_last_updated=VALUES(persona_last_updated)`;
                  try {
                    await prisma.$queryRawUnsafe(sql, ...params);
                  } catch (e) {
                    console.warn('playerwins: failed to upsert fetched personas into players table', e);
                  }
                }
              } catch (e) {
                console.warn('playerwins: error persisting fetched personas', e);
              }
            } catch (e) {
              console.warn('playerwins: error fetching persona batch', e);
            }
          }
          if (debugMode && debugInfo.fallback) debugInfo.fallback.personaKeys = Object.keys(personaMap).slice(0,200);

          // Filter candidates by personaname containing the search term (case-insensitive)
          const q = search.toLowerCase();
          const matched = candidates.filter((c: { steam: string; wins: number }) => {
            let matchedBySteam = c.steam && c.steam.toLowerCase().includes(q);
            if (matchedBySteam) return true;
            try {
              const id64 = toSteamID64(c.steam);
              const p = personaMap[id64];
              if (p && p.personaname && p.personaname.toLowerCase().includes(q)) return true;
            } catch (e) {
              // ignore
            }
            return false;
          });

          total = matched.length;
          const start = (page - 1) * pageSize;
          data = matched.slice(start, start + pageSize).map((m: { steam: string; wins: number }) => ({ steam: m.steam, wins: m.wins }));
          if (debugMode && debugInfo.fallback) debugInfo.fallback.matchedSample = matched.slice(0,50).map(m=>({steam:m.steam,wins:m.wins}));
        }
      }
    } else {
      // Build Prisma query (search by steam id/partial)
      const where = search ? { steam: { contains: search } } : {};
      total = await prisma.playerWins.count({ where });
      // Explicitly select only the columns we know exist in older DBs to avoid prisma P2022 errors
      data = await prisma.playerWins.findMany({
        where,
        orderBy: { wins: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: { steam: true, wins: true },
      });
    }
    // Defensive logging
    console.debug(`playerwins: page=${page} pageSize=${pageSize} search="${search}" total=${total} rows=${data.length}`);

    // If no rows, return early
    if (data.length === 0) {
      return res.status(200).json({ total, page, pageSize, results: [] });
    }

    // Convert steam IDs for the page to steam64 and fetch personas from players table.
    // motm rows may store classic STEAM_X:Y:Z or the 64-bit form; handle both.
    const steam64s: string[] = [];
    const steamToRaw: Record<string, string> = {};
    for (const row of data) {
      if (!row || !row.steam) continue;
      const raw = String(row.steam).trim();
      let id64: string | null = null;
      try {
        // Try converting classic STEAM_X:Y:Z -> 64
        id64 = toSteamID64(raw);
      } catch (e) {
        // If it's already a 17-digit steam64, use it directly
        if (/^\d{17}$/.test(raw)) {
          id64 = raw;
        } else {
          // ignore unknown formats
          id64 = null;
        }
      }
      if (id64) {
        steam64s.push(id64);
        steamToRaw[id64] = raw;
      }
    }

  // Query players table for cached persona info
    let personaRows: any[] = [];
    if (steam64s.length > 0) {
      try {
        const params = steam64s.map(() => '?').join(', ');
        personaRows = await prisma.$queryRawUnsafe(
          `SELECT steam64, personaname, avatar FROM players WHERE steam64 IN (${params})`,
          ...steam64s
        );
      } catch (e) {
        console.warn('playerwins: failed to read players table, falling back to live Steam fetch', e);
        personaRows = [];
      }
    }

    const personaMap: Record<string, { personaname: string; avatar: string }> = {};
    for (const p of personaRows) {
      if (p && p.steam64) personaMap[p.steam64] = { personaname: p.personaname, avatar: p.avatar };
    }

    // For any missing personas, optionally fetch live from Steam as fallback
    const missing = steam64s.filter(s => !personaMap[s]);
    const STEAM_API_KEY = process.env.STEAM_API_KEY || process.env.NEXT_PUBLIC_STEAM_API_KEY;
    if (missing.length > 0 && STEAM_API_KEY) {
      try {
        const BATCH = 100;
        for (let i = 0; i < missing.length; i += BATCH) {
          const batch = missing.slice(i, i + BATCH);
          try {
            const batchPersonas = await fetchSteamPersonas(batch);
            Object.assign(personaMap, batchPersonas);
          } catch (e) {
            console.warn('playerwins: error fetching persona batch', e);
          }
        }
      } catch (e) {
        console.warn('playerwins: error fetching Steam personas:', e);
      }
    }

    if (debugMode) {
      // Return debug info instead of the normal response to help tracing
      debugInfo.personaRowsSample = personaRows.slice(0,200);
      debugInfo.personaMapKeys = Object.keys(personaMap).slice(0,200);
      // If we already have the leaderboard data, include it for inspection
      debugInfo.leaderboardSample = data.slice(0,200);

      // Convert any BigInt values to strings so JSON serialization doesn't fail
      const convertBigInt = (v: any): any => {
        if (typeof v === 'bigint') return v.toString();
        if (Array.isArray(v)) return v.map(convertBigInt);
        if (v && typeof v === 'object') {
          const out: any = {};
          for (const [k, val] of Object.entries(v)) {
            out[k] = convertBigInt(val);
          }
          return out;
        }
        return v;
      };

      const safe = convertBigInt(debugInfo);
      return res.status(200).json({ debug: safe });
    }

    // Combine leaderboard data with persona info
    const leaderboard = data.map((row: { steam: string; wins: number }) => {
      let steamID64: string | null = null;
      try {
        steamID64 = toSteamID64(row.steam);
      } catch (e) {
        // ignore
      }
      const persona = steamID64 ? personaMap[steamID64] : undefined;
      return {
        steam: row.steam,
        wins: row.wins,
        steamID64,
        personaname: persona ? persona.personaname : null,
        avatar: persona ? persona.avatar : null,
      };
    });

    res.status(200).json({
      total,
      page,
      pageSize,
      results: leaderboard,
    });
  } catch (error) {
    console.error("PlayerWins API error:", error);
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
}
