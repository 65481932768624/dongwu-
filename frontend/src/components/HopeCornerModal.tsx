"use client";

import { useEffect, useRef, useState } from "react";
import { Flame, Play, Quote, RefreshCw, Sparkles, Volume2, X } from "lucide-react";

function assetUrl(path: string) {
  const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return `${prefix}${path}`;
}

interface HopeVideo {
  id: string;
  title: string;
  subtitle: string;
  tag: string;
  duration: string;
  videoUrl: string;
  posterUrl: string;
  quotes: Array<{ author: string; text: string }>;
}

const HOPE_VIDEOS: HopeVideo[] = [
  {
    id: "hope_fuyao",
    title: "《扶摇 · 东吴少年志》",
    subtitle: "献给保研、考研与每一位正在蛰伏蓄力的东吴追光人",
    tag: "保研考研破局",
    duration: "00:20",
    videoUrl: assetUrl("/hope/hope_fuyao.mp4"),
    posterUrl: assetUrl("/hope/hope_fuyao.webp"),
    quotes: [
      { author: "青莲居士 · 李白", text: "大鹏一日同风起，扶摇直上九万里！" },
      { author: "摩诘居士 · 王维", text: "一身转战三千里，一剑曾当百万师！" },
      { author: "革命领袖 · 毛泽东", text: "孩儿立志出乡关，学不成名誓不还！" },
      { author: "清代诗人 · 龚自珍", text: "我劝天公重抖擞，不拘一格降人才！" },
      { author: "东吴学途 · 致保研考研人", text: "今朝蛰伏蓄锋芒，明朝扶摇破九霄！" },
    ],
  },
  {
    id: "hope_xinghuo",
    title: "《星火 · 平庸者逆袭》",
    subtitle: "致每一个从零起步、不甘平凡、在深夜书桌前咬牙坚持的你",
    tag: "平凡者逆袭",
    duration: "00:20",
    videoUrl: assetUrl("/hope/hope_xinghuo.mp4"),
    posterUrl: assetUrl("/hope/hope_xinghuo.webp"),
    quotes: [
      { author: "唐代诗仙 · 李白", text: "长风破浪会有时，直挂云帆济沧海！" },
      { author: "北宋文豪 · 苏轼", text: "古之立大事者，不惟有超世之才，亦必有坚忍不拔之志！" },
      { author: "寒门砺志 · 古语箴言", text: "生如蝼蚁，当立鸿鹄之志；命如纸薄，应有不屈之心！" },
      { author: "近代先驱 · 鲁迅", text: "愿中国青年都摆脱冷气，只是向上走！" },
      { author: "致每一位赶路人", text: "星光不问赶路人，时光不负有心人！" },
    ],
  },
  {
    id: "hope_polang",
    title: "《破浪 · 养天地正气》",
    subtitle: "百年东吴精神 × 苏小吴陪你一起跨过风雨，共赴山海",
    tag: "百年东吴魂",
    duration: "00:20",
    videoUrl: assetUrl("/hope/hope_polang.mp4"),
    posterUrl: assetUrl("/hope/hope_polang.webp"),
    quotes: [
      { author: "苏州大学 · 百年校训", text: "养天地正气，法古今完人！" },
      { author: "姑苏先贤 · 范仲淹", text: "先天下之忧而忧，后天下之乐而乐！" },
      { author: "宋代文宗 · 欧阳修", text: "追风赶月莫停留，平芜尽处是春山！" },
      { author: "少年壮志 · 砺剑东吴", text: "少年何妨梦摘星，敢挽桑弓射玉衡！" },
      { author: "苏小吴 · 陪你上岸", text: "莫道前路多风雨，天赐庄畔待君归！" },
    ],
  },
];

const SPARK_QUOTES = [
  { text: "大鹏一日同风起，扶摇直上九万里！", author: "李白", note: "别被眼前的绩点或起点困住，风起的那一天，所有沉淀都会托你腾空。" },
  { text: "孩儿立志出乡关，学不成名誓不还。", author: "毛泽东", note: "既然选定了考研或保研这条路，就把退路折成船帆。" },
  { text: "追风赶月莫停留，平芜尽处是春山。", author: "欧阳修", note: "刷完这一套真题，熬过这一段最安静的冬天，春天就在前面。" },
  { text: "古之立大事者，不惟有超世之才，亦必有坚忍不拔之志。", author: "苏轼", note: "普通人逆袭的终极武器从来不是天赋，而是每天多坚持一小时的复利。" },
  { text: "愿中国青年都摆脱冷气，只是向上走，不必听自暴自弃者流的话。", author: "鲁迅", note: "远离消耗你的焦虑与丧气，今天只和昨天的自己较劲。" },
  { text: "生如蝼蚁，当立鸿鹄之志；命如纸薄，应有不屈之心。", author: "古语砺志", note: "出身与基础决定起点，但只有你的倔强能决定终点。" },
  { text: "千淘万漉虽辛苦，吹尽狂沙始到金。", author: "刘禹锡", note: "实验室的报错、推免的等待、初试的模考，都在把你打磨成真金。" },
  { text: "养天地正气，法古今完人。", author: "苏州大学校训", note: "从 1900 年东吴钟楼到现在，一代代东吴人都在用笃行书写答案。" },
  { text: "关关难过关关过，前路漫漫亦灿灿。", author: "致追光者", note: "把大目标拆成今天就能完成的 3 件小事，走着走着就翻过了山。" },
  { text: "世界上只有一种真正的英雄主义，那就是认清生活的真相后依然热爱它。", author: "罗曼·罗兰", note: "允许自己偶尔疲惫，休息 10 分钟后，再帅气地回到战场。" },
];

export function HopeCornerModal({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate?: (view: "chat" | "grad_paths" | "competitions" | "companies") => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const rafRef = useRef<number>(0);
  const copyTimerRef = useRef<number>(0);
  const [activeId, setActiveId] = useState(HOPE_VIDEOS[0].id);
  const [sparkIndex, setSparkIndex] = useState(0);
  const [copied, setCopied] = useState(false);

  const activeVideo = HOPE_VIDEOS.find((v) => v.id === activeId) ?? HOPE_VIDEOS[0];
  const spark = SPARK_QUOTES[sparkIndex];

  function handleClose() {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = 0;
    }
    videoRef.current?.pause();
    onClose();
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    if (open && dialog && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog?.open) {
      videoRef.current?.pause();
      dialog.close();
    }
  }, [open]);

  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, []);

  function selectVideo(id: string) {
    setActiveId(id);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const el = videoRef.current;
      if (el) {
        el.load();
        void el.play().catch(() => {});
      }
    });
  }

  function nextSpark() {
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = 0;
    }
    setCopied(false);
    setSparkIndex((prev) => (prev + 1) % SPARK_QUOTES.length);
  }

  async function copySpark() {
    try {
      await navigator.clipboard.writeText(`「${spark.text}」—— ${spark.author}`);
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = 0;
        setCopied(false);
      }, 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="希望角 · 东吴燃灯影院"
      className="studio-dialog jn-hope-modal"
      onCancel={(event) => {
        event.preventDefault();
        handleClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      {open && (
        <div className="jn-hope-shell">
          <header className="jn-hope-header">
            <div className="flex items-center gap-3">
              <span className="jn-hope-flame" aria-hidden="true">
                <Flame size={20} />
              </span>
              <div>
                <h2 className="font-serif text-xl font-bold tracking-wide text-[#FFF8EB]">
                  希望角 · 东吴燃灯影院
                </h2>
                <p className="text-xs text-[#E8D7BC]">
                  苏小吴为你收藏的高燃励志影集与强心语录 —— 累了就来充一次电，再赴山海！
                </p>
              </div>
            </div>
            <button
              type="button"
              className="jn-hope-close"
              aria-label="关闭希望角"
              onClick={handleClose}
            >
              <X size={18} />
            </button>
          </header>

          <div className="jn-hope-body">
            {/* Cinema Stage + Mascot Companion Column */}
            <div className="jn-hope-grid">
              <div className="space-y-3">
                <div className="jn-hope-player-frame" role="tabpanel" id="hope-video-panel" aria-labelledby={`hope-tab-${activeVideo.id}`}>
                  <video
                    ref={videoRef}
                    key={activeVideo.id}
                    src={activeVideo.videoUrl}
                    poster={activeVideo.posterUrl}
                    controls
                    playsInline
                    preload="none"
                    className="h-full w-full rounded-lg bg-[#090C12] object-contain"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="studio-tag studio-tag-dongwu">{activeVideo.tag}</span>
                      <h3 className="font-serif text-lg font-bold text-ink">{activeVideo.title}</h3>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-ink-secondary">{activeVideo.subtitle}</p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-ginkgo-border bg-ginkgo-soft px-3 py-1 text-xs font-medium text-[#7B5210]">
                    <Volume2 size={14} /> 建议开启声音 · 史诗交响高燃配乐（纯享无机械配音）
                  </span>
                </div>

                {/* Video Switcher Strip */}
                <div className="grid gap-2.5 sm:grid-cols-3" role="tablist" aria-label="希望角励志视频列表">
                  {HOPE_VIDEOS.map((item, idx) => {
                    const selected = item.id === activeVideo.id;
                    return (
                      <button
                        key={item.id}
                        id={`hope-tab-${item.id}`}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls="hope-video-panel"
                        onKeyDown={(event) => {
                          if (event.key === "ArrowRight") {
                            event.preventDefault();
                            selectVideo(HOPE_VIDEOS[(idx + 1) % HOPE_VIDEOS.length].id);
                          } else if (event.key === "ArrowLeft") {
                            event.preventDefault();
                            selectVideo(HOPE_VIDEOS[(idx - 1 + HOPE_VIDEOS.length) % HOPE_VIDEOS.length].id);
                          }
                        }}
                        onClick={() => selectVideo(item.id)}
                        className={`jn-hope-thumb ${selected ? "is-active" : ""}`}
                      >
                        <div className="relative aspect-video w-full overflow-hidden rounded-md bg-[#0E131D]">
                          <img
                            src={item.posterUrl}
                            alt={item.title}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                          <span className="jn-hope-play-badge">
                            <Play size={12} fill="currentColor" /> {item.duration}
                          </span>
                        </div>
                        <div className="mt-2 text-left">
                          <div className="text-xs font-semibold text-ink">{item.title}</div>
                          <div className="mt-0.5 text-[11px] text-ink-muted">{item.tag}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Full Video Script / Quotes Highlight */}
                <section className="rounded-xl border border-stone bg-[#FAF7F0] p-3.5">
                  <h4 className="mb-2 flex items-center gap-1.5 font-serif text-sm font-bold text-dongwu">
                    <Sparkles size={14} /> 本片高燃台词与名言赏析
                  </h4>
                  <ol className="grid gap-2 sm:grid-cols-2">
                    {activeVideo.quotes.map((q, idx) => (
                      <li
                        key={idx}
                        className="rounded-lg border border-stone/70 bg-white/90 px-3 py-2 text-xs leading-5"
                      >
                        <p className="font-serif text-[13px] font-semibold text-ink">「{q.text}」</p>
                        <p className="mt-0.5 text-[11px] text-ink-muted">—— {q.author}</p>
                      </li>
                    ))}
                  </ol>
                  <p className="mt-2.5 text-[11px] leading-4 text-ink-muted">
                    背景交响配乐：Clash Defiant / Volatile Reaction / Hero Down — Kevin MacLeod (incompetech.com), CC BY 4.0
                  </p>
                </section>
              </div>

              {/* Right Column: Full-Body Mascot Su Xiaowu + Daily Spark Quote Box */}
              <aside className="flex flex-col gap-3">
                <div className="jn-mascot-showcase">
                  <div className="flex items-center justify-between">
                    <span className="studio-tag studio-tag-dongwu">苏大校徽拟人 · 东吴守护灵</span>
                    <span className="font-serif text-xs font-semibold text-[#8E1F32]">苏小吴</span>
                  </div>
                  <div className="jn-mascot-stage">
                    <img
                      src={assetUrl("/mascot/su-xiaowu-full.webp")}
                      alt="苏州大学校徽拟人化形象苏小吴"
                      loading="lazy"
                      className="mx-auto max-h-64 w-auto object-contain drop-shadow-[0_12px_20px_rgba(142,31,50,0.18)]"
                    />
                  </div>
                  <p className="text-xs leading-5 text-ink-secondary">
                    以<strong>苏州大学红黑双色校徽</strong>、<strong>天赐庄红砖钟楼</strong>与<strong>金秋银杏</strong>为灵感凝结而成。无论你正在冲刺保研、死磕考研，还是从零起步逆风翻盘，苏小吴都陪你把每一步走成风景。
                  </p>
                </div>

                {/* Interactive Quote Spark Box */}
                <div className="jn-spark-card">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-serif text-sm font-bold text-[#8E1F32]">
                      <Quote size={15} /> 今日强心签
                    </span>
                    <button type="button" className="studio-button !min-h-7 !px-2.5 !py-1 !text-xs" onClick={nextSpark}>
                      <RefreshCw size={12} /> 换一签
                    </button>
                  </div>
                  <blockquote className="mt-2.5 font-serif text-base font-bold leading-7 text-ink">
                    “{spark.text}”
                  </blockquote>
                  <p className="mt-1 text-right text-xs font-medium text-[#A67626]">—— {spark.author}</p>
                  <p className="mt-2 rounded-lg bg-white/80 px-2.5 py-2 text-xs leading-5 text-ink-secondary">
                    {spark.note}
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button type="button" className="studio-button !min-h-7 !px-2.5 !py-1 !text-xs" onClick={() => void copySpark()}>
                      {copied ? "已复制金句 ✓" : "复制设为壁纸/签名"}
                    </button>
                  </div>
                </div>

                {/* Actionable Jump Back to Grind */}
                {onNavigate && (
                  <div className="rounded-xl border border-stone bg-[#FFFEFA] p-3">
                    <p className="mb-2 text-xs font-semibold text-ink-muted">热血已满格，立刻投入行动：</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="studio-primary !min-h-8 !px-3 !py-1 !text-xs"
                        onClick={() => {
                          handleClose();
                          onNavigate("grad_paths");
                        }}
                      >
                        查 227 研招与保研细则
                      </button>
                      <button
                        type="button"
                        className="studio-button !min-h-8 !px-3 !py-1 !text-xs"
                        onClick={() => {
                          handleClose();
                          onNavigate("competitions");
                        }}
                      >
                        冲刺 T0 硬核竞赛
                      </button>
                      <button
                        type="button"
                        className="studio-button !min-h-8 !px-3 !py-1 !text-xs"
                        onClick={() => {
                          handleClose();
                          onNavigate("companies");
                        }}
                      >
                        看 235 家江浙沪实习企业
                      </button>
                    </div>
                  </div>
                )}
              </aside>
            </div>
          </div>
        </div>
      )}
    </dialog>
  );
}
