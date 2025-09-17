import React from "react";

/**
 * Renders a BattleMetrics server banner for a given server ID.
 * You can find the server ID by searching for your server on BattleMetrics and copying the numeric ID from the URL.
 * Example: https://www.battlemetrics.com/servers/gmod/<serverId>
 *
 * Usage:
 *   <BattleMetricsBanner serverId="1234567" />
 */

export const BattleMetricsBanner: React.FC<{ serverId: string; style?: React.CSSProperties }> = ({ serverId, style }) => {
  // Use the working BattleMetrics banner image URL format as provided by the user.
  const bannerUrl = `https://cdn.battlemetrics.com/b/standardVertical/${serverId}.png?foreground=%23EEEEEE&linkColor=%231185ec&lines=%23333333&background=%23222222&chart=players%3A24H&chartColor=%23FF0700&maxPlayersHeight=300`;
  const linkUrl = `https://www.battlemetrics.com/servers/gmod/${serverId}`;

  return (
    <a href={linkUrl} target="_blank" rel="noopener noreferrer" style={style}>
      <img src={bannerUrl} alt="Garry's Mod Server Banner" style={{ maxWidth: "100%", height: "auto", border: 0, ...style }} />
    </a>
  );
};

export default BattleMetricsBanner;
