import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "东吴学途参谋 · 苏州大学学业发展与成长规划智能体",
  description:
    "烟雨东吴，学途有径。面向苏州大学本科生的对话式学业参谋，提供全校培养方案、跨专业路线、科研课题组、分档竞赛、研究生目录、江浙沪实习企业与校园政策全书。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-canvas text-ink font-sans antialiased selection:bg-dongwu-soft selection:text-dongwu">
        {children}
      </body>
    </html>
  );
}
