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
        // 「烟雨东吴 · 姑苏雅韵」Jiangnan Water-Town & Scholarly Porcelain Tokens
        canvas: "#F3F1EA",
        surface: "#FFFEFA",
        stone: "#DDD7C9",
        "stone-strong": "#C4BBA7",
        dongwu: {
          DEFAULT: "#8E1F32",
          hover: "#731727",
          soft: "#FAF0F1",
          border: "#E3BEC4",
        },
        ink: {
          DEFAULT: "#192432",
          secondary: "#3E4D5F",
          muted: "#647285",
        },
        pine: {
          DEFAULT: "#1E6358",
          soft: "#EBF4F2",
          border: "#B7D9D2",
        },
        lake: {
          DEFAULT: "#23527C",
          soft: "#EBF2F8",
          border: "#BFD4E6",
        },
        ginkgo: {
          DEFAULT: "#A67626",
          soft: "#FBF5E8",
          border: "#E6CFA0",
        },
        plum: {
          DEFAULT: "#5E4370",
          soft: "#F4F0F7",
          border: "#D8CCE3",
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
