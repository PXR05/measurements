import React, { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useApp } from "../model";
import { prefetchRoute } from "../router";
import { BrandMark } from "./BrandMark";
import { isSnapshotMode } from "../lib/snapshotMode";
import { cn } from "./ui";
import { Grid2x22 as NavGrid } from "pixelarticons/react/Grid2x22.js";
import { Compass as NavCompass } from "pixelarticons/react/Compass.js";
import { Search as NavSearch } from "pixelarticons/react/Search.js";
import { AudioWaveform as NavWave } from "pixelarticons/react/AudioWaveform.js";
import { ChartColumnDecreasing as NavChart } from "pixelarticons/react/ChartColumnDecreasing.js";
import { Map as NavMap } from "pixelarticons/react/Map.js";
import { CheckDouble as NavCheck } from "pixelarticons/react/CheckDouble.js";
import { Heart as NavHeart } from "pixelarticons/react/Heart.js";
import { SlidersHorizontal as NavSliders } from "pixelarticons/react/SlidersHorizontal.js";
import { SettingsCog as NavCog } from "pixelarticons/react/SettingsCog.js";
import { BookOpen as NavBook } from "pixelarticons/react/BookOpen.js";
import { ChevronLeft } from "pixelarticons/react/ChevronLeft.js";
import { ChevronRight } from "pixelarticons/react/ChevronRight.js";
import { Close } from "pixelarticons/react/Close.js";
import { Moon } from "pixelarticons/react/Moon.js";
import { Sun } from "pixelarticons/react/Sun.js";

export interface NavItem {
  label: string;
  to: string;
  match: (pathname: string) => boolean;
  icon: React.ComponentType<{ width?: number; height?: number; "aria-hidden"?: boolean }>;
  badge?: number;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export function buildNavGroups(compareCount: number, adminEnabled: boolean): NavGroup[] {
  const systemItems: NavItem[] = [
    ...(adminEnabled
      ? [
          {
            label: "Management",
            to: "/manage/jobs",
            match: (p: string) => p.startsWith("/manage"),
            icon: NavCog,
          },
        ]
      : []),
    {
      label: "Help & Docs",
      to: "/help",
      match: (p: string) => p.startsWith("/help"),
      icon: NavBook,
    },
  ];

  return [
    {
      label: "Browse",
      items: [
        { label: "Overview", to: "/overview", match: (p) => p === "/overview", icon: NavGrid },
        {
          label: "Explorer",
          to: "/explorer",
          match: (p) => p === "/explorer" || p.startsWith("/models/"),
          icon: NavCompass,
        },
        {
          label: "Compare",
          to: "/compare",
          match: (p) => p.startsWith("/compare"),
          icon: NavWave,
          badge: compareCount || undefined,
        },
      ],
    },
    {
      label: "Analyze",
      items: [
        { label: "Analysis", to: "/analysis", match: (p) => p.startsWith("/analysis"), icon: NavChart },
        { label: "Tuning map", to: "/research", match: (p) => p.startsWith("/research"), icon: NavMap },
        { label: "Quality overview", to: "/quality", match: (p) => p.startsWith("/quality"), icon: NavCheck },
        { label: "Find matches", to: "/recommendations", match: (p) => p.startsWith("/recommendations"), icon: NavHeart },
      ],
    },
    {
      label: "Tools",
      items: [
        { label: "Parametric EQ", to: "/eq", match: (p) => p.startsWith("/eq"), icon: NavSliders },
      ],
    },
    {
      label: "System",
      items: systemItems,
    },
  ];
}

type PxDrawerEl = HTMLElement & {
  open?: boolean;
  showModal?: () => void;
  close?: (returnValue?: string) => void;
};

function SidebarContent({
  compareCount,
  theme,
  onToggleTheme,
  onOpenPalette,
  collapsed,
  onToggleCollapse,
  isMobile,
  onCloseMobile,
}: {
  compareCount: number;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onOpenPalette: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  isMobile: boolean;
  onCloseMobile: () => void;
}) {
  const { pathname } = useLocation();
  const qc = useQueryClient();
  const { rig, adminEnabled } = useApp();
  const groups = buildNavGroups(compareCount, adminEnabled);
  const themeTitle = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  const showFull = isMobile || !collapsed;

  return (
    <>
      <div className="flex items-stretch justify-between h-[56px] min-h-[56px] border-b border-edge flex-none">
        <Link
          to="/"
          aria-label={!showFull ? "Measurements" : undefined}
          title={!showFull ? "Measurements" : undefined}
          onClick={onCloseMobile}
          className="flex-1 min-w-0 flex items-center text-fg no-underline hover:no-underline overflow-hidden"
        >
          <span className="inline-grid place-items-center w-[44px] h-[55px] flex-none">
            <BrandMark size={24} />
          </span>
          {showFull && (
            <span className="flex flex-col min-w-0 pr-4">
              <span className="font-display text-[14px] leading-none tracking-[0.01em] whitespace-nowrap">
                Measurements
              </span>
              {isSnapshotMode() && (
                <span className="mt-1 font-mono text-[9.5px] leading-none tracking-[0.08em] uppercase text-accent">
                  Snapshot
                </span>
              )}
            </span>
          )}
        </Link>
        {isMobile && (
          <button
            type="button"
            className="inline-grid place-items-center w-[56px] h-[55px] p-0 border-0 border-l border-edge bg-transparent text-fg hover:bg-surface-2 cursor-pointer flex-none"
            aria-label="Close navigation"
            onClick={onCloseMobile}
          >
            <Close width={18} height={18} aria-hidden />
          </button>
        )}
      </div>

      <button
        type="button"
        aria-label="Quick search"
        title="Quick search (Ctrl+K)"
        onClick={() => {
          onCloseMobile();
          onOpenPalette();
        }}
        className="flex items-center justify-between w-full h-[44px] min-h-[44px] border-0 border-b border-edge bg-surface-2/55 hover:bg-surface-2 text-fg cursor-pointer flex-none font-meta text-[12px] p-0 overflow-hidden"
      >
        <span className="inline-flex items-center min-w-0">
          <span className="inline-grid place-items-center w-[44px] h-[44px] flex-none">
            <NavSearch width={16} height={16} aria-hidden />
          </span>
          {showFull && <span>Search</span>}
        </span>
        {showFull && <kbd className="px-kbd mr-4">Ctrl K</kbd>}
      </button>

      <nav className="flex flex-col flex-1 min-h-0 overflow-y-auto overflow-x-hidden" aria-label="Workspace">
        {groups.map((group, gi) => (
          <div
            key={group.label}
            className={cn("flex flex-col", gi > 0 && "border-t border-edge")}
          >
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = item.match(pathname);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  aria-label={!showFull ? item.label : undefined}
                  title={!showFull ? item.label : undefined}
                  onMouseEnter={() => prefetchRoute(item.to, qc, rig)}
                  onFocus={() => prefetchRoute(item.to, qc, rig)}
                  onClick={onCloseMobile}
                  className={cn(
                    "relative flex items-center h-[44px] min-h-[44px] text-[13px] font-meta no-underline hover:no-underline transition-colors overflow-hidden",
                    active
                      ? "bg-surface-2 text-accent shadow-[inset_3px_0_var(--px-accent)]"
                      : "text-muted hover:bg-surface-2 hover:text-fg",
                  )}
                >
                  <span className="inline-grid place-items-center w-[44px] h-[44px] flex-none">
                    <Icon width={18} height={18} aria-hidden />
                  </span>
                  {showFull && (
                    <span className="flex-1 min-w-0 truncate pr-3">{item.label}</span>
                  )}
                  {item.badge != null && (
                    <b
                      className={cn(
                        "font-mono font-normal bg-accent text-accent-fg",
                        !showFull
                          ? "absolute top-1 right-1 px-1 text-[9px] leading-[1.35]"
                          : "mr-4 px-1.5 py-px text-[10.5px]",
                      )}
                    >
                      {item.badge}
                    </b>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <footer
        className={cn(
          "mt-auto border-t border-edge flex items-stretch flex-none",
          !showFull && "flex-col-reverse",
        )}
      >
        <button
          type="button"
          title={themeTitle}
          aria-label="Change theme"
          onClick={onToggleTheme}
          className="flex-1 min-w-0 flex items-center h-[44px] min-h-[44px] p-0 border-0 bg-surface-2/55 hover:bg-surface-2 text-fg font-meta text-[12px] cursor-pointer overflow-hidden"
        >
          <span className="inline-grid place-items-center w-[44px] h-[44px] flex-none">
            {theme === "dark" ? (
              <Sun width={18} height={18} aria-hidden />
            ) : (
              <Moon width={18} height={18} aria-hidden />
            )}
          </span>
          {showFull && <span className="pr-4 whitespace-nowrap">{theme === "dark" ? "Light mode" : "Dark mode"}</span>}
        </button>
        {!isMobile && (
          <button
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Minimize sidebar"}
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Minimize sidebar"}
            onClick={onToggleCollapse}
            className={cn(
              "inline-grid place-items-center w-[44px] h-[44px] min-h-[44px] p-0 border-0 bg-surface-2/55 hover:bg-surface-2 text-fg cursor-pointer flex-none",
              collapsed ? "border-b border-edge" : "border-l border-edge",
            )}
          >
            {collapsed ? (
              <ChevronRight width={18} height={18} aria-hidden />
            ) : (
              <ChevronLeft width={18} height={18} aria-hidden />
            )}
          </button>
        )}
      </footer>
    </>
  );
}

export function Sidebar({
  compareCount,
  theme,
  onToggleTheme,
  onOpenPalette,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: {
  compareCount: number;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onOpenPalette: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const drawerRef = useRef<PxDrawerEl>(null);
  const onCloseRef = useRef(onCloseMobile);
  onCloseRef.current = onCloseMobile;

  useEffect(() => {
    const el = drawerRef.current;
    if (!el) return;
    const handleClose = () => onCloseRef.current();
    el.addEventListener("px-close", handleClose);
    return () => el.removeEventListener("px-close", handleClose);
  }, []);

  useEffect(() => {
    const el = drawerRef.current;
    if (!el) return;
    if (mobileOpen && !el.open) {
      el.showModal?.();
    } else if (!mobileOpen && el.open) {
      el.close?.("");
    }
  }, [mobileOpen]);

  return (
    <>
      <aside
        aria-label="Primary navigation"
        className="hidden lg:flex sticky top-0 h-dvh flex-col bg-surface border-r border-edge overflow-hidden"
      >
        <SidebarContent
          compareCount={compareCount}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onOpenPalette={onOpenPalette}
          collapsed={collapsed}
          onToggleCollapse={onToggleCollapse}
          isMobile={false}
          onCloseMobile={onCloseMobile}
        />
      </aside>

      <px-drawer
        ref={drawerRef}
        side="left"
        size="sm"
        label="Primary navigation"
        className="px-nav-drawer lg:hidden"
      >
        {mobileOpen && (
          <div className="flex flex-col flex-1 min-h-full bg-surface">
            <SidebarContent
              compareCount={compareCount}
              theme={theme}
              onToggleTheme={onToggleTheme}
              onOpenPalette={onOpenPalette}
              collapsed={false}
              onToggleCollapse={onToggleCollapse}
              isMobile
              onCloseMobile={onCloseMobile}
            />
          </div>
        )}
      </px-drawer>
    </>
  );
}
