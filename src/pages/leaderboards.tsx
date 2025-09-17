import React from "react";
import Layout from "../components/Layout";
import Link from "next/link";

const Leaderboards: React.FC = () => {
  return (
    <Layout>
      <div className="max-w-2xl mx-auto mt-8">
        <h1 className="text-3xl font-bold mb-6 text-center">Leaderboards</h1>
        <div className="flex flex-col gap-4 items-center">
          <Link href="/leaderboards/ttt" className="px-6 py-3 rounded bg-blue-600 text-white font-semibold shadow hover:bg-blue-700 transition">TTT Server Leaderboards</Link>
          <Link href="/leaderboards/prophunt" className="px-6 py-3 rounded bg-green-600 text-white font-semibold shadow hover:bg-green-700 transition">PropHunt Server Leaderboards</Link>
        </div>
      </div>
    </Layout>
  );
};

export default Leaderboards;
