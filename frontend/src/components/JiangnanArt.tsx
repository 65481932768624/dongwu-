"use client";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

export function DongwuSeal({ size = 38 }: { size?: number }) {
  return (
    <span className="jn-seal" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size} height={size} fill="none">
        <defs>
          <linearGradient id="jnSealBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#AD2C40" />
            <stop offset="55%" stopColor="#8E1F32" />
            <stop offset="100%" stopColor="#651321" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="36" height="36" rx="6" fill="url(#jnSealBg)" />
        <rect x="5" y="5" width="30" height="30" rx="3.5" stroke="#F8E7D2" strokeWidth="1.2" strokeOpacity="0.86" />
        <path
          d="M12.5 11.5h15M20 9v21.5M14.2 17h11.6v7H14.2zM14.2 20.5h11.6M16.2 27l-3.2 2.5M23.8 27l3.2 2.5"
          stroke="#FFF9F0"
          strokeWidth="1.55"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function JiangnanRibbon() {
  return (
    <div className="jn-ribbon" aria-hidden="true">
      <span className="jn-ribbon-line" />
      <svg viewBox="0 0 64 16" width="64" height="16" fill="none">
        <path d="M2 8h16M46 8h16" stroke="#A67626" strokeOpacity="0.6" strokeWidth="1" strokeLinecap="round" />
        <path d="M32 2l6 6-6 6-6-6 6-6z" stroke="#8E1F32" strokeOpacity="0.72" strokeWidth="1.15" fill="#FBF5E8" />
        <path d="M21 8l3-3 3 3-3 3-3-3zM37 8l3-3 3 3-3 3-3-3z" stroke="#1E6358" strokeOpacity="0.55" strokeWidth="0.9" fill="#EBF4F2" />
        <circle cx="32" cy="8" r="1.8" fill="#A67626" />
      </svg>
      <span className="jn-ribbon-line" />
    </div>
  );
}

/**
 * Refined Jiangnan ink-wash & Soochow Bell Tower watercolor strip framed through
 * a subtle Suzhou moon-gate (月洞门) & gilt lattice motif, dissolving cleanly into
 * Xuan-paper negative space on the left for high-contrast editorial typography.
 */
export function JiangnanBannerBackdrop() {
  return (
    <div className="jn-banner-art" aria-hidden="true">
      <div className="jn-moongate-frame">
        <img
          src={assetUrl("/art/jiangnan-banner.webp")}
          alt=""
          loading="eager"
          decoding="async"
          className="jn-banner-painting"
        />
        <div className="jn-banner-scrim" />
      </div>
      {/* Subtle Suzhou moon-gate & gilt lattice hairline rim */}
      <svg className="jn-moongate-rim" viewBox="0 0 260 120" fill="none" preserveAspectRatio="xMaxYMid slice">
        <path
          d="M52 120C52 56 102 6 168 6C212 6 244 26 260 54"
          stroke="#C8A96A"
          strokeOpacity="0.46"
          strokeWidth="1.15"
        />
        <path
          d="M62 120C62 62 108 16 168 16C209 16 240 34 260 62"
          stroke="#3F5B5A"
          strokeOpacity="0.24"
          strokeWidth="0.85"
          strokeDasharray="3 4"
        />
      </svg>
      <svg className="jn-corner-lattice" viewBox="0 0 88 88" fill="none">
        <path d="M84 4H46v8h30v30h8V4z" stroke="#C8A96A" strokeOpacity="0.52" strokeWidth="1.1" />
        <path d="M76 12H58v6h12v12h6V12z" stroke="#B24A3B" strokeOpacity="0.34" strokeWidth="0.9" />
        <path d="M46 12h12M76 30v12" stroke="#3F5B5A" strokeOpacity="0.28" strokeWidth="0.8" />
      </svg>
    </div>
  );
}

/**
 * Museum-grade Jiangnan watercolor panorama featuring Soochow University's
 * Tiancizhuang red-brick Bell Tower, Suzhou gables, stone arch bridge, wupeng boat,
 * lotus pond, swaying willow, and golden ginkgo leaves.
 */
export function JiangnanHeroArtwork() {
  return (
    <div className="jn-hero-art" aria-hidden="true">
      <img
        src={assetUrl("/art/jiangnan-hero.webp")}
        alt=""
        loading="eager"
        decoding="async"
        className="jn-hero-painting"
      />
      <div className="jn-hero-scrim" />
      {/* Subtle antique corner scroll filigree */}
      <svg className="jn-hero-corner" viewBox="0 0 120 120" fill="none">
        <path d="M114 6H56v10h48v48h10V6z" stroke="#A67626" strokeOpacity="0.45" strokeWidth="1.15" />
        <path d="M104 16H74v8h22v22h8V16z" stroke="#8E1F32" strokeOpacity="0.32" strokeWidth="1" />
      </svg>
    </div>
  );
}

export function JiangnanSidebarCrest() {
  return (
    <div className="jn-sidebar-art" aria-hidden="true">
      <svg viewBox="0 0 260 196" fill="none" preserveAspectRatio="xMidYMax meet">
        {/* Suzhou octagonal garden lattice window (漏窗) */}
        <g transform="translate(154 24)" opacity="0.3" stroke="#C8A96A" strokeWidth="1.1">
          <polygon points="34,0 68,20 68,60 34,80 0,60 0,20" />
          <polygon points="34,11 57,24 57,56 34,69 11,56 11,24" stroke="#3F5B5A" strokeOpacity="0.65" />
          <path d="M34 0v80M0 20l68 40M68 20L0 60" strokeWidth="0.7" />
        </g>
        {/* Distant misty hills & canal reflections in Daiqing & Moss */}
        <path d="M0 150C55 122 125 138 195 108C225 96 245 100 260 94V196H0V150Z" fill="#3F5B5A" fillOpacity="0.068" />
        <path d="M0 168C72 142 146 158 260 130V196H0V168Z" fill="#6F7F5E" fillOpacity="0.088" />
        {/* Delicate ink-wash bamboo with restrained GPU breathing sway */}
        <g className="jn-bamboo-sway">
          <g stroke="#3F5B5A" strokeOpacity="0.34" strokeLinecap="round">
            <path d="M40 196c4-40 6-82 14-136" strokeWidth="2.2" />
            <path d="M44 156l4-2M48 120l4-2M51 86l4-2" strokeWidth="2" />
            <path d="M70 196c2-34 10-74 24-116" strokeWidth="1.5" strokeOpacity="0.24" />
          </g>
          <g fill="#6F7F5E" fillOpacity="0.28">
            <path d="M54 58c16-8 29-7 38-3-12 7-25 10-38 3z" />
            <path d="M54 60c-14-10-26-10-34-6 10 8 22 12 34 6z" />
            <path d="M50 92c18-5 30-1 37 5-13 4-25 3-37-5z" />
            <path d="M94 78c14-10 26-10 34-6-10 9-22 12-34 6z" fillOpacity="0.2" />
          </g>
        </g>
        {/* Tiny vermilion seal colophon */}
        <g transform="translate(184 156)">
          <rect x="0" y="0" width="58" height="22" rx="3" fill="#B24A3B" fillOpacity="0.09" stroke="#B24A3B" strokeOpacity="0.38" strokeWidth="0.9" />
          <text x="29" y="14.5" textAnchor="middle" fill="#9A2835" fillOpacity="0.82" fontSize="9.5" fontFamily="Songti SC, STSong, serif" letterSpacing="1.5">
            移步换景
          </text>
        </g>
      </svg>
    </div>
  );
}

/** Minimalist vermilion square seal colophon for workspace footer (尾 · 留白). */
export function ColophonSeal() {
  return (
    <span className="jn-colophon-seal" aria-hidden="true">
      <svg viewBox="0 0 24 24" width={18} height={18} fill="none">
        <rect x="1.5" y="1.5" width="21" height="21" rx="3" fill="#B24A3B" fillOpacity="0.1" stroke="#B24A3B" strokeWidth="1.25" />
        <text x="12" y="15.5" textAnchor="middle" fill="#9A2835" fontSize="10.5" fontWeight="700" fontFamily="Songti SC, STSong, serif">
          吴
        </text>
      </svg>
    </span>
  );
}
