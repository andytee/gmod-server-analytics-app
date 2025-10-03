import type { NextApiRequest, NextApiResponse } from 'next';
import { prisma } from '../../lib/prisma';
import { prismaScores } from '../../lib/prismaScores';
import { fetchSteamPersonas, fromSteamID64, toSteamID64 } from '../../utils/fetchSteamPersonas';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    const page = parseInt((req.query.page as string) || '1', 10);
    const pageSize = parseInt((req.query.pageSize as string) || '50', 10);
    const offset = (page - 1) * pageSize;

  // Ensure the typed scores client is available
  if (!prismaScores) return res.status(500).json({ error: 'prismaScores client not available; run `npx prisma generate --schema=prisma/scores/schema.prisma`' });

    // Decide if the search looks like a name or an ID
    const search = (req.query.search as string) || '';
    const looksLikeName = !!search && /[A-Za-z]/.test(search) && !/^STEAM_|^7656\d+|^\d{17}$/.test(search);

  // Helper to normalize rows
  type RawRow = { steamid?: string | null; score?: number | null };
  function normalizeRow(r: RawRow) {
      const rawSteamId = r?.steamid ?? null;
      let steam64: string | null = null;
      if (rawSteamId && typeof rawSteamId === 'string') {
        if (rawSteamId.startsWith('STEAM_')) {
          try { steam64 = toSteamID64(rawSteamId); } catch (e) { steam64 = null; }
        } else if (/^\d+$/.test(rawSteamId)) {
          steam64 = rawSteamId;
        }
      }
      const score = typeof r?.score === 'number' ? r.score : Number(r?.score ?? 0);
      return { steam64, rawSteamId, score };
    }

    if (search && looksLikeName) {
      // Fetch a candidate set (top N scores) and filter by persona name
      const CANDIDATE_LIMIT = 5000;
      const candRows = await prismaScores.playerScores.findMany({ orderBy: { score: 'desc' }, take: CANDIDATE_LIMIT, select: { steamid: true, score: true } });
      const normalized = candRows.map(normalizeRow);

      // Collect steam64s to fetch personas
  const steam64s = normalized.map((r: ReturnType<typeof normalizeRow>) => r.steam64).filter(Boolean) as string[];
      // Read from players table first
      let personaMap: Record<string, { personaname: string; avatar: string }> = {};
      if (steam64s.length > 0) {
        try {
          const params = steam64s.map(() => '?').join(', ');
          const rows: any[] = await prisma.$queryRawUnsafe(`SELECT steam64, personaname, avatar FROM players WHERE steam64 IN (${params})`, ...steam64s);
          for (const r of rows) {
            if (r && r.steam64) personaMap[r.steam64] = { personaname: r.personaname, avatar: r.avatar };
          }
        } catch (e) {
          console.warn('scores: failed to read players table, falling back to live Steam fetch', e);
          personaMap = {};
        }
      }
      // For any missing personas, optionally fetch live from Steam as fallback
      const missing = steam64s.filter(s => !personaMap[s]);
      const STEAM_API_KEY = process.env.STEAM_API_KEY;
      if (missing.length > 0 && STEAM_API_KEY) {
        const BATCH = 100;
        for (let i = 0; i < missing.length; i += BATCH) {
          const batch = missing.slice(i, i + BATCH);
          try {
            const batchPersonas = await fetchSteamPersonas(batch);
            Object.assign(personaMap, batchPersonas);
          } catch (e) {
            console.warn('scores: error fetching persona batch', e);
          }
        }
      }

      // Filter by persona or steam string
      const q = search.toLowerCase();
      const matched = normalized.filter((r: ReturnType<typeof normalizeRow>) => {
        if (r.rawSteamId && typeof r.rawSteamId === 'string' && r.rawSteamId.toLowerCase().includes(q)) return true;
        if (r.steam64) {
          const p = personaMap[r.steam64];
          if (p && p.personaname && p.personaname.toLowerCase().includes(q)) return true;
        }
        return false;
      });

      const total = matched.length;
      const start = (page - 1) * pageSize;
      const pageSlice = matched.slice(start, start + pageSize);

  const combined = pageSlice.map((r: ReturnType<typeof normalizeRow>) => {
        let steamClassic: string | null = null;
        if (r.steam64) {
          try { steamClassic = fromSteamID64(String(r.steam64)); } catch (e) { steamClassic = null; }
        } else if (r.rawSteamId && typeof r.rawSteamId === 'string' && r.rawSteamId.startsWith('STEAM_')) {
          steamClassic = r.rawSteamId;
        }
        const persona = r.steam64 ? personaMap[r.steam64] ?? null : null;
        return {
          steam64: r.steam64 ?? null,
          steam: steamClassic,
          score: r.score,
          personaname: persona?.personaname ?? null,
          avatar: persona?.avatar ?? null,
        };
      });

      // Count total rows in DB for non-search metrics
  const dbTotal = await prismaScores.playerScores.count();
      // Return matched results (total is matched length for paging)
      return res.status(200).json({ total, page, pageSize, results: combined, dbTotal });
    }

    // Default: search by steam substring or no search — use SQL with LIMIT/OFFSET
    const whereClause = search ? { steamid: { contains: search } } : undefined;
    const rows = await prismaScores.playerScores.findMany({ where: whereClause, orderBy: { score: 'desc' }, take: pageSize, skip: offset, select: { steamid: true, score: true } });

    const results = rows.map(normalizeRow);
  const steam64s2 = results.map((r: ReturnType<typeof normalizeRow>) => r.steam64).filter(Boolean) as string[];
    let personas: Record<string, { personaname: string; avatar: string }> = {};
    if (steam64s2.length > 0) {
      try {
        const params = steam64s2.map(() => '?').join(', ');
        const rowsP: any[] = await prisma.$queryRawUnsafe(`SELECT steam64, personaname, avatar FROM players WHERE steam64 IN (${params})`, ...steam64s2);
        for (const r of rowsP) if (r && r.steam64) personas[r.steam64] = { personaname: r.personaname, avatar: r.avatar };
      } catch (e) {
        console.warn('scores: failed to read players table, falling back to live Steam fetch', e);
        personas = {};
      }
      const missing2 = steam64s2.filter(s => !personas[s]);
      const STEAM_API_KEY2 = process.env.STEAM_API_KEY;
      if (missing2.length > 0 && STEAM_API_KEY2) {
        try {
          const fetched = await fetchSteamPersonas(missing2);
          Object.assign(personas, fetched);
        } catch (e) {
          console.warn('scores: error fetching missing personas', e);
        }
      }
    }

  const combined = results.map((r: ReturnType<typeof normalizeRow>) => {
      let steamClassic: string | null = null;
      if (r.steam64) {
        try { steamClassic = fromSteamID64(String(r.steam64)); } catch (e) { steamClassic = null; }
      } else if (r.rawSteamId && typeof r.rawSteamId === 'string' && r.rawSteamId.startsWith('STEAM_')) {
        steamClassic = r.rawSteamId;
      }
      const persona = r.steam64 ? personas[r.steam64] ?? null : null;
      return {
        steam64: r.steam64 ?? null,
        steam: steamClassic,
        score: r.score,
        personaname: persona?.personaname ?? null,
        avatar: persona?.avatar ?? null,
      };
    });

  const total = await prismaScores.playerScores.count({ where: whereClause });

    res.status(200).json({ total, page, pageSize, results: combined });
  } catch (err) {
    console.error('scores API error', err);
    res.status(500).json({ error: String(err) });
  }
}
