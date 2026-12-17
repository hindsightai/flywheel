"use client";

import { createContext, useContext, useEffect, useState } from "react";

const STORAGE_KEY = "flywheel-sidebar";

interface ShellState {
  /** The open inbox filter. Empty means all teams, null means the inbox is closed. */
  inboxTeam: string | null;
  setInboxTeam: (team: string | null) => void;
  collapsed: boolean;
  toggle: () => void;
  /** True while the phone drawer shows the full rail. */
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
}

const ShellContext = createContext<ShellState>({ inboxTeam: null, setInboxTeam: () => {}, collapsed: false, toggle: () => {}, drawerOpen: false, setDrawerOpen: () => {} });

/**
 * Whether the sidebar is the icon rail, and whether the phone drawer is open. Shared through context because the control that flips it lives in the page
 * header, not in the sidebar: a collapsed rail has no room for a labelled button, and the header's left edge is where
 * the eye already is.
 */
export function ShellProvider({ children }: { children: React.ReactNode }) {
  const [inboxTeam, setInboxTeam] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Read after mount: the server cannot know the viewer's preference, and reading during render would mismatch.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(STORAGE_KEY) === "collapsed");
    } catch {}
  }, []);

  const toggle = () => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(STORAGE_KEY, next ? "collapsed" : "expanded");
      } catch {}
      return next;
    });
  };

  return <ShellContext.Provider value={{ inboxTeam, setInboxTeam, collapsed, toggle, drawerOpen, setDrawerOpen }}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellState {
  return useContext(ShellContext);
}
