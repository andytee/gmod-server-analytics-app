export interface PlayerWins {
  steam: string;
  wins: number;
}

export async function fetchPlayerWins(): Promise<PlayerWins[]> {
  const res = await fetch("/api/playerwins");
  if (!res.ok) throw new Error("Failed to fetch player wins");
  return res.json();
}
