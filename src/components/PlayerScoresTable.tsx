import React, { useEffect, useState } from "react";

type ScoreRow = {
  steam: string;
  score: number;
  personaname?: string | null;
  avatar?: string | null;
};

type ApiResponse = {
  total: number;
  page: number;
  pageSize: number;
  results: ScoreRow[];
};

export default function PlayerScoresTable({ initialPage = 1, asOf }: { initialPage?: number; asOf?: string }) {
  const [data, setData] = useState<ApiResponse | null>(null);
  const [page, setPage] = useState(initialPage);
  const [pageSize] = useState(50);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(pageSize),
        });
        if (search.trim()) params.set("search", search.trim());
        const res = await fetch(`/api/scores?${params.toString()}`);
        if (!res.ok) {
          const txt = await res.text();
          throw new Error(txt || `Status ${res.status}`);
        }
        const json: ApiResponse = await res.json();
        if (mounted) setData(json);
      } catch (err: any) {
        if (mounted) setError(err.message || "Failed to load");
      } finally {
        if (mounted) setLoading(false);
      }
    };
    fetchData();
    return () => {
      mounted = false;
    };
  }, [page, pageSize, search]);

  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const asOfLabel = asOf ? (() => {
    try {
      return new Date(asOf).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) {
      return asOf;
    }
  })() : null;

  return (
    <div className="w-full">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search Steam ID or name..."
            className="px-3 py-2 rounded border bg-white dark:bg-gray-800 dark:border-gray-700 text-sm w-64"
          />
          <button
            onClick={() => { setPage(1); }}
            className="px-3 py-2 bg-blue-500 text-white rounded text-sm hover:bg-blue-600"
          >
            Search
          </button>
        </div>

        <div className="text-sm text-gray-600 dark:text-gray-300 text-right">
          {asOfLabel && <div className="text-xs text-gray-500 dark:text-gray-400">As of {asOfLabel}</div>}
          <div>{loading ? 'Loading...' : `Page ${page} / ${totalPages} — ${total} results`}</div>
        </div>
      </div>

      <div className="overflow-x-auto rounded border dark:border-gray-700">
        <table className="min-w-full text-left">
          <thead className="bg-gray-100 dark:bg-gray-800">
            <tr>
              <th className="px-4 py-2">Player</th>
              <th className="px-4 py-2">Steam ID</th>
              <th className="px-4 py-2">Score</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
                  Loading...
                </td>
              </tr>
            )}

            {!loading && data && data.results.length === 0 && (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-sm text-gray-500 dark:text-gray-400">
                  No results
                </td>
              </tr>
            )}

            {!loading && data && data.results.map((row) => (
              <tr key={row.steam} className="border-t dark:border-gray-700">
                <td className="px-4 py-3 flex items-center gap-3">
                  {row.avatar ? (
                    <img src={row.avatar} alt="" className="w-10 h-10 rounded" />
                  ) : (
                    <div className="w-10 h-10 rounded bg-gray-200 dark:bg-gray-700" />
                  )}
                  <div>
                    <div className="font-medium text-sm text-gray-900 dark:text-gray-100">
                      {row.personaname ?? "Unknown"}
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-sm text-gray-700 dark:text-gray-200">{row.steam}</td>
                <td className="px-4 py-3 text-sm font-medium text-gray-900 dark:text-gray-100">{row.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between mt-3">
        <div className="text-sm text-gray-600 dark:text-gray-300">
          Showing {(data?.results.length ?? 0)} rows
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
            className="px-3 py-1 rounded border bg-white dark:bg-gray-800 text-sm disabled:opacity-50"
          >
            Prev
          </button>
          <button
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={page >= totalPages}
            className="px-3 py-1 rounded border bg-white dark:bg-gray-800 text-sm disabled:opacity-50"
          >
            Next
          </button>
        </div>
      </div>

      {error && <div className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</div>}
    </div>
  );
}