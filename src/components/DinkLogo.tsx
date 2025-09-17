import Image from "next/image";
import React from "react";

/**
 * Renders the dinklogo.png from the public folder.
 * Usage:
 *   <DinkLogo width={128} height={128} />
 */
export const DinkLogo: React.FC<{ width?: number; height?: number; style?: React.CSSProperties }> = ({ width = 128, height = 128, style }) => (
  <Image
    src="/dinklogo.png"
    alt="Dink Logo"
    width={width}
    height={height}
    style={style}
    priority
  />
);

export default DinkLogo;
