"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Download, UserRound, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { demoPassword, demoStudents } from "@/lib/studentDemoAccounts";
import { requestError } from "@/lib/workspace";
import type { StudentAccount, StudentImportResult } from "@/types/api";
import { Failure, Loading, Modal } from "./WorkspaceUI";

const personalizationNote = "登录仅用于自动置顶您的本专业岗位、研究生方向与实习企业，完全不影响您自由切换和浏览苏大全部 143 个专业与全库资源";
const formError = (error: unknown) => error instanceof Error && /[\u3400-\u9fff]/.test(error.message) ? error.message : requestError(error);

export function StudentAuthModal({ open, onClose, student, onStudent }: {
  open: boolean; onClose: () => void; student: StudentAccount | null;
  onStudent: (student: StudentAccount | null, prioritize?: boolean) => void;
}) {
  const [tab, setTab] = useState<"login" | "import">("login");
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [file, setFile] = useState<File>();
  const [admin, setAdmin] = useState("");
  const [remoteAuthorization, setRemoteAuthorization] = useState(false);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof api.studentAuth.rosterSummary>>>();
  const [summaryError, setSummaryError] = useState("");
  const [summaryPending, setSummaryPending] = useState(false);
  const [result, setResult] = useState<StudentImportResult>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const summaryRequest = useState(() => ({ id: 0 }))[0];

  async function refreshSummary() {
    const requestId = ++summaryRequest.id;
    setSummaryPending(true);
    setSummaryError("");
    try {
      const nextSummary = await api.studentAuth.rosterSummary();
      if (requestId === summaryRequest.id) setSummary(nextSummary);
    }
    catch (cause) { if (requestId === summaryRequest.id) setSummaryError(formError(cause)); }
    finally { if (requestId === summaryRequest.id) setSummaryPending(false); }
  }

  useEffect(() => {
    if (open && tab === "import") void refreshSummary();
    return () => { summaryRequest.id += 1; };
  }, [open, tab]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try { await action(); }
    catch (cause) { setError(formError(cause)); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>, action: () => Promise<void>) {
    event.preventDefault();
    void run(action);
  }

  function close() {
    if (busy) return;
    setId("");
    setPassword("");
    setCurrent("");
    setNext("");
    setAdmin("");
    setFile(undefined);
    setError("");
    setStatus("");
    setResult(undefined);
    setTab("login");
    onClose();
  }

  function download() {
    void run(async () => {
      const url = URL.createObjectURL(await api.studentAuth.downloadTemplateCsv());
      const link = document.createElement("a");
      link.href = url;
      link.download = "suda-roster-template.csv";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  }

  return <Modal open={open} onClose={close} label="学生账号与名单导入">
    <div className="section-bar">
      <h2 className="section-title flex items-center gap-2"><UserRound className="shrink-0 text-lake" size={18} /> 学生账号与名单导入</h2>
      <button type="button" className="studio-button" onClick={close} disabled={busy} aria-label="关闭学生账号弹窗"><X size={17} /></button>
    </div>
    {open && <div className="v9-auth space-y-4 p-4 sm:p-5">
      <nav className="section-tabs" aria-label="学生账号操作">
        {([["login", "学号密码登录"], ["import", "批量导入学生名单"]] as const).map(([value, label]) =>
          <button type="button" key={value} aria-pressed={tab === value} disabled={busy}
            onClick={() => { setTab(value); setStatus(""); setError(""); }}>{label}</button>)}
      </nav>
      {tab === "login" ? <>
        <div className="studio-callout lake text-sm"><p>{personalizationNote}。</p></div>
        {student ? <>
          <dl className="v9-facts studio-panel v8-panel">
            {([["姓名", student.name], ["学号", student.student_id], ["专业", student.major_name], ["班级", student.class_name]] as const)
              .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
          {student.must_change_password && <p className="studio-callout ginkgo text-sm">首次登录，请尽快修改初始密码。</p>}
          <details className="v8-details studio-panel" open={student.must_change_password || undefined}>
            <summary>修改密码</summary>
            <form className="space-y-3 px-4 pb-4" onSubmit={(event) => submit(event, async () => {
              onStudent(await api.studentAuth.changePassword(current, next));
              setCurrent(""); setNext(""); setStatus("密码已更新。");
            })}>
              <label className="v9-field">当前密码<input className="studio-input" type="password" required maxLength={256}
                autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} /></label>
              <label className="v9-field">新密码（至少 6 个字符）<input className="studio-input" type="password" required minLength={6} maxLength={256}
                autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} /></label>
              <button type="submit" className="studio-primary" disabled={busy}>保存新密码</button>
            </form>
          </details>
          <button type="button" className="studio-button" disabled={busy} onClick={() => void run(async () => {
            try { await api.studentAuth.logout(); }
            finally { onStudent(null); setCurrent(""); setNext(""); }
          })}>退出登录</button>
        </> : <>
          <form className="space-y-3" onSubmit={(event) => submit(event, async () => {
            onStudent(await api.studentAuth.login(id, password), true);
            setId(""); setPassword("");
          })}>
            <label className="v9-field">学号<input className="studio-input" required maxLength={40} autoComplete="username" value={id}
              onChange={(event) => setId(event.target.value)} /></label>
            <label className="v9-field">密码<input className="studio-input" required maxLength={256} type="password" autoComplete="current-password"
              value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            <button type="submit" className="studio-primary" disabled={busy}>登录</button>
          </form>
          <fieldset><legend className="mb-2 text-sm font-semibold">演示账号（密码 {demoPassword}）</legend>
            <div className="flex flex-wrap gap-2">{demoStudents.map((row) => <button className="filter-chip" type="button" disabled={busy}
              key={row.student_id} onClick={() => { setId(row.student_id); setPassword(demoPassword); setError(""); }}>
              {row.name} · {row.student_id}
            </button>)}</div>
          </fieldset>
        </>}
      </> : <>
        <form className="space-y-3" onSubmit={(event) => submit(event, async () => {
          if (!file) return;
          setResult(undefined);
          try {
            setResult(await api.studentAuth.importRoster(file, admin));
            setAdmin("");
            void refreshSummary();
            if (student) onStudent(await api.studentAuth.me());
          } catch (cause) {
            if (cause instanceof ApiError && cause.status === 403) setRemoteAuthorization(true);
            throw cause;
          }
        })}>
          <p className="text-sm text-ink-secondary">名单须包含学号、姓名、专业、班级。可选填密码。支持 CSV、TSV、JSON 和 XLSX。</p>
          <label className="v9-field">名单文件<input className="studio-input" type="file" accept=".csv,.tsv,.json,.xlsx" required
            onChange={(event) => setFile(event.target.files?.[0])} /></label>
          {remoteAuthorization && <label className="v9-field">导入管理员令牌<input className="studio-input" type="password"
            autoComplete="off" value={admin} onChange={(event) => setAdmin(event.target.value)} /></label>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="studio-primary" disabled={busy || !file}>导入名单</button>
            <button type="button" className="studio-button" disabled={busy} onClick={download}><Download size={16} /> 下载标准 CSV 模板</button>
          </div>
        </form>
        {result && <section className="studio-panel v8-panel space-y-3" aria-label="导入结果" aria-live="polite">
          <h3 className="section-title">导入结果</h3>
          <dl className="v9-facts">{[["新增", result.imported], ["更新", result.updated], ["跳过", result.skipped], ["警告", result.warnings.length]]
            .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
          <p className="text-sm"><strong>默认初始密码规则</strong> · {result.default_password_hint}</p>
          {!!result.warnings.length && <details className="v8-details"><summary>查看警告</summary>
            <ul className="max-h-48 list-disc overflow-auto pl-6 text-sm">{result.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          </details>}
        </section>}
        <section className="space-y-2" aria-label="名单汇总">
          <h3 className="section-title">名单汇总</h3>
          {summaryPending && <Loading label="正在读取汇总…" />}
          {summaryError && <Failure message={summaryError} retry={() => void refreshSummary()} />}
          {summary && <><p className="text-sm">{summary.total_students} 名学生 · {summary.by_class_count} 个班级</p>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="各专业人数">
              <table className="studio-table"><thead><tr><th scope="col">专业</th><th scope="col">人数</th></tr></thead>
                <tbody>{summary.by_major.map((row) => <tr key={`${row.major_id}-${row.major_name}`}><th scope="row">{row.major_name}</th><td>{row.count}</td></tr>)}</tbody>
              </table>
            </div></>}
        </section>
      </>}
      {busy && <p className="text-sm" role="status">正在处理…</p>}
      {error && <Failure message={error} />}
      {status && <p className="text-sm text-pine" role="status">{status}</p>}
    </div>}
  </Modal>;
}
