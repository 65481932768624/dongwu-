import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        // 「姑苏数字园林 · 东吴书院」Restrained Xuan-Paper, Ink & Daiqing Tokens
        canvas: "#F4F0E6",
        surface: "#FFFEFA",
        stone: "#DCD6C8",
        "stone-strong": "#A8B0A8",
        dongwu: {
          DEFAULT: "#9A2835",
          hover: "#7D1E2A",
          soft: "#FAF1F0",
          border: "#E1BEB9",
        },
        ink: {
          DEFAULT: "#1C1C1A",
          secondary: "#3D4644",
          muted: "#5E6763",
        },
        pine: {
          DEFAULT: "#4D6041",
          soft: "#EFF3EA",
          border: "#BFCBB5",
        },
        lake: {
          DEFAULT: "#3F5B5A",
          soft: "#ECF2F0",
          border: "#B9CBC9",
        },
        ginkgo: {
          DEFAULT: "#9B7B3C",
          soft: "#FBF6EA",
          border: "#E2CFA4",
        },
        plum: {
          DEFAULT: "#6D5B6B",
          soft: "#F5F1F4",
          border: "#D8CBD5",
        },
      },
      fontFamily: {
        sans: [
          "Noto Sans SC",
          "PingFang SC",
          "Hiragino Sans GB",
          "Microsoft YaHei UI",
          "Microsoft YaHei",
          "system-ui",
          "sans-serif",
        ],
        serif: [
          "Source Han Serif SC",
          "Noto Serif SC",
          "STZhongsong",
          "Songti SC",
          "STSong",
          "FangSong",
          "PingFang SC",
          "Microsoft YaHei UI",
          "Georgia",
          "serif",
        ],
        mono: [
          "JetBrains Mono",
          "Cascadia Code",
          "ui-monospace",
          "SFMono-Regular",
          "monospace",
        ],
      },
      borderRadius: {
        panel: "12px",
        chip: "8px",
      },
    },
  },
  plugins: [],
};

export default config;
