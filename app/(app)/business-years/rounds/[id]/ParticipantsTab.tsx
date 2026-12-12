"use client";

// 회차 상세 > [참여자] — 명단 엑셀 올리기 · 한 명씩 추가·수정·삭제 · 엑셀 묶음 통째로 지우기.
//   명단에는 연락처·주소·주민번호를 넣지 않습니다(칸이 없음).
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/Button";
import { btnSecondary, cardCls, inputCls, labelCls, noticeWarning, tableHeadCls, tableRowCls } from "@/lib/ui";
import { GENDER_LABEL, SCHOOL_LEVELS, type Round, type RoundParticipant, type SchoolLevel } from "@/lib/businessRoundOptions";
import { dupKey, gradeClassText, isYouthLevel } from "@/lib/rosterImport";
import { addParticipant, removeImportBatch, removeParticipant, saveParticipant } from "../../roundActions";
import { MsgLine, clearUnsaved, useDirtyFlag, type Msg } from "../../shared";
import RosterUpload from "./RosterUpload";

type PForm = {
  name: string;
  gender: string;
  school: string;
  school_level: string;
  grade: string;
  class_no: string;
  student_no: string;
  birth_year: string;
  is_youth: boolean;
  note: string;
};

function pFormOf(p: RoundParticipant | null, defaultSchool: string): PForm {
  return {
    name: p?.name ?? "",
    gender: p?.gender ?? "",
    school: p?.school ?? defaultSchool,
    school_level: p?.school_level ?? "",
    grade: p?.grade ?? "",
    class_no: p?.class_no ?? "",
    student_no: p?.student_no ?? "",
    birth_year: p?.birth_year ? String(p.birth_year) : "",
    is_youth: p?.is_youth ?? true,
    note: p?.note ?? "",
  };
}

const draftOf = (f: PForm) => ({
  name: f.name,
  gender: f.gender || null,
  school: f.school || null,
  school_level: f.school_level || null,
  grade: f.grade || null,
  class_no: f.class_no || null,
  student_no: f.student_no || null,
  birth_year: f.birth_year ? Number(f.birth_year) : null,
  is_youth: f.is_youth,
});

export default function ParticipantsTab({ round, participants }: { round: Round; participants: RoundParticipant[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null); // "new" | 참여자 id
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, startBusy] = useTransition();
  const defaultSchool = round.partner_name ?? "";

  const dupKeys = useMemo(() => {
    const c = new Map<string, number>();
    for (const p of participants) c.set(dupKey(p), (c.get(dupKey(p)) ?? 0) + 1);
    return c;
  }, [participants]);
  const batches = useMemo(() => {
    const m = new Map<string, { id: string; count: number; at: string }>();
    for (const p of participants)
      if (p.import_batch_id) {
        const b = m.get(p.import_batch_id) ?? { id: p.import_batch_id, count: 0, at: p.created_at };
        b.count += 1;
        m.set(p.import_batch_id, b);
      }
    return [...m.values()].sort((a, b) => a.at.localeCompare(b.at));
  }, [participants]);
  const shown = useMemo(() => {
    const key = q.replace(/\s+/g, "");
    return key ? participants.filter((p) => p.name.replace(/\s+/g, "").includes(key)) : participants;
  }, [participants, q]);
  const youth = participants.filter((p) => p.is_youth).length;
  const male = participants.filter((p) => p.gender === "M").length;
  const female = participants.filter((p) => p.gender === "F").length;

  const dropBatch = (b: { id: string; count: number; at: string }) => {
    if (!window.confirm(`${fmtAt(b.at)}에 엑셀로 올린 ${b.count}명을 모두 지웁니다(출석 기록도 함께). 지울까요?`)) return;
    setMsg(null);
    startBusy(async () => {
      const res = await removeImportBatch(round.id, b.id);
      setMsg(res.ok ? { ok: true, text: `${res.count}명을 지웠습니다.` } : { ok: false, text: res.message });
      if (res.ok) router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      {round.count_mode === "headcount" && (
        <p className={noticeWarning}>이 회차는 인원수형입니다. 인원은 [일정] 탭의 숫자로 셉니다. 명단은 필요할 때만 올리세요.</p>
      )}

      <RosterUpload
        roundId={round.id}
        existing={participants}
        defaultSchool={defaultSchool}
        onDone={(text) => {
          setMsg({ ok: true, text });
          router.refresh();
        }}
      />

      <MsgLine msg={msg} />

      <section className="rounded-xl border border-line bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-4 py-2">
          <h3 className="text-sm font-semibold text-ink">
            명단 {participants.length}명
            <span className="ml-2 text-xs font-normal text-ink-muted">
              청소년 {youth} · 남 {male} · 여 {female}
            </span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <input className={`${inputCls} h-9 w-36`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 찾기" aria-label="이름 찾기" />
            {participants.length > 0 && (
              <select
                className={`${inputCls} h-9 w-auto`}
                value=""
                aria-label="이 명단으로 증서 발급 신청"
                onChange={(e) => e.target.value && router.push(`/seal-register/new?type=${e.target.value}&round=${round.id}`)}
              >
                <option value="">📜 명단으로 증서 신청…</option>
                <option value="completion">수료증</option>
                <option value="participation">참여확인서</option>
                <option value="absence_confirm">공결확인서</option>
                <option value="volunteer">봉사활동확인서</option>
                <option value="prize">상장</option>
              </select>
            )}
            <Button onClick={() => setEditing("new")} disabled={editing !== null}>
              + 한 명 추가
            </Button>
          </div>
        </div>

        {editing === "new" && (
          <div className="border-b border-rule p-4">
            <ParticipantEditor round={round} person={null} defaultSchool={defaultSchool} onClose={() => setEditing(null)} />
          </div>
        )}

        {participants.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-ink-muted">아직 명단이 없습니다. 위에서 엑셀을 올리거나 한 명씩 추가하세요.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className={tableHeadCls}>
                  <th className="px-3 py-2 text-left">이름</th>
                  <th className="px-2 py-2 text-left">성별</th>
                  <th className="px-2 py-2 text-left">학교</th>
                  <th className="px-2 py-2 text-left">학년·반·번호</th>
                  <th className="px-2 py-2 text-left">생년</th>
                  <th className="px-2 py-2 text-left">구분</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((p) =>
                  editing === p.id ? (
                    <tr key={p.id} className={tableRowCls}>
                      <td colSpan={7} className="p-3">
                        <ParticipantEditor round={round} person={p} defaultSchool={defaultSchool} onClose={() => setEditing(null)} />
                      </td>
                    </tr>
                  ) : (
                    <tr key={p.id} className={tableRowCls}>
                      <td className="px-3 py-2 font-medium text-ink">
                        {p.name}
                        {(dupKeys.get(dupKey(p)) ?? 0) > 1 && <span className="ml-1 text-[11px] text-warning">중복?</span>}
                        {p.note && <span className="block text-[11px] font-normal text-ink-hint">{p.note}</span>}
                      </td>
                      <td className="px-2 py-2 text-ink-body">{p.gender ? GENDER_LABEL[p.gender] : ""}</td>
                      <td className="px-2 py-2 text-ink-body">{[p.school_level, p.school].filter(Boolean).join(" · ")}</td>
                      <td className="px-2 py-2 text-ink-body">{gradeClassText(p)}</td>
                      <td className="px-2 py-2 tabular-nums text-ink-body">{p.birth_year ?? ""}</td>
                      <td className="px-2 py-2 text-ink-body">
                        {p.is_youth ? "청소년" : "성인"}
                        {p.source === "excel" && <span className="ml-1 text-[11px] text-ink-hint">엑셀</span>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button type="button" className={btnSecondary} disabled={editing !== null || busy} onClick={() => setEditing(p.id)}>
                          수정
                        </button>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {batches.length > 0 && (
        <section className={cardCls} aria-label="엑셀로 올린 묶음">
          <h3 className="text-sm font-semibold text-ink">엑셀로 올린 묶음</h3>
          <p className="mt-1 text-xs text-ink-muted">잘못 올렸으면 묶음째 지우고 다시 올리세요.</p>
          <ul className="mt-2 space-y-1">
            {batches.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-ink-body">
                  {fmtAt(b.at)} · {b.count}명
                </span>
                <button type="button" className="text-xs text-stamp hover:underline disabled:opacity-50" disabled={busy} onClick={() => dropBatch(b)}>
                  이 묶음 지우기
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function fmtAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function ParticipantEditor({
  round,
  person,
  defaultSchool,
  onClose,
}: {
  round: Round;
  person: RoundParticipant | null;
  defaultSchool: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const initial = useMemo(() => pFormOf(person, defaultSchool), [person, defaultSchool]);
  const [form, setForm] = useState<PForm>(initial);
  const [msg, setMsg] = useState<Msg>(null);
  const [saving, startSave] = useTransition();
  const [deleting, startDelete] = useTransition();
  const dirtyKey = `participant-${person?.id ?? "new"}`;
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  useDirtyFlag(dirtyKey, dirty);
  const set = <K extends keyof PForm>(k: K, v: PForm[K]) => setForm((f) => ({ ...f, [k]: v }));

  const save = () => {
    setMsg(null);
    startSave(async () => {
      const res = person
        ? await saveParticipant(round.id, person.id, draftOf(form), form.note || null)
        : await addParticipant(round.id, draftOf(form));
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(dirtyKey);
      if (person) onClose();
      else setForm(pFormOf(null, form.school));
      router.refresh();
      if (!person) setMsg({ ok: true, text: `${form.name} 추가했습니다. 이어서 입력하세요.` });
    });
  };

  const remove = () => {
    if (!person) return;
    if (!window.confirm(`${person.name} 을(를) 명단에서 지웁니다. 출석 기록도 함께 지워집니다. 지울까요?`)) return;
    startDelete(async () => {
      const res = await removeParticipant(round.id, person.id);
      if (!res.ok) {
        setMsg({ ok: false, text: res.message });
        return;
      }
      clearUnsaved(dirtyKey);
      onClose();
      router.refresh();
    });
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <label className={`${labelCls} col-span-2 md:col-span-1`}>
          이름 (필수)
          <input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} />
        </label>
        <label className={labelCls}>
          성별
          <select className={inputCls} value={form.gender} onChange={(e) => set("gender", e.target.value)}>
            <option value="">-</option>
            <option value="M">남</option>
            <option value="F">여</option>
          </select>
        </label>
        <label className={labelCls}>
          학교급
          <select
            className={inputCls}
            value={form.school_level}
            onChange={(e) => {
              set("school_level", e.target.value);
              set("is_youth", isYouthLevel((e.target.value || null) as SchoolLevel | null));
            }}
          >
            <option value="">-</option>
            {SCHOOL_LEVELS.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className={`${labelCls} col-span-2`}>
          학교
          <input className={inputCls} value={form.school} onChange={(e) => set("school", e.target.value)} />
        </label>
        <label className={labelCls}>
          학년
          <select className={inputCls} value={form.grade} onChange={(e) => set("grade", e.target.value)}>
            <option value="">-</option>
            {[1, 2, 3, 4, 5, 6].map((g) => (
              <option key={g} value={String(g)}>
                {g}학년
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          반
          <input className={inputCls} value={form.class_no} onChange={(e) => set("class_no", e.target.value.replace(/반$/, ""))} />
        </label>
        <label className={labelCls}>
          번호
          <input className={inputCls} inputMode="numeric" value={form.student_no} onChange={(e) => set("student_no", e.target.value.replace(/[^0-9]/g, "").slice(0, 3))} />
        </label>
        <label className={labelCls}>
          출생연도
          <input className={inputCls} inputMode="numeric" value={form.birth_year} onChange={(e) => set("birth_year", e.target.value.replace(/[^0-9]/g, "").slice(0, 4))} placeholder="예: 2012" />
        </label>
        <label className="flex items-center gap-2 self-end text-sm text-ink-body">
          <input type="checkbox" checked={form.is_youth} onChange={(e) => set("is_youth", e.target.checked)} />
          청소년으로 셈
        </label>
        {person && (
          <label className={`${labelCls} col-span-2 md:col-span-5`}>
            메모
            <input className={inputCls} value={form.note} onChange={(e) => set("note", e.target.value)} />
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          {person && (
            <Button variant="danger" loading={deleting} onClick={remove}>
              명단에서 지우기
            </Button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <MsgLine msg={msg} />
          <button
            type="button"
            className={btnSecondary}
            onClick={() => {
              if (dirty && !window.confirm("입력한 내용을 버리고 닫을까요?")) return;
              clearUnsaved(dirtyKey);
              onClose();
            }}
          >
            닫기
          </button>
          <Button loading={saving} onClick={save} disabled={!form.name.trim()}>
            {person ? "저장" : "추가"}
          </Button>
        </div>
      </div>
    </div>
  );
}
