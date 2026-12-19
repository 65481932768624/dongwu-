import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "东吴学途参谋 · 苏州大学学业发展与成长规划智能体",
  description:
    "面向苏州大学本科生的课程先修图谱、校内科研课题组导航、分档竞赛匹配、多方向就业能力路线与保研奖助双创政策智能工作台。",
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
