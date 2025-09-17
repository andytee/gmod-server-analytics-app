import type { NextApiRequest, NextApiResponse } from "next";
import { toSteamID64 } from "../../utils/fetchSteamPersonas";
import { prisma } from "../../lib/prisma";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    // Pagination params
    const page = parseInt((req.query.page as string) || "1", 10);
    const pageSize = parseInt((req.query.pageSize as string) || "50", 10);
    const search = (req.query.search as string) || "";

    // Build Prisma query
    const where = search
      ? { steam: { contains: search } }
      : {};

    const total = await prisma.playerWins.count({ where });
    const data: { steam: string; wins: number }[] = await prisma.playerWins.findMany({
      where,
      orderBy: { wins: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    // Defensive logging
    console.debug(`playerwins: page=${page} pageSize=${pageSize} search="${search}" total=${total} rows=${data.length}`);

    // If no rows, return early
    if (data.length === 0) {
      return res.status(200).json({ total, page, pageSize, results: [] });
    }

    // Convert all steam IDs to steamID64, but be defensive about parsing
    const steam64s: string[] = [];
    for (const row of data) {
      try {
        const id64 = toSteamID64(row.steam);
        steam64s.push(id64);
      } catch (e) {
        console.warn(`playerwins: failed to convert steam id '${row.steam}' to steam64:`, e);
      }
    }

    const STEAM_API_KEY = process.env.STEAM_API_KEY || process.env.NEXT_PUBLIC_STEAM_API_KEY;
    const personas: Record<string, { personaname: string; avatar: string }> = {};

    if (steam64s.length === 0) {
      console.debug('playerwins: no valid steam64 IDs to fetch personas for');
    } else if (!STEAM_API_KEY) {
      console.warn('playerwins: STEAM_API_KEY not set; skipping Steam persona fetch');
    } else {
      try {
        const ids = steam64s.join(',');
        const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${STEAM_API_KEY}&steamids=${ids}`;
        const personaRes = await fetch(url);
        if (!personaRes.ok) {
          console.warn('playerwins: Steam persona fetch returned non-OK:', personaRes.status);
        } else {
          const personaJson = await personaRes.json();
          for (const player of personaJson.response.players || []) {
            personas[player.steamid] = {
              personaname: player.personaname,
              avatar: player.avatar,
            };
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
        // already warned above
      }
      const persona = steamID64 ? personas[steamID64] : undefined;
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
