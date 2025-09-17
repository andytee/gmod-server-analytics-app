

import React from 'react';
import Layout from '../components/Layout';
import ThemeToggle from '../components/ThemeToggle';
import BattleMetricsBanner from '../components/BattleMetricsBanner';
import DiscordWidget from '../components/DiscordWidget';



const Home: React.FC = () => {
    return (
        <Layout headerRight={<ThemeToggle />}>
            <BattleMetricsBanner serverId="33526612" />
            <DiscordWidget serverId="263536374198566914" />
        </Layout>
    );
};

export default Home;