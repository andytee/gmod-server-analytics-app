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

    if (search && looksLikeName) {
      // Fast path: query the centralized `players` table for matching personaname.
      // Convert matching steam64s to classic STEAM_X:Y:Z and then query motm_playerwins
      // for those steam IDs ordered by wins. This avoids schema changes and is fast
      // when `players` is populated.
      try {
        const qParam = `%${search.toLowerCase()}%`;
        const playerRows: any[] = await prisma.$queryRawUnsafe(
          `SELECT steam64 FROM players WHERE personaname IS NOT NULL AND LOWER(personaname) LIKE ?`,
          qParam
        );

        const steam64s = playerRows.map(r => r.steam64).filter(Boolean) as string[];
        if (steam64s.length > 0) {
          // Convert to classic Steam IDs and query motm_playerwins
          const classicIds = steam64s.map(s64 => {
            try {
              return fromSteamID64(s64);
            } catch (e) {
              return null;
            }
          }).filter(Boolean) as string[];

          if (classicIds.length > 0) {
            // Count total matches
            const params = classicIds.map(() => '?').join(', ');
            const countRes: any = await prisma.$queryRawUnsafe(
              `SELECT COUNT(*) as cnt FROM motm_playerwins WHERE steam IN (${params})`,
              ...classicIds
            );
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

      // If fast-path didn't populate data, fall back to candidate+Steam approach
      if (data.length === 0) {
        // Search by persona name: fetch a candidate set (top N by wins) and filter by Steam persona
        const CANDIDATE_LIMIT = 5000;
        const candidates: { steam: string; wins: number }[] = await prisma.playerWins.findMany({
          orderBy: { wins: 'desc' },
          take: CANDIDATE_LIMIT,
          select: { steam: true, wins: true },
        });

        const steamIds = candidates.map((c: { steam: string; wins: number }) => c.steam).filter(Boolean) as string[];
        const steam64s: string[] = [];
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
            } catch (e) {
              console.warn('playerwins: error fetching persona batch', e);
            }
          }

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

    // Convert steam IDs for the page to steam64 and fetch personas from players table
    const steam64s: string[] = [];
    const steamToRaw: Record<string, string> = {};
    for (const row of data) {
      try {
        const id64 = toSteamID64(row.steam);
        if (id64) {
          steam64s.push(id64);
          steamToRaw[id64] = row.steam;
        }
      } catch (e) {
        // ignore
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
