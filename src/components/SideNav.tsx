import React from "react";
import { HomeIcon, ChartBarIcon, Cog6ToothIcon } from "@heroicons/react/24/outline";

const navItems = [
  { name: "Home", icon: HomeIcon, href: "/" },
  { name: "Leaderboards", icon: ChartBarIcon, href: "/leaderboards" },
  { name: "Settings", icon: Cog6ToothIcon, href: "/settings" },
];

const SideNav: React.FC = () => (
  <nav className="h-full w-56 bg-gray-100 dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 flex flex-col py-6 px-2 transition-colors">
    <ul className="space-y-2">
      {navItems.map(({ name, icon: Icon, href }) => (
        <li key={name}>
          <a
            href={href}
            className="flex items-center gap-3 px-4 py-2 rounded-lg text-gray-800 dark:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-800 transition-colors"
          >
            <Icon className="h-5 w-5" />
            <span className="font-medium">{name}</span>
          </a>
        </li>
      ))}
    </ul>
  </nav>
);

export default SideNav;
