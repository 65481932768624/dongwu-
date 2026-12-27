import type { Metadata } from "next";
import "./globals.css";
import "./styles/jiangnan.css";
import "./styles/mascot.css";
import "./styles/hope-corner.css";
import "./styles/advisor.css";
import "./styles/spotlight.css";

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
      <body className="min-h-screen bg-canvas text-ink font-sans antialiased selection:bg-dongwu-soft selection:text-dongwu">
        {children}
      </body>
    </html>
  );
}
