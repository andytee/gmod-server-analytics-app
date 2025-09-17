import React, { useEffect, useState } from "react";
import { useRouter } from 'next/router';
import PlayerWinsTable from "../../components/PlayerWinsTable";
import PlayerScoresTable from "../../components/PlayerScoresTable";
import Layout from "../../components/Layout";

const TTTLeaderboards: React.FC = () => {
  const router = useRouter();
  const [tab, setTab] = useState<"wins" | "scores">("wins");

  // Sync tab from URL on first load and when router changes (supports back/forward)
  useEffect(() => {
    if (!router.isReady) return;
    const q = router.query.tab;
    if (q === 'scores' || q === 'wins') {
      setTab(q as 'wins' | 'scores');
    } else {
      // default to wins and keep URL clean
      router.replace({ pathname: router.pathname, query: { ...router.query, tab: 'wins' } }, undefined, { shallow: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router.isReady, router.query.tab]);

  const setTabAndPush = (next: 'wins' | 'scores') => {
    setTab(next);
    // update URL without full reload
    router.replace({ pathname: router.pathname, query: { ...router.query, tab: next } }, undefined, { shallow: true });
  };

  return (
    <Layout>
      <div className="max-w-2xl mx-auto mt-8 p-6">
        <h1 className="text-3xl font-bold mb-6 text-center">TTT Server Leaderboards</h1>

        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setTabAndPush("wins")}
            className={`px-3 py-2 rounded ${tab === "wins" ? "bg-blue-600 text-white" : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border dark:border-gray-700"}`}
          >
            Wins
          </button>
          <button
            onClick={() => setTabAndPush("scores")}
            className={`px-3 py-2 rounded ${tab === "scores" ? "bg-blue-600 text-white" : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border dark:border-gray-700"}`}
          >
            Scores
          </button>
        </div>

        <div>
          {tab === "wins" ? (
            <PlayerWinsTable />
          ) : (
            <PlayerScoresTable asOf="2025-09-17" />
          )}
        </div>
      </div>
    </Layout>
  );
};

export default TTTLeaderboards;
