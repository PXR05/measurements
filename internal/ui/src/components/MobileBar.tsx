import React from "react";
import { Link } from "react-router-dom";
import { Menu as MenuIcon } from "pixelarticons/react/Menu.js";
import { Search as SearchIcon } from "pixelarticons/react/Search.js";
import { BrandMark } from "./BrandMark";

export function MobileBar({
  onOpenMenu,
  onOpenPalette,
}: {
  onOpenMenu: () => void;
  onOpenPalette: () => void;
}) {
  return (
    <header className="flex lg:hidden items-stretch justify-between sticky top-0 z-30 w-full h-14 bg-surface border-b border-edge">
      <button
        type="button"
        className="inline-grid place-items-center w-14 h-14 p-0 border-0 border-r border-edge bg-transparent text-fg hover:bg-surface-2 cursor-pointer flex-none"
        aria-label="Open navigation"
        onClick={onOpenMenu}
      >
        <MenuIcon width={20} height={20} aria-hidden />
      </button>
      <Link
        className="flex-1 inline-flex items-center justify-center gap-2 text-fg no-underline hover:no-underline min-w-0"
        to="/"
      >
        <BrandMark size={22} />
        <span className="font-display text-[14px] leading-none whitespace-nowrap">
          Measurements
        </span>
      </Link>
      <button
        type="button"
        className="inline-grid place-items-center w-14 h-14 p-0 border-0 border-l border-edge bg-transparent text-fg hover:bg-surface-2 cursor-pointer flex-none"
        aria-label="Quick search"
        onClick={onOpenPalette}
      >
        <SearchIcon width={20} height={20} aria-hidden />
      </button>
    </header>
  );
}
