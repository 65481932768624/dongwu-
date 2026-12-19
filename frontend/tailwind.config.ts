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
        // 「东吴钟楼 · 姑苏清砚」Architectural Academic Studio Tokens
        canvas: "#F6F7F9",
        surface: "#FFFFFF",
        stone: "#E2E6EC",
        "stone-strong": "#CBD2DC",
        dongwu: {
          DEFAULT: "#9B1B30",
          hover: "#801527",
          soft: "#FBF1F3",
          border: "#EBCAD0",
        },
        ink: {
          DEFAULT: "#162231",
          secondary: "#425066",
          muted: "#647285",
        },
        pine: {
          DEFAULT: "#1F6E58",
          soft: "#EEF7F4",
          border: "#C3E3D8",
        },
        lake: {
          DEFAULT: "#255C99",
          soft: "#EEF4FA",
          border: "#C6DAEE",
        },
        ginkgo: {
          DEFAULT: "#B7791F",
          soft: "#FDF6E9",
          border: "#EED7AE",
        },
      },
      fontFamily: {
        sans: [
          "Plus Jakarta Sans",
          "Noto Sans SC",
          "PingFang SC",
          "Microsoft YaHei",
          "system-ui",
          "sans-serif",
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
        panel: "10px",
        chip: "6px",
      },
    },
  },
  plugins: [],
};

export default config;
