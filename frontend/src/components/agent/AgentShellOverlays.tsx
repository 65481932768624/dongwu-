"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type FormEvent } from "react";
import { Database, RefreshCw, X } from "lucide-react";
import type { ResourceTarget } from "@/types/navigation";
import { api } from "@/lib/api";
import { getApiBase } from "@/lib/adapter/apiBase";
import {
  retryBackendConnection,
  subscribeBackendFallback,
  type BackendFallbackState,
} from "@/lib/adapter/backendFallback";
import { sanitizeCorrection } from "@/lib/privacy";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { Modal, type CorrectionTarget } from "../WorkspaceUI";
import { AgentTransparencyModal } from "./AgentTransparencyModal";

const DongwuMascotPet = dynamic(() => import("../DongwuMascotPet").then(m => m.DongwuMascotPet), { ssr: false });
const CommandSearchModal = dynamic(() => import("../CommandSearchModal").then(m => m.CommandSearchModal), { ssr: false });

export function BackendFallbackBanner() {
  const [state, setState] = useState<BackendFallbackState["status"]>("online");
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(
    () =>
      subscribeBackendFallback(({ status }) => {
        setState(status);
        if (status === "online") {
          setHidden(false);
          setFailed(false);
        }
      }),
    [],
  );
  if (state === "online" || hidden || process.env.NEXT_PUBLIC_STATIC_DEMO === "1") return null;
  const local = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):8000\//.test(getApiBase());
  return (
    <div className="aw-fallback" role="status">
      <Database size={15} />
      <span>{local ? "未检测到本地后端（8000 端口）" : "暂时无法连接服务"}，已自动无缝切换至内置校本静态知识库</span>
      <div>
        <button type="button" disabled={state === "probing"} onClick={async () => setFailed(!(await retryBackendConnection()))}>
          <RefreshCw size={13} />
          {state === "probing" ? "连接中…" : failed ? "仍离线 · 重试连接" : "重试连接"}
        </button>
        <button type="button" onClick={() => setHidden(true)}>收起</button>
      </div>
    </div>
  );
}

function DataCorrectionModal({ initial, close }: { initial: CorrectionTarget; close: () => void }) {
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const clean = sanitizeCorrection({
      target_type: initial.type,
      target_id: String(form.get("id")),
      issue_description: String(form.get("issue")),
      suggested_source_url: String(form.get("url")),
    });
    if (clean.invalidUrl || !clean.fields.target_id || !clean.fields.issue_description) {
      setFeedback("请核对条目、问题描述和来源网址。");
      return;
    }
    setBusy(true);
    try {
      const result = await api.submitCorrection({ ...clean.fields, target_type: initial.type }, clean.passed);
      setFeedback(result.message + (result.ticket_id ? " · " + result.ticket_id : ""));
      setDone(result.status === "recorded");
    } catch {
      setFeedback("暂时无法提交，请稍后重试。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open label="提交数据纠错" onClose={close}>
      <form className="aw-config" onSubmit={submit}>
        <div className="aw-meter">
          <h2>提交数据纠错</h2>
          <button type="button" aria-label="关闭纠错" onClick={close}><X size={18} /></button>
        </div>
        {!done && (
          <>
            <label className="aw-field">条目名称或编号<input name="id" defaultValue={initial.id} required maxLength={150} /></label>
            <label className="aw-field">问题描述<textarea name="issue" required maxLength={1500} /></label>
            <label className="aw-field">来源网址（可选）<input name="url" type="url" /></label>
            <button type="submit" className="aw-primary" disabled={busy}>提交纠错</button>
          </>
        )}
        <p role="status">{feedback}</p>
      </form>
    </Modal>
  );
}

export interface AgentShellOverlaysProps {
  pet: boolean;
  mascotAvoidRight: number;
  searchOpen: boolean;
  transparencyOpen: boolean;
  correction?: CorrectionTarget;
  session: AgentSession;
  onCloseSearch: () => void;
  onCloseTransparency: () => void;
  onCloseCorrection: () => void;
  onOpenResource: (resource: ResourceTarget) => void;
  onNavigateView: (next: "agent" | "courses" | "career" | "labs" | "competitions" | "grad_paths" | "public_party" | "awards_academies") => void;
}

export function AgentShellOverlays({
  pet,
  mascotAvoidRight,
  searchOpen,
  transparencyOpen,
  correction,
  session,
  onCloseSearch,
  onCloseTransparency,
  onCloseCorrection,
  onOpenResource,
  onNavigateView,
}: AgentShellOverlaysProps) {
  return (
    <>
      {pet && (
        <DongwuMascotPet
          defaultExpanded
          avoidRightPx={mascotAvoidRight}
          reading={session.isStreaming}
          onNavigate={next => {
            if (next === "companies") onOpenResource({ view: "companies", id: "" });
            else onNavigateView(next === "chat" ? "agent" : next);
          }}
        />
      )}
      {searchOpen && <CommandSearchModal agentOnly open onClose={onCloseSearch} onOpen={onOpenResource} />}
      {transparencyOpen && (
        <AgentTransparencyModal
          open={transparencyOpen}
          session={session}
          onClose={onCloseTransparency}
          onNavigateAgent={() => onNavigateView("agent")}
        />
      )}
      {correction && <DataCorrectionModal initial={correction} close={onCloseCorrection} />}
    </>
  );
}
