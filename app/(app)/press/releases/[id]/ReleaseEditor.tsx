"use client";

// 보도자료 쓰기 → 받는 기자 고르기 → 시험 발송 → 보내기(기자마다 한 통, 몇 통씩 나눠 보내며 진행 표시).
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  DEFAULT_RECIPIENT_FILTER,
  pickRecipients,
  pressRelation,
  PRESS_ATTACH_MAX_TOTAL,
  PRESS_RELATION_LABEL,
  PRESS_RELEASE_STATUS_LABEL,
  type PressRecipientFilter,
  type PressRelease,
  type PressReporter,
} from "@/lib/press";
import type { PressSendRow } from "@/lib/pressRelease";
import { btnDanger, btnPrimary, btnSecondary, cardCls, inputCls, labelCls, noticeError, noticeSuccess, noticeWarning } from "@/lib/ui";
import {
  aiDraftAction,
  confirmReleaseAttachmentAction,
  copyReleaseAction,
  deleteReleaseAction,
  dropReleaseAttachmentAction,
  prepareReleaseAttachmentAction,
  retryFailedAction,
  saveReleaseAction,
  sendBatchAction,
  sendTestAction,
  startSendAction,
} from "../actions";

const RichEditor = dynamic(() => import("@/app/(app)/approvals/RichEditor"), {
  ssr: false,
  loading: () => <div className="min-h-72 rounded-lg border border-line bg-card p-4 text-sm text-ink-muted">편집기를 여는 중…</div>,
});

let sb: SupabaseClient | null = null;
const browser = () =>
  (sb ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } }));

const BASES: { key: PressRecipientFilter["base"]; label: string; hint: string }[] = [
  { key: "receive", label: "보도자료 받기 체크된 기자 전체", hint: "기자 명단에서 '보도자료 받기'가 켜진 사람" },
  { key: "wrote", label: "우리 기사 실어 준 기자만", hint: "기사 1건 이상" },
  { key: "regular", label: "⭐ 단골 기자만", hint: "기사 3건 이상" },
  { key: "none", label: "직접 고르기", hint: "아래 목록에서 체크한 사람만" },
];

type Msg = { ok: boolean; text: string } | null;

export default function ReleaseEditor({
  release,
  sends,
  reporters,
  myEmail,
}: {
  release: PressRelease | null;
  sends: PressSendRow[];
  reporters: PressReporter[];
  myEmail: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  const editable = !release || release.status === "draft";

  const [title, setTitle] = useState(release?.title ?? "");
  const [subject, setSubject] = useState(release?.subject ?? "");
  const [html, setHtml] = useState(release?.body_html ?? "");
  const [resetKey, setResetKey] = useState(0);
  const [greeting, setGreeting] = useState(release?.greeting ?? true);
  const [filter, setFilter] = useState<PressRecipientFilter>(release?.recipient_filter ?? DEFAULT_RECIPIENT_FILTER);
  const [memo, setMemo] = useState("");
  const [testTo, setTestTo] = useState(myEmail ?? "");
  const [q, setQ] = useState("");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; failed: number; left: number } | null>(null);
  const busy = pending || uploading || !!progress;

  const recipients = useMemo(() => pickRecipients(reporters, filter), [reporters, filter]);
  const recipientIds = useMemo(() => new Set(recipients.map((r) => r.id)), [recipients]);
  const allTags = useMemo(() => [...new Set(reporters.flatMap((r) => r.tags ?? []))].sort((a, b) => a.localeCompare(b, "ko")), [reporters]);
  const withEmail = reporters.filter((r) => r.email);
  const listed = useMemo(() => {
    const s = q.trim().toLowerCase();
    return withEmail
      .filter((r) => !s || r.name.toLowerCase().includes(s) || r.outlet.toLowerCase().includes(s) || (r.email ?? "").includes(s) || (r.tags ?? []).some((t) => t.includes(s)))
      .sort((a, b) => Number(recipientIds.has(b.id)) - Number(recipientIds.has(a.id)) || b.article_count - a.article_count || a.name.localeCompare(b.name, "ko"));
  }, [withEmail, q, recipientIds]);

  const toggle = (id: string, on: boolean) =>
    setFilter((f) => {
      const add = new Set(f.add);
      const remove = new Set(f.remove);
      if (on) {
        remove.delete(id);
        add.add(id);
      } else {
        add.delete(id);
        remove.add(id);
      }
      return { ...f, add: [...add], remove: [...remove] };
    });

  const input = () => ({ id: release?.id ?? null, title, subject, html, greeting, filter });

  const save = (after?: (id: string) => void) =>
    start(async () => {
      setMsg(null);
      const r = await saveReleaseAction(input());
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      if (after) return after(r.id);
      setMsg({ ok: true, text: "임시저장했습니다." });
      if (!release) router.replace(`/press/releases/${r.id}`);
      else router.refresh();
    });

  const draft = () =>
    start(async () => {
      setMsg(null);
      const r = await aiDraftAction(memo);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      if (r.title) {
        setTitle(r.title);
        setSubject(`[보도자료] ${r.title}`);
      }
      setHtml(r.html);
      setResetKey((k) => k + 1);
      setMsg({ ok: true, text: "AI 초안을 넣었습니다. [ ] 로 비운 곳을 채우고, 사실과 다른 곳이 없는지 꼭 확인하세요." });
    });

  async function upload(files: FileList | null) {
    if (!files?.length || !release) return;
    setUploading(true);
    setMsg(null);
    try {
      let total = release.attachments.reduce((s, a) => s + a.size, 0);
      for (const f of Array.from(files)) {
        total += f.size;
        if (total > PRESS_ATTACH_MAX_TOTAL) throw new Error("첨부 합계가 18MB를 넘습니다(메일 한 통 한도).");
        const slot = await prepareReleaseAttachmentAction(release.id, f.name);
        if (!slot.ok) throw new Error(slot.message);
        const { error } = await browser().storage.from("press").uploadToSignedUrl(slot.path, slot.token, f, { contentType: f.type || "application/octet-stream" });
        if (error) throw new Error(`${f.name}: 올리지 못했습니다(${error.message}).`);
        const c = await confirmReleaseAttachmentAction(release.id, { path: slot.path, name: f.name, size: f.size, mime: f.type || null });
        if (!c.ok) throw new Error(c.message);
      }
      setMsg({ ok: true, text: "첨부했습니다." });
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "첨부하지 못했습니다." });
    } finally {
      setUploading(false);
    }
  }

  const test = () =>
    save(async (id) => {
      const r = await sendTestAction(id, testTo);
      setMsg(r.ok ? { ok: true, text: `${testTo} 로 시험 메일을 보냈습니다. 받은편지함에서 모양을 확인하세요.` } : { ok: false, text: r.message });
      if (!release) router.replace(`/press/releases/${id}`);
      else router.refresh();
    });

  async function runSending(id: string) {
    let sent = 0;
    let failed = 0;
    for (let guard = 0; guard < 200; guard++) {
      const r = await sendBatchAction(id);
      if (!r.ok) {
        setMsg({ ok: false, text: `${r.message} — [이어서 보내기]로 남은 것을 보낼 수 있습니다.` });
        break;
      }
      sent += r.sent;
      failed += r.failed;
      setProgress({ sent, failed, left: r.left });
      if (r.left === 0) {
        setMsg({ ok: failed === 0, text: failed === 0 ? `${sent}명에게 보냈습니다.` : `${sent}명에게 보냈고 ${failed}명은 실패했습니다. 아래에서 다시 보낼 수 있습니다.` });
        break;
      }
    }
    setProgress(null);
    router.refresh();
  }

  const send = () => {
    if (recipients.length === 0) return setMsg({ ok: false, text: "받는 사람이 없습니다." });
    if (!window.confirm(`${recipients.length}명에게 보도자료를 보낼까요?\n보낸 뒤에는 되돌릴 수 없습니다. (시험 발송으로 모양을 먼저 확인하셨나요?)`)) return;
    save(async (id) => {
      const s = await startSendAction(id);
      if (!s.ok) {
        setMsg({ ok: false, text: s.message });
        if (!release) router.replace(`/press/releases/${id}`);
        return;
      }
      setProgress({ sent: 0, failed: 0, left: s.queued });
      if (!release) router.replace(`/press/releases/${id}`);
      await runSending(id);
    });
  };

  const resume = () =>
    start(async () => {
      if (!release) return;
      const s = await startSendAction(release.id);
      if (!s.ok) return setMsg({ ok: false, text: s.message });
      setProgress({ sent: 0, failed: 0, left: s.queued });
      await runSending(release.id);
    });

  const retry = () =>
    start(async () => {
      if (!release) return;
      const r = await retryFailedAction(release.id);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setProgress({ sent: 0, failed: 0, left: r.count });
      await runSending(release.id);
    });

  const copy = () =>
    start(async () => {
      if (!release) return;
      const r = await copyReleaseAction(release.id);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      router.push(`/press/releases/${r.id}`);
    });

  const remove = () => {
    if (!release || !window.confirm("이 보도자료(작성 중)를 지울까요?")) return;
    start(async () => {
      const r = await deleteReleaseAction(release.id);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      router.push("/press/releases");
    });
  };

  // ---------------- 보낸 뒤: 결과 보기 ----------------
  if (!editable && release) {
    const real = sends.filter((s) => !s.is_test);
    const queued = real.filter((s) => s.status === "queued").length;
    const failed = real.filter((s) => s.status === "failed");
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-bold text-ink">{release.title}</h1>
          <span className="rounded bg-surface px-2 py-0.5 text-xs text-ink-muted">{PRESS_RELEASE_STATUS_LABEL[release.status]}</span>
          <button type="button" className={`${btnSecondary} ml-auto`} disabled={busy} onClick={copy}>
            복사해서 새로 쓰기
          </button>
        </div>
        {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
        {progress && <SendingBar p={progress} />}
        {queued > 0 && !progress && (
          <p className={noticeWarning}>
            아직 안 보낸 {queued}명이 있습니다.{" "}
            <button type="button" className="underline" disabled={busy} onClick={resume}>
              이어서 보내기
            </button>
          </p>
        )}
        {failed.length > 0 && !progress && (
          <p className={noticeWarning}>
            {failed.length}명에게 보내지 못했습니다.{" "}
            <button type="button" className="underline" disabled={busy} onClick={retry}>
              실패한 사람에게 다시 보내기
            </button>
          </p>
        )}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
          <section className={cardCls}>
            <p className="text-sm text-ink-muted">메일 제목: {release.subject}</p>
            <div className="approval-body mt-3 text-sm" dangerouslySetInnerHTML={{ __html: release.body_html ?? "" }} />
            {release.attachments.length > 0 && <p className="mt-3 text-sm text-ink-muted">📎 {release.attachments.map((a) => a.name).join(", ")}</p>}
          </section>
          <section className={`${cardCls} space-y-2`}>
            <h2 className="text-sm font-bold text-ink">
              받은 기자 {real.filter((s) => s.status === "sent").length} / {real.length}명
            </h2>
            <ul className="max-h-[32rem] divide-y divide-rule overflow-y-auto text-sm">
              {real.map((s) => (
                <li key={s.id} className="flex items-center gap-2 py-1.5">
                  <span className="min-w-0 flex-1 truncate">
                    {s.to_name} <span className="text-xs text-ink-muted">· {s.outlet}</span>
                  </span>
                  <span className={`text-xs ${s.status === "sent" ? "text-ink-muted" : s.status === "failed" ? "font-semibold text-stamp" : "text-amber-700"}`} title={s.error_message ?? ""}>
                    {s.status === "sent" ? "보냄" : s.status === "failed" ? "실패" : s.status === "queued" ? "대기" : s.status}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    );
  }

  // ---------------- 작성 ----------------
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-xl font-bold text-ink">{release ? "보도자료 고치기" : "새 보도자료"}</h1>
        {release && (
          <button type="button" className={`${btnDanger} ml-auto`} disabled={busy} onClick={remove}>
            지우기
          </button>
        )}
      </div>
      {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
      {progress && <SendingBar p={progress} />}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <div className="space-y-3">
          <section className={`${cardCls} space-y-2 border-amber-300 bg-amber-50`}>
            <h2 className="text-sm font-bold text-ink">✨ 메모로 초안 쓰기</h2>
            <textarea
              className={inputCls}
              rows={4}
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder="누가·언제·어디서·무엇을·왜, 참가 인원, 관장 한마디 등. 예) 12/13 동래구청소년센터 체육관, 제1회 AR피구 파이터 매치, 초등 16팀 120명 참가, 박종유 감독 심판…"
            />
            <div className="flex items-center gap-2">
              <button type="button" className={btnSecondary} disabled={busy || memo.trim().length < 20} onClick={draft}>
                {pending ? "쓰는 중…" : "AI 초안 쓰기"}
              </button>
              <span className="text-xs text-ink-muted">지금 본문을 바꿉니다. 메모에 없는 내용은 [ ]로 비워 둡니다.</span>
            </div>
          </section>

          <section className={`${cardCls} space-y-3`}>
            <label className={labelCls}>
              제목
              <input className={inputCls} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="부산 동래구청소년센터, ○○ 개최" />
            </label>
            <label className={labelCls}>
              메일 제목(비우면 제목 그대로)
              <input className={inputCls} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} placeholder="[보도자료] …" />
            </label>
            <div>
              <span className={labelCls}>본문</span>
              <div className="mt-1">
                <RichEditor initialHtml={html} resetKey={resetKey} onChange={setHtml} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={greeting} onChange={(e) => setGreeting(e.target.checked)} />
              맨 위에 &quot;○○○ 기자님, 안녕하세요. 동래구청소년센터입니다.&quot; 인사 넣기(기자마다 이름이 바뀜)
            </label>
            <div className="space-y-1">
              <span className={labelCls}>첨부(사진·한글·PDF, 합계 18MB)</span>
              {release ? (
                <>
                  <ul className="space-y-1 text-sm">
                    {release.attachments.map((a) => (
                      <li key={a.path} className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate">📎 {a.name}</span>
                        <span className="text-xs text-ink-muted">{Math.ceil(a.size / 1024).toLocaleString()}KB</span>
                        <button
                          type="button"
                          className="text-xs text-stamp hover:underline"
                          disabled={busy}
                          onClick={() =>
                            start(async () => {
                              const r = await dropReleaseAttachmentAction(release.id, a.path);
                              if (!r.ok) setMsg({ ok: false, text: r.message });
                              router.refresh();
                            })
                          }
                        >
                          빼기
                        </button>
                      </li>
                    ))}
                  </ul>
                  <input type="file" multiple disabled={busy} className="text-sm" aria-label="첨부 파일 고르기" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
                </>
              ) : (
                <p className="text-xs text-ink-muted">임시저장한 뒤 파일을 붙일 수 있습니다.</p>
              )}
            </div>
          </section>
        </div>

        <aside className="space-y-3 xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
          <section className={`${cardCls} space-y-2 !p-4`}>
            <h2 className="text-sm font-bold text-ink">받는 기자 {recipients.length}명</h2>
            <div className="space-y-1">
              {BASES.map((b) => (
                <label key={b.key} className="flex items-start gap-2 text-sm">
                  <input type="radio" className="mt-1" checked={filter.base === b.key} onChange={() => setFilter({ ...filter, base: b.key })} />
                  <span>
                    {b.label} <span className="text-xs text-ink-muted">— {b.hint}</span>
                  </span>
                </label>
              ))}
            </div>
            {allTags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                <span className="text-xs text-ink-muted">태그(하나라도 맞으면):</span>
                {allTags.map((t) => {
                  const on = filter.tags.includes(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFilter({ ...filter, tags: on ? filter.tags.filter((x) => x !== t) : [...filter.tags, t] })}
                      className={`rounded-full border px-2 py-0.5 text-xs ${on ? "border-navy bg-navy text-white" : "border-line"}`}
                    >
                      #{t}
                    </button>
                  );
                })}
              </div>
            )}
            <input className={`${inputCls} mt-0`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름·언론사·태그 찾기" aria-label="기자 찾기" />
            <ul className="max-h-80 divide-y divide-rule overflow-y-auto rounded-lg border border-line text-sm">
              {listed.map((r) => {
                const on = recipientIds.has(r.id);
                const rel = pressRelation(r);
                return (
                  <li key={r.id}>
                    <label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 hover:bg-surface">
                      <input type="checkbox" checked={on} onChange={(e) => toggle(r.id, e.target.checked)} />
                      <span className="min-w-0 flex-1 truncate">
                        {r.name} <span className="text-xs text-ink-muted">· {r.outlet}</span>
                      </span>
                      {rel !== "send_only" && (
                        <span className={`shrink-0 text-[11px] ${rel === "regular" ? "font-semibold text-amber-700" : "text-ink-muted"}`}>
                          {rel === "regular" ? "⭐" : ""}
                          {PRESS_RELATION_LABEL[rel]} {r.article_count}
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-ink-muted">이메일 없는 기자는 목록에 나오지 않습니다. 같은 이메일은 한 번만 보냅니다.</p>
          </section>

          <section className={`${cardCls} space-y-2 !p-4`}>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnSecondary} disabled={busy} onClick={() => save()}>
                임시저장
              </button>
              <button type="button" className={btnPrimary} disabled={busy || recipients.length === 0} onClick={send}>
                {recipients.length}명에게 보내기
              </button>
            </div>
            <div className="flex gap-2">
              <input type="email" className={`${inputCls} mt-0`} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="시험으로 받을 내 메일" aria-label="시험 발송 받을 메일" />
              <button type="button" className={btnSecondary} disabled={busy || !testTo} onClick={test}>
                시험 발송
              </button>
            </div>
            <p className="text-xs text-ink-muted">보내는 주소: mail@onnainna.kr · 기자마다 한 통씩(받는 사람에 다른 기자가 보이지 않음).</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function SendingBar({ p }: { p: { sent: number; failed: number; left: number } }) {
  const total = p.sent + p.failed + p.left;
  const pct = total ? Math.round(((p.sent + p.failed) / total) * 100) : 0;
  return (
    <div className="rounded-lg border border-line bg-card p-3" role="status" aria-live="polite">
      <p className="text-sm text-ink">
        보내는 중… {p.sent + p.failed} / {total}명{p.failed ? ` (실패 ${p.failed})` : ""} — 이 화면을 닫지 마세요.
      </p>
      <div className="mt-2 h-2 overflow-hidden rounded bg-surface">
        <div className="h-full bg-navy transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
