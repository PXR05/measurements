import React from "react";

export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      className="text-fg flex-none block"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <polygon
        points="0,6 4,2 8,6 12,2 16,6 16,14 12,10 8,14 4,10 0,14"
        fill="currentColor"
      />
    </svg>
  );
}
