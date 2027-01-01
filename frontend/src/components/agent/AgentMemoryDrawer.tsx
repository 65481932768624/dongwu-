"use client";

import { useState, type FormEvent } from "react";
import { BookMarked, Check, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import type { MemoryCategory, StoredMemoryFact } from "@/types/agentMemory";
import { domainTags, skillTags } from "@/lib/core/attachmentSummary";
import { validateMemoryFact } from "@/lib/core/longTermMemory";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { Modal } from "../WorkspaceUI";

const CATEGORY_LABELS: Record<MemoryCategory, string> = {
  academic: "学业指标",
  goal: "发展目标",
  preference: "学习偏好",
  experience: "技能与经历",
};

const GOAL_CHOICES = [
  "保研",
  "考研",
  "海外留学",
  "就业",
  "考公与选调",
  "科研进组",
  "转专业",
  "奖学金与综测",
  "创新创业",
];

const CAMPUS_CHOICES = ["未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区"];

type FactSlot =
  | "current_gpa"
  | "target_gpa"
  | "completed_gpa_credits"
  | "goal"
  | "weekly_hours"
  | "campus"
  | "skill"
  | "experience";

const SLOTS_BY_CATEGORY: Record<MemoryCategory, { slot: FactSlot; label: string }[]> = {
  academic: [
    { slot: "current_gpa", label: "当前累计 GPA (0–4)" },
    { slot: "target_gpa", label: "目标累计 GPA (1–4)" },
    { slot: "completed_gpa_credits", label: "已修计绩学分 (0–300)" },
  ],
  goal: [{ slot: "goal", label: "主要发展目标" }],
  preference: [
    { slot: "weekly_hours", label: "每周可投入小时 (1–84)" },
    { slot: "campus", label: "偏好校区" },
  ],
  experience: [
    { slot: "skill", label: "已掌握技能" },
    { slot: "experience", label: "参与过的方向/项目" },
  ],
};

function defaultSlotValue(slot: FactSlot): string {
  switch (slot) {
    case "current_gpa": return "3.40";
    case "target_gpa": return "3.65";
    case "completed_gpa_credits": return "45";
    case "weekly_hours": return "8";
    case "campus": return CAMPUS_CHOICES[0];
    case "goal": return GOAL_CHOICES[0];
    case "skill": return skillTags[0];
    case "experience": return domainTags[0];
  }
}

function buildCanonicalText(slot: FactSlot, rawValue: string): string {
  const val = rawValue.trim();
  switch (slot) {
    case "current_gpa": return `当前 GPA ${val}`;
    case "target_gpa": return `目标 GPA ${val}`;
    case "completed_gpa_credits": return `已修计绩学分 ${val}`;
    case "weekly_hours": return `每周可用 ${val} 小时`;
    case "campus": return `偏好${val}`;
    case "goal": return val;
    case "skill": return `掌握 ${val}`;
    case "experience": return `参加${val}`;
  }
}

export interface AgentMemoryDrawerProps {
  open: boolean;
  session: AgentSession;
  onClose: () => void;
}

export function AgentMemoryDrawer({ open, session, onClose }: AgentMemoryDrawerProps) {
  const { longTermMemory: store, memoryWarning } = session;
  const [category, setCategory] = useState<MemoryCategory>("academic");
  const [slot, setSlot] = useState<FactSlot>("target_gpa");
  const [inputValue, setInputValue] = useState("3.65");
  const [formError, setFormError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [editError, setEditError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  if (!open) return null;

  const enabledCount = store.facts.filter(f => f.enabled).length;

  function switchCategory(nextCat: MemoryCategory) {
    const nextSlot = SLOTS_BY_CATEGORY[nextCat][0].slot;
    setCategory(nextCat);
    setSlot(nextSlot);
    setInputValue(defaultSlotValue(nextSlot));
    setFormError("");
  }

  function switchSlot(nextSlot: FactSlot) {
    setSlot(nextSlot);
    setInputValue(defaultSlotValue(nextSlot));
    setFormError("");
  }

  function handleAdd(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!store.enabled) {
      setFormError("请先开启上方的「跨会话长期记忆」总开关，再添加记忆事实。");
      return;
    }
    if (store.facts.length >= 20) {
      setFormError("已达到 20 条上限，请先删除或编辑已有记录。");
      return;
    }
    const candidateText = buildCanonicalText(slot, inputValue);
    const check = validateMemoryFact({ id: "m_preview", category, text: candidateText });
    if (!check.ok) {
      setFormError(
        check.reason === "sensitive"
          ? "含疑似隐私、商业薪资或非法字符，已拦截，请仅填写规范学业事实。"
          : "数值或格式不在允许范围内（当前 GPA 0–4、目标 GPA 1–4、学分 0–300、每周 1–84 小时）。",
      );
      return;
    }
    const saved = session.rememberFact({ category, text: check.fact.text });
    if (!saved) {
      setFormError("该类别的同类事实已存在（请在下方列表直接编辑）或存储被其他标签页更新。");
    }
  }

  function startEdit(fact: StoredMemoryFact) {
    setEditingId(fact.id);
    setEditText(fact.text);
    setEditError("");
  }

  function saveEdit(fact: StoredMemoryFact) {
    setEditError("");
    const check = validateMemoryFact({ id: fact.id, category: fact.category, text: editText });
    if (!check.ok) {
      setEditError(
        check.reason === "sensitive"
          ? "含敏感内容，禁止保存。请移除个人信息或薪资词。"
          : "格式不合法：请沿用标准格式（如「目标 GPA 3.65」「每周可用 8 小时」「掌握 Python」）。",
      );
      return;
    }
    const ok = session.updateMemoryFact(fact.id, { category: fact.category, text: check.fact.text });
    if (ok) {
      setEditingId(null);
      setEditText("");
    } else {
      setEditError("保存失败，请检查是否与已有记录冲突。");
    }
  }

  return (
    <Modal open={open} drawer label="长期学业记忆" onClose={onClose}>
      <div className="aw-memory-drawer">
        <div className="aw-meter aw-drawer-head">
          <div className="aw-drawer-title">
            <BookMarked size={18} />
            <h2>跨会话长期学业记忆</h2>
          </div>
          <button type="button" className="aw-icon-btn" aria-label="关闭学业记忆" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <section className="aw-memory-consent">
          <label className="aw-memory-toggle">
            <input
              type="checkbox"
              checked={store.enabled}
              onChange={e => {
                setFormError("");
                session.setLongTermMemoryEnabled(e.target.checked);
              }}
            />
            <span>
              <b>{store.enabled ? "已启用跨会话长期记忆" : "跨会话长期记忆已关闭（默认）"}</b>
              <small>启用后将向新对话注入最多 12 条已启用的规范事实</small>
            </span>
          </label>
          <p className="aw-memory-disclosure">
            <ShieldCheck size={14} />
            长期记忆仅在本机持久保存。启用后，经过确认的必要事实会随本轮请求发送至当前选择的模型服务。可随时关闭或删除。
          </p>
        </section>

        {memoryWarning && (
          <p className="aw-memory-warn" role="alert">{memoryWarning}</p>
        )}

        <form className="aw-memory-form" onSubmit={handleAdd}>
          <h3>新增规范化事实</h3>
          <div className="aw-memory-form-grid">
            <label className="aw-field">
              类别
              <select
                aria-label="记忆类别"
                value={category}
                onChange={e => switchCategory(e.target.value as MemoryCategory)}
              >
                {(Object.keys(CATEGORY_LABELS) as MemoryCategory[]).map(cat => (
                  <option key={cat} value={cat}>{CATEGORY_LABELS[cat]}</option>
                ))}
              </select>
            </label>
            <label className="aw-field">
              事实项
              <select
                aria-label="记忆事实项"
                value={slot}
                onChange={e => switchSlot(e.target.value as FactSlot)}
              >
                {SLOTS_BY_CATEGORY[category].map(item => (
                  <option key={item.slot} value={item.slot}>{item.label}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="aw-field">
            规范取值
            {slot === "goal" ? (
              <select aria-label="规范取值" value={inputValue} onChange={e => setInputValue(e.target.value)}>
                {GOAL_CHOICES.map(g => <option key={g} value={g}>{g}</option>)}
              </select>
            ) : slot === "campus" ? (
              <select aria-label="规范取值" value={inputValue} onChange={e => setInputValue(e.target.value)}>
                {CAMPUS_CHOICES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            ) : slot === "skill" ? (
              <select aria-label="规范取值" value={inputValue} onChange={e => setInputValue(e.target.value)}>
                {skillTags.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            ) : slot === "experience" ? (
              <select aria-label="规范取值" value={inputValue} onChange={e => setInputValue(e.target.value)}>
                {domainTags.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            ) : (
              <input
                aria-label="规范取值"
                type="number"
                step={slot === "weekly_hours" ? 1 : slot === "completed_gpa_credits" ? 0.5 : 0.01}
                min={slot === "weekly_hours" || slot === "target_gpa" ? 1 : 0}
                max={slot === "weekly_hours" ? 84 : slot === "completed_gpa_credits" ? 300 : 4}
                value={inputValue}
                onChange={e => setInputValue(e.target.value)}
                required
              />
            )}
          </label>

          <div className="aw-memory-preview-bar">
            <small>标准事实预览：<b>{buildCanonicalText(slot, inputValue)}</b></small>
            <button type="submit" className="aw-tint" disabled={!store.enabled || store.facts.length >= 20}>
              <Plus size={14} />添加记忆
            </button>
          </div>
          {formError && <p role="alert">{formError}</p>}
        </form>

        <section className="aw-memory-list-section">
          <div className="aw-meter">
            <h3>已保存事实（{store.facts.length} / 20）</h3>
            <small className="tabular-nums">启用 {enabledCount} 条 · 单轮上限 12 条</small>
          </div>

          {!store.facts.length ? (
            <p className="aw-snap-muted">暂无长期记忆。开启上方开关后可手动添加，或在对话中一键确认记忆建议。</p>
          ) : (
            <ul className="aw-memory-list">
              {store.facts.map(fact => (
                <li key={fact.id} className="aw-memory-item" data-enabled={fact.enabled}>
                  {editingId === fact.id ? (
                    <div className="aw-memory-edit">
                      <input
                        aria-label="编辑记忆内容"
                        value={editText}
                        maxLength={120}
                        onChange={e => setEditText(e.target.value)}
                      />
                      {editError && <small role="alert">{editError}</small>}
                      <div className="aw-memory-item-actions">
                        <button type="button" className="aw-tint" onClick={() => saveEdit(fact)}>
                          <Check size={13} />保存
                        </button>
                        <button type="button" onClick={() => { setEditingId(null); setEditError(""); }}>取消</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <label className="aw-memory-item-main">
                        <input
                          type="checkbox"
                          checked={fact.enabled}
                          aria-label={`启用或停用记忆：${fact.text}`}
                          onChange={() => session.updateMemoryFact(fact.id, { enabled: !fact.enabled })}
                        />
                        <div>
                          <b>{fact.text}</b>
                          <small>
                            {CATEGORY_LABELS[fact.category]} · {fact.source === "confirmed_candidate" ? "对话确认" : "手动添加"}
                          </small>
                        </div>
                      </label>
                      <div className="aw-memory-item-actions">
                        <button
                          type="button"
                          className="aw-icon-btn"
                          aria-label={`编辑 ${fact.text}`}
                          onClick={() => startEdit(fact)}
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          className="aw-icon-btn aw-history-del"
                          aria-label={`删除 ${fact.text}`}
                          onClick={() => session.removeMemoryFact(fact.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {store.facts.length > 0 && (
            <div className="aw-memory-clear-row">
              {confirmClear ? (
                <>
                  <span>确认清空全部 {store.facts.length} 条长期记忆？</span>
                  <button
                    type="button"
                    className="aw-danger-btn"
                    onClick={() => { session.clearLongTermMemory(); setConfirmClear(false); }}
                  >
                    确认清空
                  </button>
                  <button type="button" onClick={() => setConfirmClear(false)}>取消</button>
                </>
              ) : (
                <button type="button" className="aw-danger-ghost" onClick={() => setConfirmClear(true)}>
                  <Trash2 size={13} />清空全部记忆
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </Modal>
  );
}
