"use client";

import Pager, { useResetPageOn, useUrlPageSlice } from "@/app/components/Pager";
import { Fragment, useMemo, useRef, useState, useTransition } from "react";
import {
  listTrainings,
  getTrainingMatrix,
  saveTraining,
  deleteTraining,
  copyTrainingsFromYear,
  adminUploadCertificate,
  adminGetCertificateUrl,
  adminDeleteCompletion,
  runTrainingReminderNow,
  type TrainingMatrix,
  type MatrixCompletion,
  type RosterEmployee,
  type TrainingInput,
} from "@/app/(app)/hr/trainings/actions";
import type { MandatoryTraining, NewHireRule, TargetScope } from "@/lib/trainings";
import {
  ddayLabel,
  cellKey,
  targetStateOn,
  evaluateTraining,
  dueLabel,
  targetReasonLabel,
  NEW_HIRE_RULES,
  trainingBaseYmd,
  trainingStatsByTraining,
  CERT_ACCEPT,
} from "@/lib/trainings";
import { fmtKstDate } from "@/lib/datetime";
import {
  cardCls,
  btnPrimary,
  btnSecondary,
  btnDanger,
  noticeError,
  noticeSuccess,
  badgeSuccess,
  badgeNeutral,
  badgeNavy,
} from "@/lib/ui";
import UrlTabs from "@/app/components/UrlTabs";

const inCls =
  "block w-full rounded-md border border-line bg-card px-2.5 py-1.5 text-sm text-ink-body shadow-sm placeholder:text-ink-hint focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy";
const lblCls = "block text-xs font-medium text-ink-muted";

// due_date → "YYYY.MM.DD" (없으면 "-").
function fmtDue(due: string | null): string {
  if (!due) return "-";
  return due.replaceAll("-", ".");
}

type EditFields = {
  name: string;
  held_on: string;
  due_date: string;
  site_url: string;
  note: string;
  display_order: string;
  is_active: boolean;
  location: string;
  organizer: string;
  hours: string;
  target_scope: TargetScope;
  new_hire_rule: NewHireRule;
  // 개별 지정 대상자 driver_id. 재직 명단에 없는 기존 지정자(퇴사 등)도
  //   그대로 들고 있다가 저장 시 함께 보냅니다(조용히 빠지지 않게).
  target_ids: string[];
};

export default function TrainingsManager({
  initialYear,
  thisYear,
  years,
  trainings: initialTrainings,
  matrix: initialMatrix,
  isM0,
  canViewPersonal,
}: {
  initialYear: number;
  thisYear: number;
  years: number[];
  trainings: MandatoryTraining[];
  matrix: TrainingMatrix;
  isM0: boolean;
  // 인사 파일 열람 — 이수 현황판(직원별 이수·수료증). 없으면 교육 등록·수정만.
  canViewPersonal: boolean;
}) {
  const [year, setYear] = useState<number>(initialYear);
  const [trainings, setTrainings] =
    useState<MandatoryTraining[]>(initialTrainings);
  const [matrix, setMatrix] = useState<TrainingMatrix>(initialMatrix);
  // 교육 목록 페이지 넘김(2026-12) — 연도별로 받은 목록을 ?page·?size 로 나눔. 연도를 바꾸면 1페이지.
  const trainingPage = useUrlPageSlice(trainings);
  useResetPageOn(String(year));
  const [loading, startLoad] = useTransition();
  const [busy, startBusy] = useTransition();

  const [msg, setMsg] = useState<
    { kind: "ok" | "err"; text: string } | null
  >(null);

  // 신규 등록 폼.
  const [addName, setAddName] = useState("");
  const [addHeld, setAddHeld] = useState("");
  const [addDue, setAddDue] = useState("");
  const [addUrl, setAddUrl] = useState("");
  const [addNote, setAddNote] = useState("");
  // 종사자 교육 실적 반입용 — 선택 입력.
  const [addLocation, setAddLocation] = useState("");
  const [addOrganizer, setAddOrganizer] = useState("");
  const [addHours, setAddHours] = useState("");
  // 교육 대상 — 기본은 전체 직원.
  const [addScope, setAddScope] = useState<TargetScope>("all");
  const [addTargets, setAddTargets] = useState<string[]>([]);
  const [addRule, setAddRule] = useState<NewHireRule>("within_year");

  // 수정 중인 교육.
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<EditFields | null>(null);

  // 현황판 선택 셀.
  const [sel, setSel] = useState<{
    trainingId: string;
    driverId: string;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // 알림 미리보기(M0) — Cron 과 같은 코어를 dry-run 으로. 아무것도 보내지 않습니다.
  const [reminding, startRemind] = useTransition();
  const [preview, setPreview] = useState<string | null>(null);
  function runReminderNow() {
    setMsg(null);
    startRemind(async () => {
      const res = await runTrainingReminderNow();
      if (!res.ok) {
        setMsg({ kind: "err", text: res.message });
        return;
      }
      const s = res.summary;
      const label = { reminder: "본인 알림", welcome: "입사 환영", "admin-detail": "관리자 상세" };
      const lines = [
        `기준일 ${s.today}${s.weekly ? " (화요일 — 공개 요약·기한 지남 알림 포함)" : ""}`,
        s.liveBlockedReason ? `⚠️ ${s.liveBlockedReason}` : "",
        "",
        `[공개 채널] ${
          s.publicSummary
            ? s.publicSummary.post
              ? s.publicSummary.text
              : `올리지 않음 — ${s.publicSummary.skipReason}`
            : "화요일에만 올립니다"
        }`,
        "",
        `[DM ${s.dms.length}통]`,
        ...s.dms.map((d) => `── ${label[d.kind]} → ${d.to}\n${d.text}`),
      ];
      // 경고 줄이 없으면 그 빈 자리만 뺍니다.
      setPreview(lines.filter((l, i) => l || i !== 1).join("\n"));
    });
  }

  // 연도 선택지 — 기존 연도 ∪ (작년·올해·내년) ∪ 현재 선택.
  const yearOptions = useMemo(() => {
    const s = new Set<number>([
      ...years,
      thisYear - 1,
      thisYear,
      thisYear + 1,
      year,
    ]);
    return Array.from(s).sort((a, b) => b - a);
  }, [years, thisYear, year]);

  // 셀 좌표 → 이수 정보.
  const compMap = useMemo(() => {
    const m = new Map<string, MatrixCompletion>();
    for (const c of matrix.completions)
      m.set(cellKey(c.training_id, c.driver_id), c);
    return m;
  }, [matrix.completions]);

  // 개별 지정 교육의 지정자 집합 — training_id → Set<driver_id>.
  const targetSets = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const [tid, ids] of Object.entries(matrix.targets ?? {}))
      m.set(tid, new Set(ids));
    return m;
  }, [matrix.targets]);

  // 셀별 대상 여부·개인 기한 — 판정은 서버(대시보드·슬랙 알림)와 같은
  //   lib/trainings.evaluateTraining 으로. 대상 아닌 셀은 "미이수"로 세지 않고
  //   표에서도 "—" 로 표시합니다. 기준일은 서버가 내려준 matrix.today.
  const targetMap = useMemo(() => {
    const m = new Map<string, ReturnType<typeof evaluateTraining>>();
    for (const t of matrix.trainings) {
      const sel = targetSets.get(t.id);
      for (const e of matrix.employees) {
        const key = cellKey(t.id, e.driver_id);
        m.set(key, evaluateTraining(t, e, sel, matrix.today, compMap.has(key)));
      }
    }
    return m;
  }, [matrix.trainings, matrix.employees, matrix.today, targetSets, compMap]);

  // 교육별 대상 인원 / 미이수 인원 — lib/trainings 단일 출처(MCP 와 공유).
  const statsByTraining = useMemo(
    () =>
      trainingStatsByTraining(
        matrix.trainings,
        matrix.employees,
        compMap,
        targetSets
      ),
    [matrix.trainings, matrix.employees, compMap, targetSets]
  );

  const totalNotMet = useMemo(
    () =>
      Array.from(statsByTraining.values()).reduce((a, s) => a + s.notMet, 0),
    [statsByTraining]
  );

  // 입사일 미기재 직원 — 대상으로 유지하되 인사기록 보완이 필요합니다.
  const missingJoinDate = useMemo(
    () => matrix.employees.filter((e) => !e.joinDate).map((e) => e.name),
    [matrix.employees]
  );

  // --- 수료증 일괄 받기 — 교육 1개 + 체크한 직원(표 순서) → 서버에서 PDF 한 부로 합침 ---
  const [bundleTid, setBundleTid] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  // 목록 표지 — 기본 끔(첫 장부터 수료증). 2026-12 김혜지 팀장 요청.
  const [bundleCover, setBundleCover] = useState(false);
  const [bundling, setBundling] = useState(false);
  const bundleTraining = matrix.trainings.find((t) => t.id === bundleTid) ?? null;
  const pickedRows = matrix.employees.filter((e) => picked.has(e.driver_id));
  const pickedWithCert = bundleTraining
    ? pickedRows.filter((e) => compMap.get(cellKey(bundleTraining.id, e.driver_id))?.has_cert)
    : [];
  const pickedMissing = bundleTraining
    ? pickedRows.filter((e) => !compMap.get(cellKey(bundleTraining.id, e.driver_id))?.has_cert)
    : [];
  const allPicked =
    matrix.employees.length > 0 && matrix.employees.every((e) => picked.has(e.driver_id));

  function togglePick(id: string, on: boolean) {
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  async function downloadBundle() {
    if (!bundleTraining || pickedWithCert.length === 0) return;
    if (
      pickedMissing.length > 0 &&
      !confirm(
        `수료증 미등록: ${pickedMissing.map((e) => e.name).join(", ")} — 이 직원을 빼고 받습니다.\n\n` +
          `${pickedWithCert.length}명의 수료증을 받을까요?`
      )
    )
      return;
    setBundling(true);
    setMsg(null);
    try {
      const res = await fetch("/hr/trainings/certificates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          trainingId: bundleTraining.id,
          // 미등록 직원도 함께 보냅니다 — 서버가 다시 판정해 빼고 명단을 돌려줍니다(표지를 넣으면 표지에도).
          driverIds: pickedRows.map((e) => e.driver_id),
          cover: bundleCover,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; url: string; filename: string; included: number; cover: boolean; missing: string[]; failed: string[] }
        | { ok: false; message: string }
        | null;
      if (!data || !data.ok) {
        setMsg({ kind: "err", text: data && !data.ok ? data.message : "수료증 PDF 를 만들지 못했습니다." });
        return;
      }
      const a = document.createElement("a");
      a.href = data.url;
      a.download = data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setMsg({
        kind: data.failed.length > 0 ? "err" : "ok",
        text:
          `${data.filename} — ${data.included}명 수료증을 받았습니다.` +
          (data.missing.length ? ` (미등록 제외: ${data.missing.join(", ")})` : "") +
          (data.failed.length
            ? data.cover
              ? ` 단, ${data.failed.join(", ")} 의 수료증은 파일 문제로 넣지 못해 안내 장으로 대신했습니다.`
              : ` 단, ${data.failed.join(", ")} 의 수료증은 파일을 불러오지 못해 빠졌습니다 — 현황판에서 원본을 확인해 주세요.`
            : ""),
      });
    } catch {
      setMsg({ kind: "err", text: "수료증 PDF 를 만드는 중 연결이 끊겼습니다. 다시 시도해 주세요." });
    } finally {
      setBundling(false);
    }
  }

  function reload(y: number) {
    setMsg(null);
    setSel(null);
    setBundleTid("");
    setPicked(new Set());
    startLoad(async () => {
      const [t, m] = await Promise.all([listTrainings(y), getTrainingMatrix(y)]);
      setTrainings(t);
      setMatrix(m);
      setYear(y);
    });
  }

  // 저장 — 이수 기록이 있는 사람이 대상에서 빠지면 서버가 명단을 돌려주고,
  //   확인을 받은 뒤 confirm_exclusion 으로 다시 보냅니다(막지는 않음).
  async function saveWithConfirm(
    input: TrainingInput
  ): Promise<{ ok: true } | { ok: false; message: string | null }> {
    let res = await saveTraining(input);
    if (!res.ok && res.excluded && res.excluded.length > 0) {
      const go = confirm(
        `이수 기록이 있는 ${res.excluded.length}명이 대상에서 제외됩니다.\n(${res.excluded.join(", ")})\n\n이수 기록·수료증은 지워지지 않고 현황판에 “대상 아님(기록 보존)”으로 남습니다. 계속할까요?`
      );
      if (!go) return { ok: false, message: null };
      res = await saveTraining({ ...input, confirm_exclusion: true });
    }
    return res.ok ? { ok: true } : { ok: false, message: res.message };
  }

  // 전체 → 직원 선택 전환 시 기본 선택 — 지금 그 교육의 대상인 재직자.
  //   (전체 대상 시절 명단은 저장된 적이 없어, 현재 판정을 깔아주고 빼게 합니다)
  function defaultTargetIds(t: MandatoryTraining | null): string[] {
    const base = t ? trainingBaseYmd(t) : null;
    return matrix.employees
      .filter((e) => !t || targetStateOn(e, base).isTarget)
      .map((e) => e.driver_id);
  }

  function onAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!addName.trim()) {
      setMsg({ kind: "err", text: "교육명을 입력해주세요." });
      return;
    }
    if (addScope === "selected" && addTargets.length === 0) {
      setMsg({ kind: "err", text: "교육 대상 직원을 1명 이상 선택해주세요." });
      return;
    }
    startBusy(async () => {
      const res = await saveWithConfirm({
        year,
        name: addName,
        held_on: addHeld || null,
        due_date: addDue || null,
        site_url: addUrl || null,
        note: addNote || null,
        display_order: null,
        is_active: true,
        location: addLocation || null,
        organizer: addOrganizer || null,
        hours: addHours || null,
        target_scope: addScope,
        target_ids: addScope === "selected" ? addTargets : [],
        new_hire_rule: addRule,
      });
      if (!res.ok) {
        if (res.message) setMsg({ kind: "err", text: res.message });
        return;
      }
      setAddScope("all");
      setAddTargets([]);
      setAddRule("within_year");
      setAddName("");
      setAddHeld("");
      setAddDue("");
      setAddUrl("");
      setAddNote("");
      setAddLocation("");
      setAddOrganizer("");
      setAddHours("");
      setMsg({ kind: "ok", text: "교육을 등록했습니다." });
      reload(year);
    });
  }

  function startEdit(t: MandatoryTraining) {
    setEditId(t.id);
    setEdit({
      name: t.name,
      held_on: t.held_on ?? "",
      due_date: t.due_date ?? "",
      site_url: t.site_url ?? "",
      note: t.note ?? "",
      display_order: String(t.display_order),
      is_active: t.is_active,
      location: t.location ?? "",
      organizer: t.organizer ?? "",
      hours: t.hours ?? "",
      target_scope: t.target_scope,
      new_hire_rule: t.new_hire_rule,
      target_ids: matrix.targets?.[t.id] ?? [],
    });
  }

  function onSaveEdit() {
    if (!editId || !edit) return;
    if (!edit.name.trim()) {
      setMsg({ kind: "err", text: "교육명을 입력해주세요." });
      return;
    }
    if (edit.target_scope === "selected" && edit.target_ids.length === 0) {
      setMsg({ kind: "err", text: "교육 대상 직원을 1명 이상 선택해주세요." });
      return;
    }
    startBusy(async () => {
      const res = await saveWithConfirm({
        id: editId,
        year,
        name: edit.name,
        held_on: edit.held_on || null,
        due_date: edit.due_date || null,
        site_url: edit.site_url || null,
        note: edit.note || null,
        display_order: edit.display_order ? Number(edit.display_order) : null,
        is_active: edit.is_active,
        location: edit.location || null,
        organizer: edit.organizer || null,
        hours: edit.hours || null,
        target_scope: edit.target_scope,
        target_ids: edit.target_scope === "selected" ? edit.target_ids : [],
        new_hire_rule: edit.new_hire_rule,
      });
      if (!res.ok) {
        if (res.message) setMsg({ kind: "err", text: res.message });
        return;
      }
      setEditId(null);
      setEdit(null);
      setMsg({ kind: "ok", text: "교육을 수정했습니다." });
      reload(year);
    });
  }

  function onDelete(t: MandatoryTraining) {
    if (
      !confirm(
        `"${t.name}" 교육을 삭제할까요?\n관련 이수기록·수료증도 함께 삭제됩니다.`
      )
    )
      return;
    startBusy(async () => {
      const res = await deleteTraining(t.id);
      if (!res.ok) {
        setMsg({ kind: "err", text: res.message });
        return;
      }
      setMsg({ kind: "ok", text: "교육을 삭제했습니다." });
      reload(year);
    });
  }

  function onCopyPrevYear() {
    const from = year - 1;
    if (
      !confirm(
        `${from}년 교육 목록을 ${year}년으로 복사할까요?\n(이수 기록은 복사되지 않고, 교육 목록만 추가됩니다)`
      )
    )
      return;
    startBusy(async () => {
      const res = await copyTrainingsFromYear(from, year);
      if (!res.ok) {
        setMsg({ kind: "err", text: res.message });
        return;
      }
      setMsg({ kind: "ok", text: `${res.copied}개 교육을 복사했습니다.` });
      reload(year);
    });
  }

  // --- 현황판 셀 동작 ---
  function viewCert(trainingId: string, driverId: string) {
    startBusy(async () => {
      const url = await adminGetCertificateUrl(trainingId, driverId);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else setMsg({ kind: "err", text: "수료증을 찾을 수 없습니다." });
    });
  }

  function upsertCompletionState(next: MatrixCompletion) {
    setMatrix((m) => {
      const rest = m.completions.filter(
        (c) =>
          !(c.training_id === next.training_id && c.driver_id === next.driver_id)
      );
      return { ...m, completions: [...rest, next] };
    });
  }

  function doUpload(trainingId: string, driverId: string, file: File) {
    startBusy(async () => {
      const fd = new FormData();
      fd.set("training_id", trainingId);
      fd.set("driver_id", driverId);
      fd.set("file", file);
      const res = await adminUploadCertificate(fd);
      if (!res.ok) {
        setMsg({ kind: "err", text: res.message });
        return;
      }
      upsertCompletionState({
        training_id: trainingId,
        driver_id: driverId,
        completed_at: new Date().toISOString(),
        has_cert: true,
      });
      setMsg({ kind: "ok", text: "수료증을 등록했습니다(이수 처리)." });
    });
  }

  function onCancelCompletion(trainingId: string, driverId: string) {
    if (!confirm("이 직원의 이수(수료증)를 취소할까요?")) return;
    startBusy(async () => {
      const res = await adminDeleteCompletion(trainingId, driverId);
      if (!res.ok) {
        setMsg({ kind: "err", text: res.message });
        return;
      }
      setMatrix((m) => ({
        ...m,
        completions: m.completions.filter(
          (c) => !(c.training_id === trainingId && c.driver_id === driverId)
        ),
      }));
      setMsg({ kind: "ok", text: "이수를 취소했습니다." });
    });
  }

  const selTraining = sel
    ? matrix.trainings.find((t) => t.id === sel.trainingId) ?? null
    : null;
  const selEmployee = sel
    ? matrix.employees.find((e) => e.driver_id === sel.driverId) ?? null
    : null;
  const selComp =
    sel && compMap.get(cellKey(sel.trainingId, sel.driverId))
      ? compMap.get(cellKey(sel.trainingId, sel.driverId))!
      : null;

  return (
    <div className="space-y-4">
      {/* 연도 + 복사 */}
      <section className={cardCls}>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className={lblCls}>연도</label>
            <select
              className={`${inCls} mt-1 w-32`}
              value={year}
              disabled={loading || busy}
              onChange={(e) => reload(Number(e.target.value))}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}년
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            className={btnSecondary}
            disabled={loading || busy}
            onClick={onCopyPrevYear}
          >
            {year - 1}년 목록 복사
          </button>
          {loading && (
            <span className="text-xs text-ink-hint">불러오는 중…</span>
          )}
        </div>
        <p className="mt-2 text-xs text-ink-hint">
          내년 세팅 시 “{year - 1}년 목록 복사”로 교육 목록만 가져온 뒤 기한만
          고치면 됩니다(이수 기록은 복사되지 않습니다).
        </p>
      </section>

      {msg && (
        <p className={msg.kind === "ok" ? noticeSuccess : noticeError}>
          {msg.text}
        </p>
      )}

      {/* 화면 탭(주소 ?tab=) — 교육 등록 폼·목록 표·이수 현황판이 한 화면에 쌓여
          길었습니다(화면 탭 정리 2단계). 연도 선택은 위 공통 줄. */}
      <UrlTabs
        ariaLabel="의무교육"
        idPrefix="training"
        defaultKey="board"
        panelClassName="mt-4 space-y-4"
        items={[
          {
            key: "board",
            label: "이수 현황판",
            // 인사 파일 열람이 없으면 탭째 숨깁니다(서버도 이수 기록을 내려보내지 않음).
            hidden: !canViewPersonal,
            badge: totalNotMet,
            render: () => (
              <>
                {/* 현황판 — 인사 파일 열람 보유자만(서버도 이수 기록을 내려보내지 않음) */}
                {!canViewPersonal ? (
                  <p className="text-xs text-ink-hint">
                    직원별 이수 현황·수료증은 관장·부장과 관장이 지정한 사람(인사 파일 열람)만 봅니다.
                  </p>
                ) : (
                <section className={cardCls}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold tracking-wide text-navy">
                      이수 현황판 ({year}년)
                    </h3>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-xs text-ink-muted">
                        재직 {matrix.employees.length}명 · 활성 교육{" "}
                        {matrix.trainings.length}종 · 미이수 총{" "}
                        <b className={totalNotMet > 0 ? "text-stamp" : "text-success"}>
                          {totalNotMet}건
                        </b>
                        <span className="ml-1 text-ink-hint">(대상자 기준)</span>
                      </span>
                      {isM0 && (
                        <button
                          type="button"
                          onClick={runReminderNow}
                          disabled={reminding}
                          className={`${btnSecondary} h-10 px-4 text-sm sm:h-[38px]`}
                          title="오늘 Cron 이 돌면 누구에게 어떤 슬랙 알림이 갈지 미리 봅니다(발송하지 않음)"
                        >
                          {reminding ? "계산 중…" : "알림 미리보기"}
                        </button>
                      )}
                    </div>
                  </div>
                  {preview && (
                    <div className="mb-3 rounded-lg border border-line bg-surface p-3">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-xs font-semibold text-navy">
                          슬랙 알림 미리보기 (발송 안 됨)
                        </span>
                        <button
                          type="button"
                          className="text-xs text-ink-hint hover:underline"
                          onClick={() => setPreview(null)}
                        >
                          닫기
                        </button>
                      </div>
                      <pre className="max-h-96 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-ink-body">
                        {preview}
                      </pre>
                    </div>
                  )}

                  {matrix.trainings.length === 0 || matrix.employees.length === 0 ? (
                    <p className="py-6 text-center text-sm text-ink-hint">
                      {matrix.trainings.length === 0
                        ? "활성 교육이 없습니다. 위에서 교육을 등록하세요."
                        : "재직 중인 직원이 없습니다."}
                    </p>
                  ) : (
                    <>
                      {/* 수료증 일괄 받기 — 교육을 고르고 직원을 체크 */}
                      <div className="mb-3 rounded-lg border border-line bg-surface p-3">
                        <div className="flex flex-wrap items-end gap-3">
                          <div className="min-w-0">
                            <label className={lblCls} htmlFor="bundle-training">
                              수료증 받을 교육
                            </label>
                            <select
                              id="bundle-training"
                              className={`${inCls} mt-1 w-full max-w-xs sm:w-64`}
                              value={bundleTid}
                              disabled={bundling}
                              onChange={(e) => setBundleTid(e.target.value)}
                            >
                              <option value="">교육 선택</option>
                              {matrix.trainings.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            className={`${btnPrimary} h-10 px-4 text-sm sm:h-[38px]`}
                            disabled={!bundleTraining || pickedWithCert.length === 0 || bundling}
                            onClick={downloadBundle}
                            title={
                              !bundleTraining
                                ? "먼저 교육을 고르세요"
                                : pickedRows.length === 0
                                  ? "표에서 직원을 체크하세요"
                                  : pickedWithCert.length === 0
                                    ? "선택한 직원 모두 이 교육의 수료증이 없습니다"
                                    : undefined
                            }
                          >
                            {bundling
                              ? "PDF 만드는 중…"
                              : `선택한 직원 수료증 받기(${pickedRows.length}명)`}
                          </button>
                          <label className="flex h-10 items-center gap-1.5 text-xs text-ink-body sm:h-[38px]">
                            <input
                              title="맨 앞에 포함·미등록 직원 목록 장을 넣습니다"
                              type="checkbox"
                              checked={bundleCover}
                              disabled={bundling}
                              onChange={(e) => setBundleCover(e.target.checked)}
                            />
                            목록 표지 포함
                          </label>
                        </div>
                        <p className="mt-2 text-[11px] text-ink-hint">
                          {!bundleTraining
                            ? "교육을 고르면 표 왼쪽 체크칸으로 직원을 고를 수 있습니다. 선택한 직원의 수료증을 표 순서대로 PDF 한 부로 합쳐 받습니다(이미지 수료증도 PDF 장으로 바뀝니다)."
                            : pickedRows.length === 0
                              ? "표 왼쪽 체크칸으로 직원을 고르세요(머리칸 체크 = 전체 선택)."
                              : `선택 ${pickedRows.length}명 — 수료증 있음 ${pickedWithCert.length}명` +
                                (pickedMissing.length
                                  ? ` · 미등록 ${pickedMissing.length}명(${pickedMissing.map((e) => e.name).join(", ")}) — 받을 때 빠집니다`
                                  : "")}
                        </p>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="border-collapse text-xs">
                          <thead>
                            <tr>
                              <th className="sticky left-0 z-10 min-w-[96px] border-b border-line bg-card px-2 py-2 text-left text-navy">
                                <label className="flex items-center gap-1.5">
                                  <input
                                    type="checkbox"
                                    aria-label="직원 전체 선택"
                                    disabled={!bundleTraining || bundling}
                                    checked={allPicked}
                                    onChange={(e) =>
                                      setPicked(
                                        e.target.checked
                                          ? new Set(matrix.employees.map((x) => x.driver_id))
                                          : new Set()
                                      )
                                    }
                                  />
                                  직원
                                </label>
                              </th>
                              {matrix.trainings.map((t) => {
                                const overdue = t.dday != null && t.dday < 0;
                                const stat = statsByTraining.get(t.id);
                                const notMet = stat?.notMet ?? 0;
                                return (
                                  <th
                                    key={t.id}
                                    className={`min-w-[92px] border-b border-l border-line px-1.5 py-2 align-bottom ${
                                      t.id === bundleTid ? "bg-navy-soft/40" : "bg-card"
                                    }`}
                                  >
                                    <div className="flex flex-col gap-0.5">
                                      <span className="line-clamp-2 font-semibold text-ink-body">
                                        {t.name}
                                      </span>
                                      <span className="text-[10px] text-ink-hint">
                                        {fmtDue(t.due_date)}
                                      </span>
                                      {t.target_scope === "selected" ? (
                                        <span
                                          className={`${badgeNavy} self-start text-[10px]`}
                                          title="대상자를 개별 지정한 교육 — 지정된 직원만 대상입니다"
                                        >
                                          지정 대상 {stat?.target ?? 0}명
                                        </span>
                                      ) : (
                                        <span
                                          className="text-[10px] text-ink-hint"
                                          title={`전체 직원 대상 · 판정 기준일 ${trainingBaseYmd(t) ?? "없음"}`}
                                        >
                                          전원 대상 {stat?.target ?? 0}명
                                        </span>
                                      )}
                                      <span
                                        className={`text-[10px] font-semibold ${
                                          overdue ? "text-stamp" : "text-ink-muted"
                                        }`}
                                      >
                                        {ddayLabel(t.dday)}
                                      </span>
                                      <span
                                        className={`text-[10px] ${
                                          notMet > 0 ? "text-stamp" : "text-success"
                                        }`}
                                      >
                                        미이수 {notMet}
                                      </span>
                                    </div>
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody>
                            {matrix.employees.map((emp) => (
                              <tr key={emp.driver_id}>
                                <th className="sticky left-0 z-10 border-b border-line bg-card px-2 py-1.5 text-left font-medium text-ink-body">
                                  <label className="flex items-center gap-1.5">
                                    <input
                                      type="checkbox"
                                      aria-label={`${emp.name} 선택`}
                                      disabled={!bundleTraining || bundling}
                                      checked={picked.has(emp.driver_id)}
                                      onChange={(e) => togglePick(emp.driver_id, e.target.checked)}
                                    />
                                    <span>
                                      {emp.name}
                                      {emp.rank && (
                                        <span className="ml-1 text-[10px] text-ink-hint">
                                          {emp.rank}
                                        </span>
                                      )}
                                    </span>
                                  </label>
                                </th>
                                {matrix.trainings.map((t) => {
                                  const key = cellKey(t.id, emp.driver_id);
                                  const done = compMap.get(key);
                                  const state = targetMap.get(key);
                                  const baseYmd = trainingBaseYmd(t);
                                  // 대상 아님 — 퇴사 후 교육 / 개별 지정 교육의 비지정자. 미이수로 세지 않고
                                  //   대리 업로드도 막습니다(대상 아닌데 이수 처리 방지).
                                  //   단 이미 이수 기록이 있으면 ✓ 를 남겨 열람·취소는 되게
                                  //   합니다(기존 기록이 화면에서 사라지지 않도록).
                                  if (state && !state.isTarget && !done) {
                                    return (
                                      <td
                                        key={t.id}
                                        className="border-b border-l border-line/70 bg-surface/60 p-0 text-center"
                                      >
                                        <div
                                          className="flex h-8 w-full items-center justify-center text-ink-hint"
                                          title={targetReasonLabel(state.reason, baseYmd)}
                                        >
                                          —
                                        </div>
                                      </td>
                                    );
                                  }
                                  // 기한 지남 — 개인 기한(신규 입사자 규칙) 기준.
                                  const overdue = state?.status === "overdue";
                                  const isSel =
                                    sel?.trainingId === t.id &&
                                    sel?.driverId === emp.driver_id;
                                  const bg = done
                                    ? "bg-success-soft hover:bg-success-soft/80"
                                    : overdue
                                      ? "bg-stamp-soft hover:bg-stamp-soft/80"
                                      : "hover:bg-surface";
                                  return (
                                    <td
                                      key={t.id}
                                      className="border-b border-l border-line/70 p-0 text-center"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSel({
                                            trainingId: t.id,
                                            driverId: emp.driver_id,
                                          })
                                        }
                                        className={`h-8 w-full ${bg} ${
                                          isSel ? "ring-2 ring-inset ring-navy" : ""
                                        }`}
                                        title={
                                          done
                                            ? `이수 (${fmtKstDate(done.completed_at)})${
                                                state && !state.isTarget
                                                  ? " · 대상 아님(기록 보존)"
                                                  : ""
                                              }`
                                            : state && state.reason !== "target"
                                              ? targetReasonLabel(state.reason, baseYmd)
                                              : `미이수 · ${dueLabel(state?.dueDate ?? null, state?.dday ?? null)}${
                                                  state?.personalDue ? " (개인 기한)" : ""
                                                } — 클릭해 수료증 업로드`
                                        }
                                      >
                                        {done ? (
                                          <span className="font-bold text-success">✓</span>
                                        ) : (
                                          <span className="text-ink-hint">·</span>
                                        )}
                                      </button>
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <p className="mt-2 text-[11px] text-ink-hint">
                        ✓ 클릭 → 상세(수료증 열람/재업로드/취소), 빈 칸 클릭 → 대리 업로드.
                        붉은 칸은 기한이 지난 미이수입니다 — 신규 입사자는 교육별 「신규 입사자
                        처리」에 따른 개인 기한 기준입니다(칸에 마우스를 올리면 기한 표시).{" "}
                        <b>—</b> 는 퇴사 후 교육, 개별 지정 교육의 비지정자, 신규 입사자 규칙상
                        대상이 아닌 칸입니다(미이수로 세지 않습니다).
                      </p>
                      {missingJoinDate.length > 0 && (
                        <p className="mt-1 text-[11px] text-warning">
                          입사일 미기재 {missingJoinDate.length}명(
                          {missingJoinDate.join(", ")}) — 판정할 수 없어 모든 교육의 대상으로
                          둡니다. 인사기록에서 입사일을 채워주세요.
                        </p>
                      )}
                    </>
                  )}

                  {/* 선택 셀 상세 */}
                  {sel && selTraining && selEmployee && (
                    <div className="mt-3 rounded-lg border border-navy/30 bg-navy-soft/20 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-sm">
                          <b className="text-ink">{selEmployee.name}</b>
                          <span className="mx-1.5 text-ink-hint">·</span>
                          <span className="text-ink-body">{selTraining.name}</span>
                          <span className="ml-2">
                            {selComp ? (
                              <span className={badgeSuccess}>
                                이수 {fmtKstDate(selComp.completed_at)}
                              </span>
                            ) : (
                              <span className={badgeNeutral}>미이수</span>
                            )}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="text-xs text-ink-hint hover:underline"
                          onClick={() => setSel(null)}
                        >
                          닫기 ✕
                        </button>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-2">
                        {selComp?.has_cert && (
                          <button
                            type="button"
                            className={`${btnSecondary} h-8 px-3 text-xs`}
                            disabled={busy}
                            onClick={() => viewCert(sel.trainingId, sel.driverId)}
                          >
                            수료증 열람
                          </button>
                        )}
                        <button
                          type="button"
                          className={`${btnPrimary} h-8 px-3 text-xs`}
                          disabled={busy}
                          onClick={() => fileRef.current?.click()}
                        >
                          {selComp ? "수료증 재업로드" : "수료증 대리 업로드"}
                        </button>
                        {selComp && (
                          <button
                            type="button"
                            className={`${btnDanger} h-8 px-3 text-xs`}
                            disabled={busy}
                            onClick={() =>
                              onCancelCompletion(sel.trainingId, sel.driverId)
                            }
                          >
                            이수 취소
                          </button>
                        )}
                        <input
                          ref={fileRef}
                          type="file"
                          accept={CERT_ACCEPT}
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (f && sel) doUpload(sel.trainingId, sel.driverId, f);
                          }}
                        />
                      </div>
                      <p className="mt-1.5 text-[11px] text-ink-hint">
                        PDF·JPG·PNG, 16MB 이하. 업로드하면 즉시 이수로 처리됩니다.
                      </p>
                    </div>
                  )}
                </section>
                )}
              </>
            ),
          },
          {
            key: "list",
            label: "교육 목록",
            count: trainings.length,
            render: () => (
              <>
                {/* 교육 등록/관리 */}
                <section className={cardCls}>
                  <h3 className="mb-3 text-sm font-bold tracking-wide text-navy">
                    교육 등록 · 관리 ({year}년)
                  </h3>

                  {/* 신규 등록 폼 */}
                  <form
                    onSubmit={onAdd}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-dashed border-line bg-surface p-3 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-4">
                      <label className={lblCls}>교육명 *</label>
                      <input
                        className={`${inCls} mt-1`}
                        value={addName}
                        onChange={(e) => setAddName(e.target.value)}
                        placeholder="예) 성희롱 예방교육"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={lblCls}>실시일</label>
                      <input
                        type="date"
                        className={`${inCls} mt-1`}
                        value={addHeld}
                        onChange={(e) => setAddHeld(e.target.value)}
                        title="교육을 실시한 날. 종사자 교육 실적의 연계 기준일이라 비우면 실적 월이 부정확해집니다. 비우면 이수기한을 기준으로 씁니다."
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={lblCls}>이수기한</label>
                      <input
                        type="date"
                        className={`${inCls} mt-1`}
                        value={addDue}
                        onChange={(e) => setAddDue(e.target.value)}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className={lblCls}>교육 사이트 URL</label>
                      <input
                        className={`${inCls} mt-1`}
                        value={addUrl}
                        onChange={(e) => setAddUrl(e.target.value)}
                        placeholder="https://"
                      />
                    </div>
                    <div className="flex items-end sm:col-span-1">
                      <button type="submit" className={`${btnPrimary} w-full`} disabled={busy}>
                        추가
                      </button>
                    </div>
                    <div className="sm:col-span-4">
                      <label className={lblCls}>비고</label>
                      <input
                        className={`${inCls} mt-1`}
                        value={addNote}
                        onChange={(e) => setAddNote(e.target.value)}
                      />
                    </div>
                    <p className="text-[11px] leading-5 text-ink-hint sm:col-span-12">
                      <b>교육 대상</b>이 「전체 직원」이면 <b>실시일</b> 기준 재직 직원
                      전원이 대상입니다 — 입사일과 무관하게 그 교육의 대상이 되고, 퇴사 후에
                      실시된 교육만 제외됩니다. 「직원 선택」이면 고른 직원만 대상입니다
                      (소방안전관리자 교육 등). 실시일을 비워두면{" "}
                      <b>이수기한</b>을 기준일로 씁니다.{" "}
                      <b className="text-warning">
                        실시일을 비우면 사업실적 「종사자 교육」 연계가 부정확해집니다
                      </b>{" "}
                      — 실적 월이 실시일 대신 수료증 업로드 시점으로 잡히므로 되도록
                      채워주세요.
                    </p>
                    {/* 종사자 교육 실적 반입용 — 채워두면 반입 행에 자동으로 들어갑니다. */}
                    <div className="sm:col-span-4">
                      <label className={lblCls}>장소</label>
                      <input
                        className={`${inCls} mt-1`}
                        value={addLocation}
                        onChange={(e) => setAddLocation(e.target.value)}
                        placeholder="예) 온라인"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className={lblCls}>주최</label>
                      <input
                        className={`${inCls} mt-1`}
                        value={addOrganizer}
                        onChange={(e) => setAddOrganizer(e.target.value)}
                        placeholder="예) 여성가족부"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className={lblCls}>수료시간</label>
                      <input
                        className={`${inCls} mt-1`}
                        value={addHours}
                        onChange={(e) => setAddHours(e.target.value)}
                        placeholder="예) 1시간"
                      />
                    </div>
                    <div className="sm:col-span-12">
                      <TargetPicker
                        scope={addScope}
                        selected={addTargets}
                        employees={matrix.employees}
                        disabled={busy}
                        onScope={(next) => {
                          setAddScope(next);
                          if (next === "selected" && addTargets.length === 0)
                            setAddTargets(defaultTargetIds(null));
                        }}
                        onSelected={setAddTargets}
                      />
                    </div>
                    <div className="sm:col-span-12">
                      <NewHireRulePicker
                        value={addRule}
                        disabled={busy}
                        onChange={setAddRule}
                      />
                    </div>
                  </form>

                  {/* 교육 목록 */}
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-[720px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-line text-left text-xs text-navy">
                          <th className="w-10 px-2 py-2 font-semibold">순서</th>
                          <th className="px-2 py-2 font-semibold">교육명</th>
                          <th className="px-2 py-2 font-semibold">실시일</th>
                          <th className="px-2 py-2 font-semibold">이수기한</th>
                          <th className="px-2 py-2 font-semibold">대상</th>
                          <th className="px-2 py-2 font-semibold">사이트</th>
                          <th className="px-2 py-2 font-semibold">비고</th>
                          <th className="px-2 py-2 font-semibold">상태</th>
                          <th className="w-28 px-2 py-2 font-semibold">관리</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trainings.length === 0 && (
                          <tr>
                            <td
                              colSpan={9}
                              className="px-2 py-6 text-center text-sm text-ink-hint"
                            >
                              등록된 교육이 없습니다. 위에서 교육을 추가하세요.
                            </td>
                          </tr>
                        )}
                        {trainingPage.rows.map((t) =>
                          editId === t.id && edit ? (
                            <Fragment key={t.id}>
                            <tr className="border-b border-line bg-navy-soft/30">
                              <td className="px-2 py-2 align-top">
                                <input
                                  className={`${inCls} w-14`}
                                  value={edit.display_order}
                                  onChange={(e) =>
                                    setEdit({ ...edit, display_order: e.target.value })
                                  }
                                />
                              </td>
                              <td className="px-2 py-2 align-top">
                                <input
                                  className={inCls}
                                  value={edit.name}
                                  onChange={(e) =>
                                    setEdit({ ...edit, name: e.target.value })
                                  }
                                />
                              </td>
                              <td className="px-2 py-2 align-top">
                                <input
                                  type="date"
                                  className={inCls}
                                  value={edit.held_on}
                                  onChange={(e) =>
                                    setEdit({ ...edit, held_on: e.target.value })
                                  }
                                  title="교육을 실시한 날. 종사자 교육 실적의 연계 기준일이라 비우면 실적 월이 부정확해집니다. 비우면 이수기한을 기준으로 씁니다."
                                />
                              </td>
                              <td className="px-2 py-2 align-top">
                                <input
                                  type="date"
                                  className={inCls}
                                  value={edit.due_date}
                                  onChange={(e) =>
                                    setEdit({ ...edit, due_date: e.target.value })
                                  }
                                />
                              </td>
                              <td className="px-2 py-2 align-top text-xs text-ink-muted">
                                {edit.target_scope === "selected"
                                  ? `${edit.target_ids.length}명 지정`
                                  : "전체 직원"}
                                <span className="block text-[10px] text-ink-hint">
                                  아래에서 변경
                                </span>
                              </td>
                              <td className="px-2 py-2 align-top">
                                <input
                                  className={inCls}
                                  value={edit.site_url}
                                  onChange={(e) =>
                                    setEdit({ ...edit, site_url: e.target.value })
                                  }
                                  placeholder="https://"
                                />
                              </td>
                              <td className="px-2 py-2 align-top">
                                <input
                                  className={inCls}
                                  value={edit.note}
                                  onChange={(e) =>
                                    setEdit({ ...edit, note: e.target.value })
                                  }
                                />
                              </td>
                              <td className="px-2 py-2 align-top">
                                <label className="flex items-center gap-1.5 text-xs text-ink-body">
                                  <input
                                    type="checkbox"
                                    checked={edit.is_active}
                                    onChange={(e) =>
                                      setEdit({ ...edit, is_active: e.target.checked })
                                    }
                                  />
                                  활성
                                </label>
                              </td>
                              <td className="px-2 py-2 align-top">
                                <div className="flex flex-col gap-1">
                                  <button
                                    type="button"
                                    className={`${btnPrimary} h-8 px-2 text-xs`}
                                    disabled={busy}
                                    onClick={onSaveEdit}
                                  >
                                    저장
                                  </button>
                                  <button
                                    type="button"
                                    className={`${btnSecondary} h-8 px-2 text-xs`}
                                    onClick={() => {
                                      setEditId(null);
                                      setEdit(null);
                                    }}
                                  >
                                    취소
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {/* 종사자 교육 반입용 3필드 — 열이 많아 별도 행으로 둡니다. */}
                            <tr className="border-b border-line bg-navy-soft/30">
                              <td />
                              <td colSpan={8} className="px-2 pb-2">
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                  {(
                                    [
                                      ["location", "장소", "예) 온라인"],
                                      ["organizer", "주최", "예) 여성가족부"],
                                      ["hours", "수료시간", "예) 1시간"],
                                    ] as const
                                  ).map(([field, label, ph]) => (
                                    <div key={field}>
                                      <label className={lblCls}>{label}</label>
                                      <input
                                        className={`${inCls} mt-1`}
                                        value={edit[field]}
                                        placeholder={ph}
                                        onChange={(e) =>
                                          setEdit({ ...edit, [field]: e.target.value })
                                        }
                                      />
                                    </div>
                                  ))}
                                </div>
                                <div className="mt-2">
                                  <TargetPicker
                                    scope={edit.target_scope}
                                    selected={edit.target_ids}
                                    employees={matrix.employees}
                                    disabled={busy}
                                    onScope={(next) =>
                                      setEdit({
                                        ...edit,
                                        target_scope: next,
                                        target_ids:
                                          next === "selected" && edit.target_ids.length === 0
                                            ? defaultTargetIds(t)
                                            : edit.target_ids,
                                      })
                                    }
                                    onSelected={(ids) =>
                                      setEdit({ ...edit, target_ids: ids })
                                    }
                                  />
                                </div>
                                <div className="mt-2">
                                  <NewHireRulePicker
                                    value={edit.new_hire_rule}
                                    disabled={busy}
                                    onChange={(next) =>
                                      setEdit({ ...edit, new_hire_rule: next })
                                    }
                                  />
                                </div>
                              </td>
                            </tr>
                            </Fragment>
                          ) : (
                            <tr
                              key={t.id}
                              className={`border-b border-line/70 ${
                                t.is_active ? "" : "opacity-50"
                              }`}
                            >
                              <td className="px-2 py-2 text-ink-muted">
                                {t.display_order}
                              </td>
                              <td className="px-2 py-2 font-medium text-ink-body">
                                {t.name}
                              </td>
                              <td className="px-2 py-2 text-ink-body">
                                {t.held_on ? (
                                  fmtDue(t.held_on)
                                ) : (
                                  <span
                                    className="text-ink-hint"
                                    title="실시일 미입력 — 이수기한을 기준일로 씁니다. 종사자 교육 실적은 수료증 업로드 시점으로 잡혀 부정확해집니다."
                                  >
                                    기한 기준
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-2 text-ink-body">
                                {fmtDue(t.due_date)}
                              </td>
                              <td className="px-2 py-2">
                                {t.target_scope === "selected" ? (
                                  <span
                                    className={`${badgeNavy} whitespace-nowrap`}
                                    title="대상자를 개별 지정한 교육 — 지정된 직원만 대상입니다"
                                  >
                                    대상 {matrix.targets?.[t.id]?.length ?? 0}명
                                  </span>
                                ) : (
                                  <span className="whitespace-nowrap text-xs text-ink-muted">전체 직원</span>
                                )}
                              </td>
                              <td className="px-2 py-2">
                                {t.site_url ? (
                                  <a
                                    href={t.site_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-brand-blue hover:underline"
                                  >
                                    링크 →
                                  </a>
                                ) : (
                                  <span className="text-ink-hint">-</span>
                                )}
                              </td>
                              <td className="px-2 py-2 text-ink-muted">
                                {t.note || <span className="text-ink-hint">-</span>}
                                {(t.location || t.organizer || t.hours) && (
                                  <span className="mt-0.5 block text-[11px] text-ink-hint">
                                    {[t.location, t.organizer, t.hours]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                )}
                              </td>
                              <td className="px-2 py-2">
                                <span className={t.is_active ? badgeSuccess : badgeNeutral}>
                                  {t.is_active ? "활성" : "비활성"}
                                </span>
                              </td>
                              <td className="px-2 py-2">
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    className={`${btnSecondary} h-8 px-2 text-xs`}
                                    onClick={() => startEdit(t)}
                                  >
                                    수정
                                  </button>
                                  <button
                                    type="button"
                                    className={`${btnDanger} h-8 px-2 text-xs`}
                                    disabled={busy}
                                    onClick={() => onDelete(t)}
                                  >
                                    삭제
                                  </button>
                                </div>
                              </td>
                            </tr>
                          )
                        )}
                      </tbody>
                    </table>
                  </div>
                  <Pager total={trainingPage.total} page={trainingPage.page} size={trainingPage.size} ariaLabel="교육 목록 페이지" />
                </section>
              </>
            ),
          },
        ]}
      />
    </div>
  );
}

// =====================================================================
// 교육 대상 선택 — [전체 직원] / [직원 선택]. 직원 선택이면 재직 직원 체크박스.
//   * selected 에 재직 명단 밖의 id(퇴사한 기존 지정자 등)가 있으면 건드리지
//     않고 그대로 둡니다 — 개수 안내만 합니다.
// =====================================================================
function TargetPicker({
  scope,
  selected,
  employees,
  disabled,
  onScope,
  onSelected,
}: {
  scope: TargetScope;
  selected: string[];
  employees: RosterEmployee[];
  disabled?: boolean;
  onScope: (next: TargetScope) => void;
  onSelected: (ids: string[]) => void;
}) {
  const set = new Set(selected);
  const rosterIds = employees.map((e) => e.driver_id);
  const rosterSet = new Set(rosterIds);
  const outside = selected.filter((id) => !rosterSet.has(id)).length;

  function toggle(id: string, on: boolean) {
    if (on) onSelected(set.has(id) ? selected : [...selected, id]);
    else onSelected(selected.filter((x) => x !== id));
  }
  function setAll(on: boolean) {
    const keepOutside = selected.filter((id) => !rosterSet.has(id));
    onSelected(on ? [...keepOutside, ...rosterIds] : keepOutside);
  }

  const radioCls = (on: boolean) =>
    `inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
      on
        ? "border-navy bg-navy-soft font-semibold text-navy"
        : "border-line bg-card text-ink-body hover:bg-surface"
    }`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span className={lblCls}>교육 대상</span>
        {(
          [
            ["all", "전체 직원"],
            ["selected", "직원 선택"],
          ] as const
        ).map(([v, label]) => (
          <label key={v} className={radioCls(scope === v)}>
            <input
              type="radio"
              className="sr-only"
              checked={scope === v}
              disabled={disabled}
              onChange={() => onScope(v)}
            />
            {label}
          </label>
        ))}
        {scope === "selected" ? (
          <span className="text-xs text-ink-muted">
            선택 <b className="text-navy">{selected.length}명</b>
            {employees.length > 0 && ` / 재직 ${employees.length}명`}
          </span>
        ) : (
          <span className="text-[11px] text-ink-hint">
            실시일 기준 재직 직원 전원이 자동으로 대상이 됩니다.
          </span>
        )}
      </div>

      {scope === "selected" && (
        <div className="mt-2 rounded-md border border-line bg-card p-2">
          <div className="mb-1.5 flex gap-2 text-[11px]">
            <button
              type="button"
              className="text-brand-blue hover:underline"
              disabled={disabled}
              onClick={() => setAll(true)}
            >
              모두 선택
            </button>
            <button
              type="button"
              className="text-brand-blue hover:underline"
              disabled={disabled}
              onClick={() => setAll(false)}
            >
              모두 해제
            </button>
          </div>
          {employees.length === 0 ? (
            <p className="text-xs text-ink-hint">재직 중인 직원이 없습니다.</p>
          ) : (
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4 lg:grid-cols-6">
              {employees.map((e) => (
                <label
                  key={e.driver_id}
                  className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-body"
                >
                  <input
                    type="checkbox"
                    checked={set.has(e.driver_id)}
                    disabled={disabled}
                    onChange={(ev) => toggle(e.driver_id, ev.target.checked)}
                  />
                  <span className="truncate">
                    {e.name}
                    {e.rank && (
                      <span className="ml-0.5 text-[10px] text-ink-hint">
                        {e.rank}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
          )}
          {outside > 0 && (
            <p className="mt-1.5 text-[11px] text-ink-hint">
              재직 명단에 없는 기존 지정자 {outside}명(퇴사 등)은 그대로 유지됩니다.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// 신규 입사자 처리 — 선택지마다 한 줄 설명(lib/trainings.NEW_HIRE_RULES).
function NewHireRulePicker({
  value,
  disabled,
  onChange,
}: {
  value: NewHireRule;
  disabled?: boolean;
  onChange: (next: NewHireRule) => void;
}) {
  return (
    <div>
      <span className={lblCls}>신규 입사자 처리</span>
      <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
        {NEW_HIRE_RULES.map((r) => (
          <label
            key={r.value}
            className={`flex cursor-pointer items-start gap-1.5 rounded-md border px-2.5 py-1.5 text-xs ${
              value === r.value
                ? "border-navy bg-navy-soft text-navy"
                : "border-line bg-card text-ink-body hover:bg-surface"
            }`}
          >
            <input
              type="radio"
              className="mt-0.5"
              checked={value === r.value}
              disabled={disabled}
              onChange={() => onChange(r.value)}
            />
            <span>
              <b className="font-semibold">{r.label}</b>
              <span className="block text-[11px] text-ink-hint">{r.desc}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}
