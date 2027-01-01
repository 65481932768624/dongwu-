"use client";

import { useEffect, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type { AgentBackendMode, AgentChatTurn } from "@/types/agentStream";
import { api } from "@/lib/api";
import { usesServerAgent } from "@/lib/adapter/agentClient";
import { browserAgentMode } from "@/lib/adapter/agentStreamClient";
import {
  agentProxyUrl,
  clearSessionLlmConfig,
  loadSessionLlmConfig,
  localAgentUrl,
  saveSessionLlmConfig,
  validEndpoint,
  type SessionLlmConfig,
} from "@/lib/llmClient";
import { Modal } from "../WorkspaceUI";
import { ENGINE_MODE_LABELS } from "./agentUiTypes";

const DIRECT_URL = "https://api.deepseek.com/v1";
type Mode = "default" | NonNullable<SessionLlmConfig["agentMode"]>;

export interface AgentEngineModalProps {
  busy: boolean;
  last?: AgentChatTurn;
}

export function AgentEngineModal({ busy, last }: AgentEngineModalProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("default");
  const [active, setActive] = useState<AgentBackendMode>();
  const [base, setBase] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [hint, setHint] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let live = true;
    const c = loadSessionLlmConfig();
    setActive(browserAgentMode(c));
    if (process.env.NEXT_PUBLIC_STATIC_DEMO !== "1" && usesServerAgent(c)) {
      void api.agentStatus(true).then(s => {
        if (live && s.backend_mode) setActive(s.backend_mode);
      }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [revision]);

  useEffect(() => {
    if (last?.mode) setActive(last.mode);
  }, [last?.mode, last?.id]);

  // Clear temporary API key from component memory on unmount.
  useEffect(() => () => { setKey(""); }, []);

  function closeModal() {
    setKey("");
    setHint("");
    setOpen(false);
  }

  function show() {
    const c = loadSessionLlmConfig();
    setMode(usesServerAgent(c) ? "default" : c.agentMode || "direct_api");
    setBase(c.baseUrl);
    setModel(c.model);
    setKey(c.apiKey);
    setHint("");
    setOpen(true);
  }

  function preset(next: Mode) {
    setMode(next);
    setBase(
      next === "direct_api"
        ? DIRECT_URL
        : next === "local_gguf"
          ? localAgentUrl
          : next === "cloud_proxy"
            ? agentProxyUrl
            : "",
    );
    setModel(next === "direct_api" ? "deepseek-chat" : "");
    setKey("");
    setHint("");
  }

  function save() {
    const url = base.trim();
    if (mode === "default") {
      clearSessionLlmConfig();
    } else {
      if (mode !== "offline_hybrid" && !validEndpoint(url, mode === "local_gguf")) {
        setHint("请使用 HTTPS 地址，本地模型请使用回环地址。");
        return;
      }
      if (mode === "direct_api" && !key.trim()) {
        setHint("请填写自己的 API Key。");
        return;
      }
      if ((mode === "direct_api" || mode === "local_gguf") && !model.trim()) {
        setHint("请填写模型名称。");
        return;
      }
      saveSessionLlmConfig({
        enabled: mode !== "offline_hybrid",
        agentMode: mode,
        model: model.trim(),
        baseUrl: url,
        apiKey: mode === "direct_api" || mode === "local_gguf" ? key.trim() : "",
      });
    }
    setKey("");
    setOpen(false);
    setRevision(v => v + 1);
  }

  return (
    <>
      <button
        type="button"
        className="aw-engine"
        disabled={busy}
        onClick={show}
        aria-label="配置模型服务"
        title="配置模型服务"
      >
        <i data-offline={active === "offline_hybrid"} />
        {active ? ENGINE_MODE_LABELS[active] : "连接中"}
        <ChevronDown size={13} />
      </button>
      {open && (
        <Modal open label="模型设置" onClose={closeModal}>
          <div className="aw-config">
            <div className="aw-meter">
              <h2>模型设置</h2>
              <button type="button" aria-label="关闭设置" onClick={closeModal}><X size={18} /></button>
            </div>
            <label className="aw-field">
              使用方式
              <select value={mode} onChange={e => preset(e.target.value as Mode)}>
                <option value="default">使用站点默认服务</option>
                <option value="cloud_proxy">云端代理</option>
                <option value="direct_api">自定义 API</option>
                <option value="local_gguf">本地模型</option>
                <option value="offline_hybrid">仅用离线检索</option>
              </select>
            </label>
            {mode === "default" && (
              <button type="button" className="aw-tint" onClick={() => preset("direct_api")}>
                一键切到 DeepSeek API（填 Key 即可用）
              </button>
            )}
            {mode === "offline_hybrid" ? (
              <p>仅查询本地校内目录，无法生成新草稿。</p>
            ) : mode !== "default" && (
              <>
                {mode === "direct_api" && (
                  <button type="button" className="aw-tint" onClick={() => preset("direct_api")}>
                    填入 DeepSeek 官方预设
                  </button>
                )}
                <label className="aw-field">
                  服务地址
                  <input
                    value={base}
                    type="url"
                    placeholder="https://api.deepseek.com/v1"
                    onChange={e => { setBase(e.target.value); setKey(""); }}
                  />
                </label>
                <label className="aw-field">
                  模型名称{mode === "cloud_proxy" && "（可选）"}
                  <input maxLength={120} placeholder="deepseek-chat" value={model} onChange={e => setModel(e.target.value)} />
                </label>
                {mode !== "cloud_proxy" && (
                  <label className="aw-field">
                    API Key{mode === "local_gguf" && "（可选）"}
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="sk-..."
                      value={key}
                      onChange={e => setKey(e.target.value)}
                    />
                  </label>
                )}
                <small>请只使用信任的服务。设置仅保存在当前标签页会话中。</small>
              </>
            )}
            {hint && <p role="alert">{hint}</p>}
            <button type="button" className="aw-primary" onClick={save}>保存设置</button>
          </div>
        </Modal>
      )}
    </>
  );
}
