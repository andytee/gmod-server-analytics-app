
import React, { ReactNode } from "react";
import DinkLogo from "./DinkLogo";
import SideNav from "./SideNav";
import ThemeToggle from "./ThemeToggle";

interface LayoutProps {
  children: ReactNode;
  headerRight?: ReactNode;
}

const Layout: React.FC<LayoutProps> = ({ children, headerRight }) => {
  return (
    <div className="min-h-screen flex bg-white dark:bg-black text-black dark:text-white transition-colors">
      <SideNav />
      <div className="flex-1 flex flex-col min-h-screen">
        <header className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-gray-800">
          <div className="flex items-center">
            <DinkLogo width={96} height={96} />
            <span className="ml-3 text-xl font-bold">Dinkleberg's Gmod Analytics Platform</span>
          </div>
          <div className="flex items-center gap-4">
            {headerRight}
            <ThemeToggle />
          </div>
        </header>
        <main className="p-4 flex-1">{children}</main>
      </div>
    </div>
  );
};

export default Layout;
