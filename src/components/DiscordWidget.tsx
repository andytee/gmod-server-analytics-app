import React from "react";

/**
 * Embeds a Discord server widget using an iframe.
 * @param serverId The Discord server ID (not invite code)
 * @param height Optional height in pixels (default: 400)
 * @param width Optional width in pixels (default: 100%)
 * Usage: <DiscordWidget serverId="YOUR_SERVER_ID" />
 */
const DiscordWidget: React.FC<{ serverId: string; height?: number; width?: string | number; style?: React.CSSProperties }> = ({ serverId, height = 400, width = "100%", style }) => {
  const src = `https://discord.com/widget?id=${serverId}&theme=dark`;
  return (
    <iframe
      title="Discord Widget"
      src={src}
      width={width}
      height={height}
      allowTransparency={true}
      frameBorder={0}
      sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
      style={{ borderRadius: 8, ...style }}
    />
  );
};

export default DiscordWidget;
