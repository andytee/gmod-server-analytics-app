export interface SteamPersona {
  steamid: string;
  personaname: string;
  avatar: string;
}

const STEAM_API_KEY = process.env.STEAM_API_KEY ?? process.env.NEXT_PUBLIC_STEAM_API_KEY;

export async function fetchSteamPersonas(steamIds: string[]): Promise<Record<string, SteamPersona>> {
  if (!STEAM_API_KEY) throw new Error("Steam API key not set (set STEAM_API_KEY in server env)");
  const ids = steamIds.join(",");
  const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${STEAM_API_KEY}&steamids=${ids}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("Failed to fetch Steam personas");
  const json: any = await res.json();
  const personas: Record<string, SteamPersona> = {};
  for (const player of json.response.players) {
    personas[player.steamid] = {
      steamid: player.steamid,
      personaname: player.personaname,
      avatar: player.avatar,
    };
  }
  return personas;
}

export function toSteamID64(steamId: string): string {
  // Only handle classic SteamID string: STEAM_X:Y:Z
  if (typeof steamId === "string" && steamId.startsWith("STEAM_")) {
    const parts = steamId.split(":");
    if (parts.length === 3) {
      const Y = parseInt(parts[1], 10);
      const Z = parseInt(parts[2], 10);
      if (!isNaN(Y) && !isNaN(Z)) {
        return (BigInt(Z) * 2n + BigInt(Y) + 76561197960265728n).toString();
      }
    }
    throw new Error("Invalid classic SteamID format");
  }
  throw new Error("Expected classic SteamID string (STEAM_X:Y:Z)");
}

// Convert SteamID64 to classic STEAM_X:Y:Z (returns string like STEAM_0:1:12345)
export function fromSteamID64(steam64: string): string {
  const id = BigInt(steam64);
  const V = id - 76561197960265728n;
  const Y = Number(V % 2n);
  const Z = Number((V - BigInt(Y)) / 2n);
  return `STEAM_0:${Y}:${Z}`;
}