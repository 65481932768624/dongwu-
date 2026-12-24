"use client";

export function DongwuSeal({ size = 38 }: { size?: number }) {
  return (
    <span className="jn-seal" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size} height={size} fill="none">
        <rect x="2" y="2" width="36" height="36" rx="6" fill="url(#jnSealBg)" />
        <rect x="5" y="5" width="30" height="30" rx="3.5" stroke="#F8E7D2" strokeWidth="1.2" strokeOpacity="0.82" />
        <path d="M12.5 11.5h15M20 9v21.5M14.2 17h11.6v7H14.2zM14.2 20.5h11.6M16.2 27l-3.2 2.5M23.8 27l3.2 2.5"
          stroke="#FFF9F0" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <svg width="0" height="0" className="absolute" aria-hidden="true">
        <defs>
          <linearGradient id="jnSealBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#A92A3E" />
            <stop offset="55%" stopColor="#8E1F32" />
            <stop offset="100%" stopColor="#6A1423" />
          </linearGradient>
        </defs>
      </svg>
    </span>
  );
}

export function JiangnanRibbon() {
  return (
    <div className="jn-ribbon" aria-hidden="true">
      <span className="jn-ribbon-line" />
      <svg viewBox="0 0 48 16" width="48" height="16" fill="none">
        <path d="M2 8h13M33 8h13" stroke="#A67626" strokeOpacity="0.55" strokeWidth="1" strokeLinecap="round" />
        <path d="M24 2l6 6-6 6-6-6 6-6z" stroke="#8E1F32" strokeOpacity="0.65" strokeWidth="1.1" fill="#FBF5E8" />
        <circle cx="24" cy="8" r="1.8" fill="#A67626" />
      </svg>
      <span className="jn-ribbon-line" />
    </div>
  );
}

export function JiangnanBannerBackdrop() {
  return (
    <div className="jn-banner-art" aria-hidden="true">
      <svg viewBox="0 0 920 140" preserveAspectRatio="xMaxYMid slice" fill="none">
        <defs>
          <linearGradient id="jnMistWave1" x1="0" y1="0" x2="1" y2="0.4">
            <stop offset="0%" stopColor="#23527C" stopOpacity="0" />
            <stop offset="58%" stopColor="#23527C" stopOpacity="0.06" />
            <stop offset="100%" stopColor="#1E6358" stopOpacity="0.14" />
          </linearGradient>
          <linearGradient id="jnMistWave2" x1="0.2" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#A67626" stopOpacity="0" />
            <stop offset="70%" stopColor="#A67626" stopOpacity="0.07" />
            <stop offset="100%" stopColor="#8E1F32" stopOpacity="0.10" />
          </linearGradient>
          <linearGradient id="jnLotusLeaf" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#1E6358" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#1E6358" stopOpacity="0.05" />
          </linearGradient>
        </defs>
        <path d="M360 140C470 92 560 112 690 68C775 40 845 55 920 26V140H360Z" fill="url(#jnMistWave1)" />
        <path d="M490 140C590 104 685 126 785 88C845 66 882 72 920 56V140H490Z" fill="url(#jnMistWave2)" />
        {/* Faint classical Suzhou pavilion eave silhouette */}
        <path d="M748 74c24-3 46-12 68-25 22 13 44 22 68 25-24 2-46 1-68-4-22 5-44 6-68 4z" fill="#23527C" fillOpacity="0.10" />
        <path d="M776 74v34M856 74v34M794 74v34M838 74v34" stroke="#23527C" strokeOpacity="0.11" strokeWidth="1.5" />
        {/* Subtle celadon lotus leaves & ripples */}
        <ellipse cx="670" cy="112" rx="34" ry="8" fill="url(#jnLotusLeaf)" />
        <ellipse cx="732" cy="122" rx="22" ry="5" fill="#1E6358" fillOpacity="0.10" />
        <path d="M645 124q24 7 48 0M712 132q20 5 42 0" stroke="#23527C" strokeOpacity="0.14" strokeWidth="1" fill="none" />
        {/* Delicate lotus bud */}
        <path d="M674 104c-4-11 0-21 5-27 5 6 9 16 5 27-2 2-8 2-10 0z" fill="#8E1F32" fillOpacity="0.18" />
        <path d="M671 104c-7-7-7-15-4-21 5 3 8 10 8 21M687 104c7-7 7-15 4-21-5 3-8 10-8 21" fill="#8E1F32" fillOpacity="0.10" />
        {/* Hexagonal Suzhou garden window watermark */}
        <g transform="translate(815 18)" opacity="0.14" stroke="#A67626" strokeWidth="1.1">
          <polygon points="22,0 44,13 44,39 22,52 0,39 0,13" />
          <polygon points="22,8 36,16 36,36 22,44 8,36 8,16" />
          <path d="M22 0v52M0 13l44 26M44 13L0 39" strokeWidth="0.6" />
        </g>
        {/* Falling ginkgo specks */}
        <path d="M582 36c5-5 13-3 14 3-7 3-12 2-14-3z" fill="#A67626" fillOpacity="0.28" className="jn-petal" />
        <path d="M636 62c4-4 10-2 11 2-5 2-9 2-11-2z" fill="#A67626" fillOpacity="0.22" className="jn-petal jn-petal-delay" />
      </svg>
    </div>
  );
}

export function JiangnanHeroArtwork() {
  return (
    <div className="jn-hero-art" aria-hidden="true">
      <svg viewBox="0 0 1120 460" preserveAspectRatio="xMaxYMid slice" fill="none">
        <defs>
          <radialGradient id="jnSunGlow" cx="84%" cy="18%" r="34%">
            <stop offset="0%" stopColor="#F6E2B8" stopOpacity="0.88" />
            <stop offset="52%" stopColor="#F0E1C6" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#F3F1EA" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="jnScrim" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#FFFEFA" stopOpacity="0.96" />
            <stop offset="46%" stopColor="#FFFEFA" stopOpacity="0.72" />
            <stop offset="68%" stopColor="#FFFEFA" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#FFFEFA" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="jnFarMtn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#23527C" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#23527C" stopOpacity="0.03" />
          </linearGradient>
          <linearGradient id="jnMidMtn" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1E6358" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#1E6358" stopOpacity="0.03" />
          </linearGradient>
          <linearGradient id="jnCanal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#23527C" stopOpacity="0.18" />
            <stop offset="55%" stopColor="#1E6358" stopOpacity="0.13" />
            <stop offset="100%" stopColor="#F3F1EA" stopOpacity="0.04" />
          </linearGradient>
          <linearGradient id="jnTower" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#8E1F32" stopOpacity="0.54" />
            <stop offset="100%" stopColor="#8E1F32" stopOpacity="0.22" />
          </linearGradient>
          <linearGradient id="jnRoof" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#263447" stopOpacity="0.62" />
            <stop offset="100%" stopColor="#192432" stopOpacity="0.38" />
          </linearGradient>
          <linearGradient id="jnWall" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.94" />
            <stop offset="100%" stopColor="#E6E1D5" stopOpacity="0.72" />
          </linearGradient>
        </defs>

        {/* Warm morning autumn sun halo */}
        <rect x="0" y="0" width="1120" height="460" fill="url(#jnSunGlow)" />

        {/* Distant ink-wash Jiangnan hills */}
        <path d="M400 285C510 218 600 188 690 210C790 235 860 142 965 168C1035 186 1080 150 1120 142V460H400V285Z" fill="url(#jnFarMtn)" />
        <path d="M510 318C615 256 710 234 795 258C875 280 955 208 1058 220C1086 223 1106 218 1120 214V460H510V318Z" fill="url(#jnMidMtn)" />

        {/* Drifting ink-cloud ribbons */}
        <g className="jn-cloud">
          <path d="M620 82c38-11 88-13 128-4 28 6 60-2 86-10 18-6 46-4 62 4-34 10-78 14-126 10-48-4-100 8-150 0z" fill="#FFFFFF" fillOpacity="0.70" />
          <path d="M790 128c42-12 96-10 142-2 30 5 64-4 92-12-26 15-78 20-128 16-38-3-76 6-106-2z" fill="#FFFFFF" fillOpacity="0.56" />
        </g>

        {/* Subtle homage to Soochow University Tiancizhuang Red-Brick Bell Tower */}
        <g transform="translate(904 72)" opacity="0.96">
          <path d="M26 0l17 34H9L26 0z" fill="#263447" fillOpacity="0.48" />
          <line x1="26" y1="-12" x2="26" y2="3" stroke="#8E1F32" strokeOpacity="0.62" strokeWidth="1.8" />
          <rect x="11" y="34" width="30" height="62" rx="1" fill="url(#jnTower)" />
          <circle cx="26" cy="52" r="8" fill="#FFFDF8" fillOpacity="0.92" stroke="#A67626" strokeOpacity="0.72" strokeWidth="1.3" />
          <path d="M26 52v-4.8M26 52l3.8 2" stroke="#8E1F32" strokeWidth="1.3" strokeLinecap="round" />
          <path d="M18 74a8 8 0 0 1 16 0v22H18V74z" fill="#192432" fillOpacity="0.22" />
          <rect x="-20" y="72" width="118" height="50" fill="url(#jnTower)" opacity="0.82" />
          <path d="M-26 72l44-17 44 17 40-15 0 15z" fill="#263447" fillOpacity="0.32" />
        </g>

        {/* Suzhou white-washed walls & black tiles (粉墙黛瓦马头墙) */}
        <g transform="translate(768 184)">
          <path d="M128 96V36h26v-12h14v-10h14v82H128z" fill="url(#jnWall)" />
          <path d="M126 36h30M152 24h18M166 14h18" stroke="url(#jnRoof)" strokeWidth="4.2" strokeLinecap="round" />
          <path d="M64 102V48h66v54H64z" fill="url(#jnWall)" />
          <path d="M56 49l41-16 41 16H56z" fill="url(#jnRoof)" />
          <circle cx="96" cy="70" r="9.5" fill="#1E6358" fillOpacity="0.24" stroke="#A67626" strokeOpacity="0.62" strokeWidth="1.1" />
          <path d="M182 104V40h98v64H182z" fill="url(#jnWall)" />
          <path d="M174 42l57-20 57 20H174z" fill="url(#jnRoof)" />
          <rect x="206" y="60" width="14" height="18" rx="1" fill="#23527C" fillOpacity="0.24" stroke="#A67626" strokeOpacity="0.50" strokeWidth="1" />
          <rect x="240" y="60" width="14" height="18" rx="1" fill="#23527C" fillOpacity="0.24" stroke="#A67626" strokeOpacity="0.50" strokeWidth="1" />
        </g>

        {/* Reflective Jiangnan canal & arched stone bridge */}
        <path d="M470 296H1120V460H470Z" fill="url(#jnCanal)" />
        <g transform="translate(658 242)">
          <path d="M0 54Q96 -6 192 54V72H144Q96 18 48 72H0V54Z" fill="#E3DEC8" stroke="#6E6A60" strokeOpacity="0.40" strokeWidth="1.2" />
          <path d="M4 52Q96 -8 188 52" stroke="#263447" strokeOpacity="0.42" strokeWidth="2.5" fill="none" />
          <path d="M48 74Q96 122 144 74" stroke="#23527C" strokeOpacity="0.24" strokeWidth="2" fill="#23527C" fillOpacity="0.08" />
        </g>

        {/* Delicate water ripples */}
        <g stroke="#23527C" strokeOpacity="0.22" strokeWidth="1.1" strokeLinecap="round">
          <path d="M620 330q36 4 72 0M770 342q42 5 84 0M910 326q45 4 90 0M690 366q50 5 100 0M860 378q60 4 120 0" />
        </g>

        {/* Subtle celadon lotus cluster */}
        <g transform="translate(970 328)">
          <ellipse cx="0" cy="18" rx="34" ry="8" fill="#1E6358" fillOpacity="0.28" />
          <ellipse cx="52" cy="28" rx="28" ry="6.5" fill="#1E6358" fillOpacity="0.22" />
          <ellipse cx="-44" cy="30" rx="22" ry="5" fill="#1E6358" fillOpacity="0.18" />
          <path d="M12 12c-5-14 0-26 7-33 7 7 12 19 7 33-3 3-11 3-14 0z" fill="#8E1F32" fillOpacity="0.40" />
          <path d="M8 12c-10-8-10-18-5-26 6 4 11 13 11 26M30 12c10-8 10-18 5-26-6 4-11 13-11 26" fill="#8E1F32" fillOpacity="0.24" />
          <path d="M19 14v18" stroke="#1E6358" strokeOpacity="0.38" strokeWidth="1.4" />
        </g>

        {/* Graceful swaying weeping willow fronds */}
        <g className="jn-willow" stroke="#1E6358" strokeOpacity="0.34" strokeWidth="1.35" strokeLinecap="round" fill="none">
          <path d="M1046 0c-18 65-28 135-18 228" />
          <path d="M1066 0c-10 72-18 148-6 246" strokeOpacity="0.26" />
          <path d="M1086 0c-22 58-40 122-36 205" strokeOpacity="0.28" />
          <path d="M1104 0c-12 68-22 140-10 220" strokeOpacity="0.22" />
          <path d="M1022 0c-26 48-48 105-44 172" strokeOpacity="0.22" />
        </g>

        {/* Floating golden ginkgo leaves */}
        <g fill="#A67626">
          <path d="M742 54c6-7 16-4 18 4-8 4-15 3-18-4z" fillOpacity="0.42" className="jn-petal" />
          <path d="M826 98c5-6 13-3 14 3-6 3-12 2-14-3z" fillOpacity="0.34" className="jn-petal jn-petal-delay" />
          <path d="M684 168c4-5 11-2 12 3-6 2-10 2-12-3z" fillOpacity="0.32" className="jn-petal jn-petal-late" />
        </g>

        {/* Soft left scrim keeping text ultra-legible */}
        <rect x="0" y="0" width="1120" height="460" fill="url(#jnScrim)" />
      </svg>
    </div>
  );
}

export function JiangnanSidebarCrest() {
  return (
    <div className="jn-sidebar-art" aria-hidden="true">
      <svg viewBox="0 0 260 210" fill="none" preserveAspectRatio="xMidYMax meet">
        {/* Faint Suzhou hexagonal lattice window */}
        <g transform="translate(148 34)" opacity="0.20" stroke="#A67626" strokeWidth="1.1">
          <polygon points="36,0 72,21 72,63 36,84 0,63 0,21" />
          <polygon points="36,12 60,26 60,58 36,72 12,58 12,26" />
          <path d="M36 0v84M0 21l72 42M72 21L0 63" strokeWidth="0.7" />
        </g>
        {/* Distant mist curve */}
        <path d="M0 165C55 135 125 152 195 122C225 109 245 114 260 108V210H0V165Z" fill="#23527C" fillOpacity="0.06" />
        <path d="M0 184C72 156 146 172 260 144V210H0V184Z" fill="#1E6358" fillOpacity="0.08" />
        {/* Delicate ink-wash bamboo stalks & leaves */}
        <g stroke="#1E6358" strokeOpacity="0.28" strokeLinecap="round">
          <path d="M44 210c4-42 6-86 14-142" strokeWidth="2.2" />
          <path d="M48 168l4-2M52 132l4-2M55 96l4-2" strokeWidth="2" />
          <path d="M74 210c2-36 10-78 24-122" strokeWidth="1.5" strokeOpacity="0.22" />
        </g>
        <g fill="#1E6358" fillOpacity="0.22">
          <path d="M58 68c16-8 29-7 38-3-12 7-25 10-38 3z" />
          <path d="M58 70c-14-10-26-10-34-6 10 8 22 12 34 6z" />
          <path d="M54 102c18-5 30-1 37 5-13 4-25 3-37-5z" />
          <path d="M98 88c14-10 26-10 34-6-10 9-22 12-34 6z" fillOpacity="0.16" />
          <path d="M94 96c-12-7-22-6-29-1 9 6 19 8 29 1z" fillOpacity="0.16" />
        </g>
      </svg>
    </div>
  );
}
