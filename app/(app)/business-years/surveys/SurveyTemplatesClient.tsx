"use client";

// 만족도 양식 편집 — 왼쪽 양식 목록, 오른쪽 문항 편집(추가·삭제·끌어서 순서·유형 5점/글/선택지).
//   저장하면 문항이 바뀐 경우 버전+1. 복사하면 새 양식(버전 1). 고른 양식은 주소 ?t= 에 둡니다.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { badgeNavy, badgeNeutral, btnSecondary, cardCls, inputCls, labelCls } from "@/lib/ui";
import { QUESTION_TYPES, type QuestionType, type SurveyQuestion, type SurveyTemplate } from "@/lib/businessRoundOptions";
import { copySurveyTemplate, makeDefaultTemplate, saveSurveyTemplate } from "../roundMediaActions";
import { MsgLine, clearUnsaved, confirmLeave, setQuery, useDirtyFlag, useLeaveGuard, useQueryParams, type Msg } from "../shared";

type QDraft = SurveyQuestion & { optionsText: string; uid: string };
type Draft = { name: string; note: string; is_active: boolean; questions: QDraft[] };

let uidSeq = 0;
const newUid = () => `u${++uidSeq}`;

function draftOf(t: SurveyTemplate | null): Draft {
  return {
    name: t?.name ?? "",
    note: t?.note ?? "",
    is_active: t?.is_active ?? true,
    questions: (t?.questions ?? []).map((q) => ({ ...q, optionsText: (q.options ?? []).join("\n"), uid: q.key })),
  };
}

const plain = (d: Draft) =>
  JSON.stringify({
    ...d,
    questions: d.questions.map((q) => ({ key: q.key, text: q.text, type: q.type, required: q.required, optionsText: q.optionsText })),
  });

export default function SurveyTemplatesClient({ templates }: { templates: SurveyTemplate[] }) {
  useLeaveGuard();
  const sp = useQueryParams();
  const selected = sp.get("t") ?? templates[0]?.id ?? "";
  const tpl = selected === "new" ? null : templates.find((t) => t.id === selected) ?? null;

  const pick = (id: string) => {
    if (id === selected || !confirmLeave()) return;
    setQuery({ t: id }, "replace");
  };

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[16rem_1fr]">
      <aside className="space-y-2">
        <ul className="space-y-1">
          {templates.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => pick(t.id)}
                className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${t.id === selected ? "border-navy bg-navy-soft" : "border-line bg-card hover:bg-surface"}`}
              >
                <span className="font-medium text-ink">{t.name}</span>
                <span className="mt-0.5 flex flex-wrap gap-1 text-[11px] text-ink-muted">
                  v{t.version} · 문항 {t.questions.length}
                  {t.is_default && <span className={badgeNavy}>기본</span>}
                  {!t.is_active && <span className={badgeNeutral}>사용 안 함</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className={`${btnSecondary} w-full`} onClick={() => pick("new")}>
          + 빈 양식 만들기
        </button>
      </aside>
      {selected === "new" || tpl ? (
        <TemplateEditor key={tpl ? `${tpl.id}-${tpl.version}-${tpl.updated_at}` : "new"} tpl={tpl} />
      ) : (
        <p className={`${cardCls} text-sm text-ink-muted`}>양식을 고르세요.</p>
      )}
    </div>
  );
}

const DIRTY_KEY = "survey-template";

function TemplateEditor({ tpl }: { tpl: SurveyTemplate | null }) {
  const router = useRouter();
  const initial = useMemo(() => draftOf(tpl), [tpl]);
  const [d, setD] = useState<Draft>(initial);
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [busy, startBusy] = useTransition();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const dirty = plain(d) !== plain(initial);
  useDirtyFlag(DIRTY_KEY, dirty);

  const setQ = (i: number, patch: Partial<QDraft>) =>
    setD((x) => ({ ...x, questions: x.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));
  const move = (from: number, to: number) =>
    setD((x) => {
      if (to < 0 || to >= x.questions.length || from === to) return x;
      const qs = [...x.questions];
      const [it] = qs.splice(from, 1);
      qs.splice(to, 0, it);
      return { ...x, questions: qs };
    });
  const addQ = (type: QuestionType) =>
    setD((x) => ({
      ...x,
      questions: [...x.questions, { key: `new-${newUid()}`, uid: newUid(), text: "", type, required: type !== "text", optionsText: type === "choice" ? "예\n아니오" : "" }],
    }));

  const payload = () =>
    d.questions.map((q) => ({
      key: q.key,
      text: q.text,
      type: q.type,
      required: q.required,
      options: q.type === "choice" ? q.optionsText.split("\n").map((s) => s.trim()).filter(Boolean) : undefined,
    }));

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = await saveSurveyTemplate(tpl?.id ?? null, { name: d.name, note: d.note || null, is_active: d.is_active, questions: payload() });
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(DIRTY_KEY);
      setMsg({ ok: true, text: tpl && res.version !== tpl.version ? `저장했습니다 — 버전 ${res.version}. 이미 받은 응답은 이전 버전 그대로 남습니다.` : "저장했습니다." });
      if (!tpl) setQuery({ t: res.id }, "replace");
      router.refresh();
    });
  };

  const copy = () => {
    if (!tpl) return;
    if (dirty && !window.confirm("저장하지 않은 변경은 복사본에 들어가지 않습니다. 저장된 내용으로 복사할까요?")) return;
    const name = window.prompt("새 양식 이름(예: 진로체험 만족도)", `${tpl.name} (복사)`);
    if (name === null) return;
    startBusy(async () => {
      const res = await copySurveyTemplate(tpl.id, name);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(DIRTY_KEY);
      setQuery({ t: res.id }, "replace");
      router.refresh();
    });
  };

  const makeDefault = () => {
    if (!tpl) return;
    if (!window.confirm(`'${tpl.name}' 을(를) 기본 양식으로 정합니다. 새 회차와 양식을 따로 고르지 않은 회차가 이 양식을 씁니다. 계속할까요?`)) return;
    startBusy(async () => {
      const res = await makeDefaultTemplate(tpl.id);
      setMsg(res.ok ? { ok: true, text: "기본 양식으로 정했습니다." } : { ok: false, text: res.message });
      if (res.ok) router.refresh();
    });
  };

  return (
    <section className={`${cardCls} space-y-4`} aria-label="양식 편집">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          {tpl ? `버전 ${tpl.version}${tpl.is_default ? " · 기본 양식" : ""}` : "새 양식"}
        </p>
        {tpl && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnSecondary} onClick={copy} disabled={busy}>
              복사해서 새 양식
            </button>
            {!tpl.is_default && (
              <button type="button" className={btnSecondary} onClick={makeDefault} disabled={busy || !tpl.is_active}>
                기본으로 정하기
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className={labelCls}>
          양식 이름
          <input className={inputCls} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="예: 진로체험 만족도" />
        </label>
        <label className={labelCls}>
          메모
          <input className={inputCls} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder="어느 사업에 쓰는지 등" />
        </label>
        {tpl && !tpl.is_default && (
          <label className="flex items-center gap-2 text-sm text-ink-body">
            <input type="checkbox" checked={d.is_active} onChange={(e) => setD({ ...d, is_active: e.target.checked })} />
            사용 중(끄면 회차에서 새로 고를 수 없음)
          </label>
        )}
      </div>

      <ol className="space-y-2">
        {d.questions.map((q, i) => (
          <li
            key={q.uid}
            draggable
            onDragStart={() => setDragFrom(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (dragFrom !== null) move(dragFrom, i);
              setDragFrom(null);
            }}
            onDragEnd={() => setDragFrom(null)}
            className={`rounded-lg border p-3 ${dragFrom === i ? "border-navy opacity-60" : "border-rule"}`}
          >
            <div className="flex items-start gap-2">
              <span className="mt-2 cursor-grab select-none text-ink-hint" title="끌어서 순서 바꾸기" aria-hidden>
                ⠿
              </span>
              <span className="mt-2 w-5 text-right text-xs tabular-nums text-ink-muted">{i + 1}</span>
              <div className="min-w-0 flex-1 space-y-2">
                <input className={inputCls} value={q.text} onChange={(e) => setQ(i, { text: e.target.value })} placeholder="문항 글" aria-label={`${i + 1}번 문항 글`} />
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <select className={`${inputCls} h-9 w-auto`} value={q.type} onChange={(e) => setQ(i, { type: e.target.value as QuestionType, required: e.target.value !== "text" })} aria-label="유형">
                    {QUESTION_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-ink-body">
                    <input type="checkbox" checked={q.required} onChange={(e) => setQ(i, { required: e.target.checked })} />
                    꼭 답하기
                  </label>
                </div>
                {q.type === "choice" && (
                  <label className={labelCls}>
                    선택지(한 줄에 하나, 2~10개)
                    <textarea className={inputCls} rows={3} value={q.optionsText} onChange={(e) => setQ(i, { optionsText: e.target.value })} />
                  </label>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <button type="button" className="rounded border border-line px-2 py-0.5 text-xs text-ink-muted disabled:opacity-40" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="위로">
                  ↑
                </button>
                <button type="button" className="rounded border border-line px-2 py-0.5 text-xs text-ink-muted disabled:opacity-40" disabled={i === d.questions.length - 1} onClick={() => move(i, i + 1)} aria-label="아래로">
                  ↓
                </button>
                <button type="button" className="rounded border border-line px-2 py-0.5 text-xs text-stamp" onClick={() => setD((x) => ({ ...x, questions: x.questions.filter((_, j) => j !== i) }))} aria-label="문항 삭제">
                  ✕
                </button>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnSecondary} onClick={() => addQ("scale5")}>
          + 5점 문항
        </button>
        <button type="button" className={btnSecondary} onClick={() => addQ("choice")}>
          + 선택지 문항
        </button>
        <button type="button" className={btnSecondary} onClick={() => addQ("text")}>
          + 글 문항
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-3">
        <MsgLine msg={msg} />
        <Button loading={saving} onClick={save} disabled={(!dirty && !!tpl) || !d.name.trim()}>
          {tpl ? "저장" : "양식 만들기"}
        </Button>
      </div>
      {tpl && <p className="text-[11px] text-ink-hint">문항을 바꿔 저장하면 버전이 올라갑니다. 이미 받은 응답은 이전 버전 문항으로 결과에 남습니다.</p>}
    </section>
  );
}
