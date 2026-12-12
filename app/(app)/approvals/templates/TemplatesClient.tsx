"use client";

// 문서 양식 편집 — 왼쪽 목록(공용·내 양식), 오른쪽 편집(이름·분류·제목 틀·보존기간·본문).
//   자리표시: {{연도}} {{월}} {{사업명}} {{관련근거}} {{품목}} — 작성 화면에서 자동으로 채움(못 채우면 노란 강조).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import Button from "@/app/components/Button";
import { RETENTIONS } from "@/lib/approval";
import type { DocTemplate } from "@/lib/approvalDocTemplates";
import { cardCls, inputCls, labelCls, noticeError, noticeSuccess } from "@/lib/ui";
import { removeDocTemplate, saveDocTemplateAction } from "../actions";

const RichEditor = dynamic(() => import("../RichEditor"), {
  ssr: false,
  loading: () => <div className="min-h-72 rounded-lg border border-line bg-card p-4 text-sm text-ink-muted">편집기를 여는 중…</div>,
});

type Draft = { id: string | null; name: string; category: string; title_pattern: string; body_html: string; retention: string; shared: boolean; sort_order: number; is_active: boolean };
const blank = (shared: boolean): Draft => ({ id: null, name: "", category: shared ? "일반" : "내가 만든 양식", title_pattern: "", body_html: "<p>1. 관련근거 : {{관련근거}}</p><p>2. </p><p>붙임. 　1부.　끝.</p>", retention: "5y", shared, sort_order: 100, is_active: true });
const fromT = (t: DocTemplate): Draft => ({ id: t.id, name: t.name, category: t.category, title_pattern: t.title_pattern, body_html: t.body_html, retention: t.retention ?? "", shared: t.owner_driver_id === null, sort_order: t.sort_order, is_active: t.is_active });

export default function TemplatesClient({ isDirector, shared, mine }: { isDirector: boolean; shared: DocTemplate[]; mine: DocTemplate[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [d, setD] = useState<Draft | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const open = (x: Draft) => {
    setD(x);
    setResetKey((k) => k + 1);
    setMsg(null);
  };
  const canEdit = (x: Draft) => (x.shared ? isDirector : true);

  const save = () =>
    d &&
    start(async () => {
      const r = await saveDocTemplateAction({ ...d, retention: d.retention || null });
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setMsg({ ok: true, text: "저장했습니다." });
      setD({ ...d, id: r.id });
      router.refresh();
    });
  const remove = () =>
    d?.id &&
    window.confirm(`「${d.name}」 양식을 지울까요?`) &&
    start(async () => {
      const r = await removeDocTemplate(d.id!);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setD(null);
      router.refresh();
    });

  const renderList = (title: string, items: DocTemplate[], addShared: boolean | null) => (
    <section className={`${cardCls} space-y-2 !p-4`}>
      <div className="flex items-center justify-between">
        <h2 className="border-l-4 border-l-navy pl-2 text-sm font-bold text-ink">{title}</h2>
        {addShared !== null && (
          <Button variant="secondary" type="button" onClick={() => open(blank(addShared))}>
            + 새 양식
          </Button>
        )}
      </div>
      {items.length === 0 && <p className="text-sm text-ink-muted">없습니다.</p>}
      <ul className="divide-y divide-rule">
        {items.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => open(fromT(t))} className={`w-full px-2 py-2 text-left hover:bg-surface ${d?.id === t.id ? "bg-navy-soft" : ""}`}>
              <span className="font-semibold text-ink">{t.name}</span>
              {!t.is_active && <span className="ml-1 text-xs text-ink-muted">(쓰지 않음)</span>}
              <span className="block text-xs text-ink-muted">
                {t.category} · {t.use_count}번 씀
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="space-y-4">
        {renderList("공용 양식", shared, isDirector ? true : null)}
        {renderList("내 양식", mine, false)}
        <p className="text-xs text-ink-muted">작성 화면에서 ‘내 양식으로 저장’을 눌러도 여기에 생깁니다. 공용 양식은 관장만 고칠 수 있습니다.</p>
      </div>
      <div>
        {!d ? (
          <p className={`${cardCls} text-sm text-ink-muted`}>왼쪽에서 양식을 고르거나 새로 만드세요.</p>
        ) : (
          <section className={`${cardCls} space-y-3`}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={labelCls}>
                양식 이름
                <input className={inputCls} value={d.name} disabled={!canEdit(d)} maxLength={60} onChange={(e) => setD({ ...d, name: e.target.value })} />
              </label>
              <label className={labelCls}>
                분류
                <input className={inputCls} value={d.category} disabled={!canEdit(d)} maxLength={20} onChange={(e) => setD({ ...d, category: e.target.value })} placeholder="지출·사업·일반…" />
              </label>
              <label className={`${labelCls} sm:col-span-2`}>
                제목 틀
                <input className={inputCls} value={d.title_pattern} disabled={!canEdit(d)} maxLength={200} onChange={(e) => setD({ ...d, title_pattern: e.target.value })} placeholder="예: {{사업명}} {{월}}월 강사비 지급의 건" />
              </label>
              <label className={labelCls}>
                보존기간
                <select className={inputCls} value={d.retention} disabled={!canEdit(d)} onChange={(e) => setD({ ...d, retention: e.target.value })}>
                  <option value="">정하지 않음</option>
                  {RETENTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              {d.shared && isDirector && (
                <div className="flex items-end gap-3">
                  <label className={labelCls}>
                    순서
                    <input type="number" className={`${inputCls} w-24`} value={d.sort_order} onChange={(e) => setD({ ...d, sort_order: Number(e.target.value) || 0 })} />
                  </label>
                  <label className="mb-2 flex items-center gap-1 text-sm">
                    <input type="checkbox" checked={d.is_active} onChange={(e) => setD({ ...d, is_active: e.target.checked })} /> 쓰기
                  </label>
                </div>
              )}
            </div>
            <p className="rounded-md bg-surface px-3 py-2 text-xs text-ink-muted">
              자리표시: <code>{"{{연도}}"}</code> <code>{"{{월}}"}</code> <code>{"{{사업명}}"}</code> <code>{"{{관련근거}}"}</code> <code>{"{{품목}}"}</code> — 작성할 때 오늘 날짜·고른 사업·관련근거로 자동으로 채워지고, 못 채운 곳은 노랗게 표시됩니다.
            </p>
            <div>
              <span className={labelCls}>본문</span>
              <div className="mt-1">
                {canEdit(d) ? (
                  <RichEditor initialHtml={d.body_html} resetKey={resetKey} onChange={(h) => setD((x) => (x ? { ...x, body_html: h } : x))} />
                ) : (
                  <div className="approval-body rounded-lg border border-line bg-white p-4" dangerouslySetInnerHTML={{ __html: d.body_html }} />
                )}
              </div>
            </div>
            {msg && <p className={msg.ok ? noticeSuccess : noticeError}>{msg.text}</p>}
            {canEdit(d) ? (
              <div className="flex gap-2">
                <Button disabled={pending} onClick={save}>
                  저장
                </Button>
                {d.id && (
                  <Button variant="danger" disabled={pending} onClick={remove}>
                    지우기
                  </Button>
                )}
              </div>
            ) : (
              <p className="text-xs text-ink-muted">공용 양식은 관장만 고칠 수 있습니다. 작성 화면에서 이 양식으로 시작한 뒤 ‘내 양식으로 저장’하면 내 것으로 고쳐 쓸 수 있습니다.</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
