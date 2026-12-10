// A copy of apps/web/src/components/brand-mark.tsx; the apps share no code.
// Paths come from scripts/generate_brand_icons.ts, which also draws the
// icons; change the geometry there and copy its printed paths to both.
//
// Player 1 takes the text colour and Player 2 stays blue. Both dots are cut
// out, so they always match each other and the background behind them, which
// keeps the mark right on the dark header and the light footer alike, and on
// the console's light and dark themes.
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      focusable="false"
      viewBox="0 0 141 114"
    >
      <path
        d="M22.87 24L64.87 24C68.74 24 71.32 27.13 70.64 31L57.23 107C56.55 110.87 52.87 114 49 114L7 114C3.13 114 0.55 110.87 1.23 107L14.64 31C15.32 27.13 19 24 22.87 24ZM25.93 69a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z"
        fill="currentColor"
        fillRule="evenodd"
      />
      <path
        d="M91.87 0L133.87 0C137.74 0 140.32 3.13 139.64 7L126.23 83C125.55 86.87 121.87 90 118 90L76 90C72.13 90 69.55 86.87 70.23 83L83.64 7C84.32 3.13 88 0 91.87 0ZM94.93 45a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z"
        fill="#2b68ff"
        fillRule="evenodd"
      />
    </svg>
  );
}
