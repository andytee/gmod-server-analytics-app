import type { NextApiRequest, NextApiResponse } from 'next';
import { prisma } from '../../lib/prisma';
import { fetchSteamPersonas, fromSteamID64, toSteamID64 } from '../../utils/fetchSteamPersonas';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    const page = parseInt((req.query.page as string) || '1', 10);
    const pageSize = parseInt((req.query.pageSize as string) || '50', 10);
    const offset = (page - 1) * pageSize;

    const dbUrl = process.env.DATABASE_URL_SCORES;
    if (!dbUrl) return res.status(500).json({ error: 'DATABASE_URL_SCORES not set' });

    // Extract database name from the connection string so we can reference
    // fully-qualified table names: `database_name.player_scores`.
    // DATABASE_URL_SCORES is expected in typical MySQL form: mysql://user:pass@host:port/dbname
    const dbNameMatch = dbUrl.match(/\/([A-Za-z0-9_\-]+)(?:\?|$)/);
    const dbName = dbNameMatch ? dbNameMatch[1] : null;
    if (!dbName) return res.status(500).json({ error: 'Could not parse database name from DATABASE_URL_SCORES' });

    // Use parameterized/raw queries referencing the fully-qualified table name.
    const tableRef = `${dbName}.player_scores`;

    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT steamid, score FROM ${tableRef} ORDER BY score DESC LIMIT ? OFFSET ?`,
      pageSize,
      offset
    );

    // Normalize: we expect `steamid` column only. It may be classic `STEAM_X:Y:Z` or a numeric steam64 string.
    const results = rows.map(r => {
      const rawSteamId = r?.steamid ?? null;
      let steam64: string | null = null;
      if (rawSteamId && typeof rawSteamId === 'string') {
        if (rawSteamId.startsWith('STEAM_')) {
          try {
            steam64 = toSteamID64(rawSteamId);
          } catch (e) {
            steam64 = null;
          }
        } else if (/^\d+$/.test(rawSteamId)) {
          steam64 = rawSteamId;
        }
      }
      const score = typeof r?.score === 'number' ? r.score : Number(r?.score ?? 0);
      return { steam64, rawSteamId, score };
    });

    // Steam64s we can actually call the Steam API with
  const steam64s = results.map(r => r.steam64).filter(Boolean) as string[];

    // Fetch personas server-side
    const STEAM_API_KEY = process.env.STEAM_API_KEY;
    const personas = STEAM_API_KEY && steam64s.length > 0 ? await fetchSteamPersonas(steam64s) : {};

    const combined = results.map(r => {
      let steamClassic: string | null = null;
      if (r.steam64) {
        try {
          steamClassic = fromSteamID64(String(r.steam64));
        } catch (e) {
          steamClassic = null;
        }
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

    const countRows: any[] = await prisma.$queryRawUnsafe(`SELECT COUNT(*) as cnt FROM ${tableRef}`);
    const total = Number(countRows[0]?.cnt ?? combined.length);

    res.status(200).json({ total, page, pageSize, results: combined });
  } catch (err) {
    console.error('scores API error', err);
    res.status(500).json({ error: String(err) });
  }
}
