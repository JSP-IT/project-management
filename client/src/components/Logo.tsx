/** Product mark: the columns of a board with a finished task. Decorative, because the product name is always next to it. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect x="2" y="2" width="28" height="28" rx="8" className="logo__bg" />
      <g className="logo__second">
        <rect x="7" y="8" width="5" height="16" rx="1.8" />
        <rect x="13.5" y="8" width="5" height="10" rx="1.8" />
      </g>
      <g className="logo__first">
        <rect x="20" y="8" width="5" height="5.5" rx="1.8" />
        <path d="M14.6 22.2l3 3 7-7.4" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
