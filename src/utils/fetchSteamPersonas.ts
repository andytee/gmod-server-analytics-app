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
  // Apply a timeout to the fetch to avoid freezing the script on network stalls
  const timeoutMs = Number(process.env.STEAM_FETCH_TIMEOUT_MS ?? '10000');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, { signal: controller.signal });
  } catch (e) {
    // Normalize abort error
    if ((e as any)?.name === 'AbortError') throw new Error(`Steam fetch timed out after ${timeoutMs}ms`);
    throw e;
  } finally {
    clearTimeout(timeout);
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch (e) {
    // include body text if json parsing fails
    try { const text = await res.text(); console.warn('fetchSteamPersonas: failed to parse json, body=', text); } catch (e2) {}
    throw new Error(`Failed to parse Steam response: ${String(e)}`);
  }
  if (!res.ok) {
    // Log details when debugging
    if (process.env.DEBUG_STEAM_FETCH === '1') {
      console.warn('fetchSteamPersonas: non-OK response', res.status, json);
    }
    throw new Error("Failed to fetch Steam personas");
  }
  if (process.env.DEBUG_STEAM_FETCH === '1') {
    console.log('fetchSteamPersonas: url=', url);
    console.log('fetchSteamPersonas: status=', res.status);
    console.log('fetchSteamPersonas: json=', JSON.stringify(json).slice(0, 4000));
  }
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
  // Accept either classic SteamID string (STEAM_X:Y:Z) or a numeric SteamID64 string.
  if (typeof steamId !== 'string') throw new Error('Invalid steamId');
  if (steamId.startsWith('STEAM_')) {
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
  // If it's already a numeric steam64, return as-is
  if (/^\d{15,20}$/.test(steamId)) {
    return steamId;
  }
  throw new Error("Expected classic SteamID string or numeric SteamID64");
}

// Convert SteamID64 to classic STEAM_X:Y:Z (returns string like STEAM_0:1:12345)
export function fromSteamID64(steam64: string): string {
  const id = BigInt(steam64);
  const V = id - 76561197960265728n;
  const Y = Number(V % 2n);
  const Z = Number((V - BigInt(Y)) / 2n);
  return `STEAM_0:${Y}:${Z}`;
}