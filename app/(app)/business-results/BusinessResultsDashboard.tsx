"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  badgeNeutral,
  btnPrimary,
  btnSecondary,
  cardCls,
  panelCls,
  panelToneCls,
  sectionTitleCls,
  inputCls,
  labelCls,
  noticeError,
  noticeSuccess,
} from "@/lib/ui";
import {
  convertRentalResultToManual,
  deleteBusinessResult,
  deletePromotion,
  importBlogPromotions,
  importHomepageNewsPromotions,
  importInstagramPromotions,
  resyncRentalResults,
  backfillRentalMonth,
  revertRentalResult,
  savePromotion,
  type BusinessResult,
  type BusinessResultsData,
  type PromotionResult,
} from "./actions";
import CoinPayTab from "./CoinPayTab";
import DetailRowsEditor from "./DetailRowsEditor";
import ProgramRegistryManager from "./ProgramRegistryManager";
import ProgramAdminTab from "./ProgramAdminTab";
import StaffTrainingTab from "./StaffTrainingTab";
import ProgramResultForm, { type CarryOver } from "./ProgramResultForm";
import { fmtKstDateTime } from "@/lib/datetime";
import Tabs, { type TabItem } from "@/app/components/Tabs";
import { useUrlTab } from "@/app/components/UrlTabs";
import Pager, { useUrlPageSlice } from "@/app/components/Pager";

type Tab =
  | "overview"
  | "programs"
  | "promotions"
  | "coinpay"
  | "onna"
  | "trainings"
  | "report"
  | "registry";
// key 는 저장·집계와 무관한 화면 상태값이라 라벨만 바꿔도 안전하다.
//   ("사업실적 입력" → "청소년 활동" 은 라벨 변경일 뿐 key 는 programs 그대로)
type ProgramView = "input" | "list";
const PROGRAM_VIEWS: readonly ProgramView[] = ["input", "list"];
const tabs: TabItem<Tab>[] = [
  { key: "overview", label: "실적 현황", icon: "chart" },
  { key: "programs", label: "청소년 활동", icon: "sparkles" },
  { key: "promotions", label: "홍보·대외협력", icon: "megaphone" },
  { key: "coinpay", label: "동전PAY", icon: "coins" },
  { key: "onna", label: "온나", icon: "house" },
  { key: "trainings", label: "종사자 교육", icon: "presentation" },
  { key: "report", label: "종합보고서", icon: "fileText" },
  // 프로그램(세부사업) 등록·관리 — 관장·부장·master·business_admin 직무에게만.
  //   주소 키는 registry(?tab=registry). ?tab=programs 는 이미 '청소년 활동'이
  //   쓰고 있어 옛 링크가 깨지지 않게 다른 키를 씁니다.
  { key: "registry", label: "프로그램 관리", icon: "layers" },
];
const ADMIN_TABS: readonly Tab[] = ["registry"];
// 홍보 채널(구분). 자동 수집(인스타그램="SNS", 블로그="블로그")도 여기 있는
//   값만 씁니다 — 채널이 늘어도 새 구분값을 만들지 않습니다.
//   * "카카오"는 카카오톡 채널 발송 건수를 담당자가 수기로 입력하는 칸입니다.
//     카카오는 발송이력 조회 API 가 없어 자동 연동하지 않기로 확정했습니다.
const promotionCategories = [
  "홈페이지",
  "밴드",
  "SNS",
  "블로그",
  "카카오",
  "언론보도",
  "학교연계",
  "지역기관",
  "기관방문",
  "기타",
];
const number = new Intl.NumberFormat("ko-KR");

// 홈페이지 자동 행 표기 — 대관(source_type='rental')·기관방문 대장('institution_visit').
const RENTAL_SOURCE = "rental";
const VISIT_SOURCE = "institution_visit";
const isAutoRow = (r: { source_type: string | null }) => r.source_type === RENTAL_SOURCE || r.source_type === VISIT_SOURCE;
const autoLabel = (r: { source_type: string | null }) => (r.source_type === VISIT_SOURCE ? "홈페이지 기관방문" : "홈페이지 대관");
const badgeAuto =
  "rounded-full bg-brand-blue-soft px-2 py-0.5 text-[11px] font-bold text-brand-blue-strong";
const badgeManual =
  "rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-bold text-warning";

// 숫자를 보존하는 자동 행(수기로 고쳤거나 제출된 행) — 홈페이지 값과 지금 값이
//   다를 때만 비교 문구를 냅니다.
function rentalSnapshotNote(row: BusinessResult): string | null {
  const snap = row.source_snapshot;
  if (!snap || !isAutoRow(row)) return null;
  if (!row.manual_override && row.status !== "submitted") return null;
  const same =
    snap.operating_days === row.operating_days &&
    snap.sessions === row.sessions &&
    snap.participants === row.participants &&
    snap.participants === row.attendance;
  if (same) return null;
  // 제출된 행은 제출 숫자를 그대로 둡니다(lib/businessRentalSync 규칙 a·d).
  if (!row.manual_override)
    return row.source_type === VISIT_SOURCE
      ? `기관방문 대장과 다름: 방문함 ${number.format(snap.sessions)}건 · ${number.format(snap.participants)}명 (제출된 숫자 유지)`
      : `홈페이지 값과 다름: 대관 기준 ${number.format(snap.operating_days)}일 · ${number.format(snap.participants)}명 (제출된 숫자 유지)`;
  // "MM.DD HH:mm" → "MM/DD HH:mm"
  const at = fmtKstDateTime(snap.synced_at ?? row.source_synced_at, {
    year: false,
  }).replace(".", "/");
  return row.source_type === VISIT_SOURCE
    ? `기관방문 대장 값: 방문함 ${number.format(snap.sessions)}건 · ${number.format(snap.participants)}명 (${at} 기준)`
    : `홈페이지 값: ${number.format(snap.operating_days)}일 · ${number.format(snap.participants)}명 (${at} 기준)`;
}

// 홈페이지 연령 기준(lib/businessRentalSync age_audience) — 숫자를 보존하는 대관 자동 행
//   (제출·수기 수정)에서 지금 청소년/기타 참가인원과 다를 때만 차이를 알립니다.
function rentalAgeNote(row: BusinessResult): string | null {
  const age = row.source_snapshot?.age_audience;
  if (!age || row.source_type !== RENTAL_SOURCE) return null;
  if (!row.manual_override && row.status !== "submitted") return null;
  if (
    age.youth === row.participants_youth &&
    age.other === row.participants_other
  )
    return null;
  return (
    `홈페이지 연령 기준: 청소년 ${number.format(age.youth)} · 기타 ${number.format(age.other)}` +
    (age.mode === "partial"
      ? ` (연령 자료 없는 ${number.format(age.unknown_participants)}명 포함)`
      : "") +
    (row.manual_override ? " (수기 수정 숫자 유지)" : " (제출된 숫자 유지)")
  );
}

// 홍보내용은 여러 줄입니다(제목·설명 통합, 김민정 9/16). 목록에서는 첫 줄만 보여
//   주고 뒤에 더 있으면 말줄임표를 붙입니다 — 전체는 수정 폼에서 봅니다.
function promoFirstLine(text: string): string {
  const lines = (text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const at = lines.findIndex((line) => line.trim());
  if (at < 0) return "";
  const hasMore = lines.slice(at + 1).some((line) => line.trim());
  return hasMore ? `${lines[at].trim()} …` : lines[at].trim();
}

// 청/기 구분이 없는 과거 행(청·기 0 인데 계 > 0)은 청·기 를 "-" 로, 계만 표기합니다.
function trio(youth: number, other: number, total: number): string[] {
  if (youth + other === 0 && total > 0)
    return ["-", "-", number.format(total)];
  return [
    number.format(youth),
    number.format(other),
    number.format(youth + other),
  ];
}

const metricCards = [
  {
    key: "sessions",
    label: "운영 횟수",
    unit: "회",
    color: "from-[#2563b1] to-[#1e4e92]",
    soft: "bg-brand-blue-soft text-brand-blue-strong",
  },
  {
    key: "participants",
    label: "참가인원",
    unit: "명",
    color: "from-[#5fad43] to-[#448c32]",
    soft: "bg-[#eef8eb] text-[#39772a]",
  },
  {
    key: "attendance",
    label: "연인원",
    unit: "명",
    color: "from-[#f2bc2f] to-[#db9414]",
    soft: "bg-[#fff8df] text-[#8a5a08]",
  },
  {
    key: "uses",
    label: "실별 이용",
    unit: "명",
    color: "from-[#d03832] to-[#a92a26]",
    soft: "bg-[#fff0ef] text-[#a92a26]",
  },
] as const;

export default function BusinessResultsDashboard({
  year,
  month,
  period,
  startMonth,
  endMonth,
  data,
  currentUser,
}: {
  year: number;
  month: number;
  period: string;
  startMonth: number;
  endMonth: number;
  data: BusinessResultsData;
  currentUser: string;
}) {
  const router = useRouter();
  // 화면 탭(주소 ?tab=) — 새로 고침·링크·뒤로가기에도 보던 탭이 남게(화면 탭 정리 2단계).
  const visibleTabs = useMemo(
    () =>
      // 프로그램 관리 탭 — 재직 직원 누구나(#08). 관리자 전용 기능은 탭 안에서 가립니다.
      tabs.filter((t) => data.canEditPrograms || !ADMIN_TABS.includes(t.key)),
    [data.canEditPrograms],
  );
  const visibleKeys = useMemo(() => visibleTabs.map((t) => t.key), [visibleTabs]);
  const { value: tab, select: setTab } = useUrlTab<Tab>({
    keys: visibleKeys,
    defaultKey: "overview",
  });
  // 청소년 활동 탭 안 하위 탭(?sub=) — 입력 폼 아래로 그 달 실적 목록이 길게 붙어,
  //   입력 / 목록 으로 나눴습니다. [수정]은 입력으로, 수정 저장·취소는 목록으로.
  const { value: programView, select: setProgramView } = useUrlTab<ProgramView>({
    keys: PROGRAM_VIEWS,
    defaultKey: "input",
    param: "sub",
  });
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  // '목록에 없음 → 직접 입력' 으로 저장한 이름 — 프로그램 관리 등록 안내.
  const [unregName, setUnregName] = useState<string | null>(null);
  const [editing, setEditing] = useState<BusinessResult | null>(null);
  // 홍보·대외협력 수정 대상(폼 프리필). 저장·취소 시 null 로 되돌립니다.
  const [editingPromo, setEditingPromo] = useState<PromotionResult | null>(null);
  // 홍보 등록 — 같은 활동을 여러 채널에 함께 올린 경우 한 번에 등록합니다.
  //   체크한 채널 수만큼 행이 만들어지고, 1개만 체크하면 기존과 똑같이 1건입니다.
  //   (수정은 종전대로 1건 단위라 이 상태를 쓰지 않습니다.)
  const [promoChannels, setPromoChannels] = useState<string[]>([
    promotionCategories[0],
  ]);
  const [promoChannelUrls, setPromoChannelUrls] = useState<
    Record<string, string>
  >({});
  // 프로그램 실적 연속 입력 — seq 를 올려 폼을 새로 마운트(= 빈 폼)하고,
  //   월·분야·담당자만 다음 건으로 이어받습니다.
  const [newFormSeq, setNewFormSeq] = useState(0);
  const [carryOver, setCarryOver] = useState<CarryOver | null>(null);
  const [pending, startTransition] = useTransition();
  const periodNames: Record<string, string> = {
    month: `${month}월`,
    q1: "1분기",
    q2: "2분기",
    q3: "3분기",
    q4: "4분기",
    h1: "상반기",
    h2: "하반기",
    year: "연간",
  };
  const periodLabel = `${year}년 ${periodNames[period]}`;
  const aggregatedResults = useMemo(
    () =>
      Object.values(
        data.results.reduce<Record<string, BusinessResult>>((acc, row) => {
          const key = `${row.category}\u0000${row.program_name}`;
          const current = acc[key];
          if (!current) acc[key] = { ...row };
          else {
            current.sessions += row.sessions;
            current.operating_days += row.operating_days;
            current.participants += row.participants;
            current.participants_youth += row.participants_youth;
            current.participants_other += row.participants_other;
            current.attendance += row.attendance;
            current.attendance_youth += row.attendance_youth;
            current.attendance_other += row.attendance_other;
            current.youth_uses += row.youth_uses;
            current.other_uses += row.other_uses;
            if (row.status === "draft") current.status = "draft";
          }
          return acc;
        }, {}),
      ),
    [data.results],
  );
  const totals = useMemo(
    () =>
      aggregatedResults.reduce(
        (a, r) => ({
          sessions: a.sessions + r.sessions,
          participants: a.participants + r.participants,
          participantsYouth: a.participantsYouth + r.participants_youth,
          participantsOther: a.participantsOther + r.participants_other,
          attendance: a.attendance + r.attendance,
          attendanceYouth: a.attendanceYouth + r.attendance_youth,
          attendanceOther: a.attendanceOther + r.attendance_other,
          uses: a.uses + r.youth_uses + r.other_uses,
          youth: a.youth + r.youth_uses,
        }),
        {
          sessions: 0,
          participants: 0,
          participantsYouth: 0,
          participantsOther: 0,
          attendance: 0,
          attendanceYouth: 0,
          attendanceOther: 0,
          uses: 0,
          youth: 0,
        },
      ),
    [aggregatedResults],
  );
  // 수정 중인 실적의 세부 행 프리필.
  // 목록 페이지 넘김(2026-12) — 실적 현황·보고서 집계에 기간 전체가 필요해 서버가 한 번에
  //   내려보내므로, 목록 표시만 ?page·?size 로 나눕니다. 탭(?tab·?sub)·기간을 바꾸면 1페이지.
  const resultsPage = useUrlPageSlice(data.results);
  const promoPage = useUrlPageSlice(data.promotions);

  const editingDetails = useMemo(
    () =>
      editing ? data.details.filter((d) => d.result_id === editing.id) : [],
    [editing, data.details],
  );
  const promoTotal = data.promotions.reduce((sum, row) => sum + row.count, 0);
  const youthRate = totals.uses
    ? Math.round((totals.youth / totals.uses) * 1000) / 10
    : 0;
  const categoryStats = useMemo(
    () =>
      Object.values(
        aggregatedResults.reduce<
          Record<
            string,
            {
              category: string;
              sessions: number;
              participants: number;
              attendance: number;
            }
          >
        >((acc, row) => {
          const item = acc[row.category] ?? {
            category: row.category,
            sessions: 0,
            participants: 0,
            attendance: 0,
          };
          item.sessions += row.sessions;
          item.participants += row.participants;
          item.attendance += row.attendance;
          acc[row.category] = item;
          return acc;
        }, {}),
      ).sort((a, b) => b.attendance - a.attendance),
    [aggregatedResults],
  );
  const chartMax = Math.max(
    1,
    totals.participants,
    totals.attendance,
    totals.uses,
  );
  const hasOnlySummaryRows =
    data.results.length > 0 &&
    data.results.every((row) => /총괄|합계|월간/.test(row.program_name));

  function changeRange(
    nextYear: number,
    nextPeriod: string,
    nextMonth = month,
  ) {
    // 보던 화면 탭(?tab=·?sub=)은 그대로 — 기간을 바꿔도 실적 현황으로 튕기지 않게.
    const q = new URLSearchParams(window.location.search);
    q.set("year", String(nextYear));
    q.set("period", nextPeriod);
    q.set("month", String(nextMonth));
    q.delete("page"); // 기간이 바뀌면 다른 목록 — 1페이지로.
    router.push(`/business-results?${q.toString()}`);
  }
  // 관리자이거나 본인이 작성한 건만 수정할 수 있습니다.
  //   (서버 액션에서도 같은 규칙으로 한 번 더 막습니다.)
  function canManage(row: { author_name: string }) {
    return data.isAdmin || row.author_name === currentUser;
  }

  // 홍보 실적 삭제는 여기에 하나가 더 붙습니다 — [가져오기] 로 들어온 행
  //   (source='auto')은 아무 직원이나 지울 수 있습니다. 자동 수집 행의
  //   author_name 은 '버튼을 누른 사람'이라 임의에 가까워, 잘못 수집된 게시물을
  //   그 사람만 치울 수 있으면 막히기 때문입니다.
  //   * 수정(canManage)은 풀지 않습니다 — savePromotion 은 종전대로 작성자
  //     본인·관리자만 받으므로, 여기서 열면 눌러도 실패하는 버튼이 생깁니다.
  //   * 서버(deletePromotion)에서도 같은 규칙으로 한 번 더 막습니다.
  function canDeletePromotion(row: PromotionResult) {
    return canManage(row) || row.source === "auto";
  }

  // 프로그램 실적 삭제 — 세부 실적·실별 인원 자식 행도 함께 지워집니다(FK cascade).
  function removeResult(row: BusinessResult) {
    if (
      !confirm(
        `'${row.program_name}' 프로그램 실적을 삭제할까요?\n세부 실적도 함께 지워지고 되돌릴 수 없습니다.`,
      )
    )
      return;
    setNotice(null);
    startTransition(async () => {
      const res = await deleteBusinessResult(row.id);
      if (!res.ok) {
        setNotice({ ok: false, text: res.message });
        return;
      }
      if (editing?.id === row.id) setEditing(null);
      setNotice({ ok: true, text: "삭제했습니다." });
      router.refresh();
    });
  }

  // [기간 다시 불러오기] (관리자) — 홈페이지 대관을 한 달씩 다시 받아 연령·성별 칸을
  //   채우고 그 달 자동 실적을 다시 계산합니다. 한 달씩 차례로 불러 서버 시간 제한을 피합니다.
  const kstMonth = () =>
    new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7);
  const [backfillFrom, setBackfillFrom] = useState(() => `${kstMonth().slice(0, 4)}-01`);
  const [backfillTo, setBackfillTo] = useState(kstMonth);
  const [backfilling, setBackfilling] = useState<string | null>(null);
  // 달마다 결과 한 줄 — "받음 n건 · 연령 자료 채움 n건 · 실적 재계산 …".
  const [backfillLog, setBackfillLog] = useState<{ ok: boolean; text: string }[]>([]);
  async function runBackfill() {
    if (backfilling) return;
    const months: string[] = [];
    const [fy, fm] = backfillFrom.split("-").map(Number);
    const [ty, tm] = backfillTo.split("-").map(Number);
    if (!fy || !fm || !ty || !tm || fy * 12 + fm > ty * 12 + tm) {
      setNotice({ ok: false, text: "시작 월이 끝 월보다 늦습니다." });
      return;
    }
    for (let i = fy * 12 + fm - 1; i <= ty * 12 + tm - 1; i++)
      months.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
    if (
      !confirm(
        `${backfillFrom} ~ ${backfillTo} (${months.length}개월) 홈페이지 대관을 다시 받아 연령·성별 인원을 채우고 사업실적 자동 행을 다시 계산합니다.
수기로 고친 행과 제출된 행의 숫자는 바꾸지 않습니다. 진행할까요?`,
      )
    )
      return;
    setNotice(null);
    setBackfillLog([]);
    const done: string[] = [];
    const failed: string[] = [];
    let received = 0;
    let ageFilled = 0;
    const fmt = (v: number) => v.toLocaleString("ko-KR");
    const log = (ok: boolean, text: string) =>
      setBackfillLog((prev) => [...prev, { ok, text }]);
    try {
      for (const ym of months) {
        setBackfilling(`${ym} 불러오는 중… (${done.length + failed.length + 1}/${months.length})`);
        let res: Awaited<ReturnType<typeof backfillRentalMonth>>;
        try {
          res = await backfillRentalMonth(ym);
        } catch (e) {
          // 서버 시간 초과·연결 끊김 등 — 액션이 답을 못 준 경우도 그 달 실패로 남깁니다.
          res = { ok: false, month: ym, message: e instanceof Error ? e.message : "서버 응답 없음" };
        }
        if (!res.ok) {
          failed.push(ym);
          log(false, `${ym} 실패 — ${res.message}`);
          continue;
        }
        received += res.received;
        ageFilled += res.ageFilled;
        const head = `${ym} 받음 ${fmt(res.received)}건 · 연령 자료 채움 ${fmt(res.ageFilled)}건 · 실적 재계산`;
        if (res.errors.length > 0) {
          failed.push(ym);
          log(false, `${head} 오류 — ${res.errors.join(" / ")}`);
        } else {
          done.push(ym);
          log(true, `${head} (${res.text.replace(/^\d{4}-\d{2} · /, "")})`);
        }
      }
    } finally {
      setBackfilling(null);
    }
    setNotice({
      ok: failed.length === 0,
      text:
        `기간 다시 불러오기: ${done.length}/${months.length}개월 완료 · 받음 ${fmt(received)}건 · 연령 자료 채움 ${fmt(ageFilled)}건` +
        (failed.length ? ` · 실패 ${failed.join(", ")}(아래 달별 결과 참고)` : ""),
    });
    router.refresh();
  }

  // [홈페이지 대관 다시 불러오기] — 수기 수정·제출 행은 숫자를 덮지 않습니다.
  function resyncRental() {
    setNotice(null);
    startTransition(async () => {
      const res = await resyncRentalResults(year, month);
      if (!res.ok) {
        setNotice({ ok: false, text: res.message });
        return;
      }
      const s = res.summary;
      const parts = [
        s.created && `새로 ${s.created}건`,
        s.updated && `갱신 ${s.updated}건`,
        s.deleted && `삭제 ${s.deleted}건(예약 전부 취소)`,
        s.adopted && `수기 실적 ${s.adopted}건을 자동으로 전환해 갱신`,
        s.adoptedSnapshotOnly &&
          `수기 수정 실적 ${s.adoptedSnapshotOnly}건은 자동으로 전환만(값 유지)`,
        s.snapshotOnly && `수기·제출 행 ${s.snapshotOnly}건은 값 유지`,
        s.skippedExistingManual &&
          `예약이 없어 수기 실적 ${s.skippedExistingManual}건 그대로`,
        s.skippedMultipleManual &&
          `수기 실적이 2개 이상인 ${s.skippedMultipleManual}건 건너뜀(정리 필요)`,
      ].filter(Boolean);
      setNotice({
        ok: s.errors.length === 0 && res.visitOk !== false,
        text:
          `홈페이지 대관 불러오기: ${parts.length ? parts.join(" · ") : "바뀐 내용 없음"}` +
          (s.errors.length ? ` · 오류: ${s.errors.join(" / ")}` : "") +
          (res.visitText ? ` / ${res.visitText}` : ""),
      });
      router.refresh();
    });
  }

  // 자동 행은 삭제 대신 수기로 전환합니다 — 지우면 다음 날 새벽 다시 생깁니다.
  function convertToManual(row: BusinessResult) {
    if (
      !confirm(
        `'${row.program_name}' ${row.report_month}월 실적을 수기로 전환할까요?\n이후 ${autoLabel(row)}이(가) 바뀌어도 숫자를 덮지 않습니다.`,
      )
    )
      return;
    setNotice(null);
    startTransition(async () => {
      const res = await convertRentalResultToManual(row.id);
      if (!res.ok) {
        setNotice({ ok: false, text: res.message });
        return;
      }
      setNotice({ ok: true, text: "수기로 전환했습니다." });
      router.refresh();
    });
  }

  function revertToRental(row: BusinessResult) {
    if (
      !confirm(
        `'${row.program_name}' ${row.report_month}월 실적을 ${autoLabel(row)} 값으로 되돌릴까요?\n수기로 고친 숫자와 세부 실적이 ${autoLabel(row)} 값으로 바뀝니다.`,
      )
    )
      return;
    setNotice(null);
    startTransition(async () => {
      const res = await revertRentalResult(row.id);
      if (!res.ok) {
        setNotice({ ok: false, text: res.message });
        return;
      }
      if (editing?.id === row.id) setEditing(null);
      setNotice({
        ok: true,
        text:
          res.summary.deleted > 0
            ? row.source_type === VISIT_SOURCE
              ? "방문함으로 표시된 기관방문이 없어 실적 행을 지웠습니다."
              : "홈페이지 예약이 모두 취소되어 실적 행을 지웠습니다."
            : `${autoLabel(row)} 값으로 되돌렸습니다.`,
      });
      router.refresh();
    });
  }

  function togglePromoChannel(name: string) {
    setPromoChannels((prev) =>
      prev.includes(name) ? prev.filter((v) => v !== name) : [...prev, name],
    );
  }

  // 채널 선택은 제어 상태라 form.reset() 으로 돌아가지 않습니다 — 따로 되돌립니다.
  function resetPromoChannels() {
    setPromoChannels([promotionCategories[0]]);
    setPromoChannelUrls({});
  }

  // 가져오기 — 누를 때마다 최신 목록을 다시 읽어(캐시 없음), 아직 등록 안 된
  //   게시물을 전부 즉시 등록합니다. 고르는 단계가 없어 누가 눌러도 결과가 같고,
  //   이미 등록된 것은 서버에서 링크 기준으로 걸러집니다.
  //   토큰 미설정·API 오류는 lib/instagramApi·lib/naverBlogApi 가 만든 안내
  //   문구가 그대로 옵니다(다른 화면은 영향 없음).
  function runImport(
    channel: string,
    load: () => Promise<
      { ok: true; saved: number; skipped: number } | { ok: false; message: string }
    >,
  ) {
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await load();
        // 인스타그램 토큰 만료 등은 서버가 안내 문구로 돌려줍니다(빨간 오류 아님).
        if (!res.ok) {
          setNotice({ ok: false, text: res.message });
          return;
        }
        setNotice({
          ok: true,
          text:
            res.saved === 0 && res.skipped === 0
              ? `가져올 ${channel} 게시물이 없습니다.`
              : [
                  `${channel} ${res.saved}건을 홍보실적에 등록했습니다.`,
                  res.skipped > 0 ? `(이미 등록된 ${res.skipped}건 제외)` : "",
                  // 지금 보는 달이 아니라 게시일이 속한 달로 들어갑니다.
                  res.saved > 0 ? "게시일 기준 월로 분류됩니다." : "",
                ]
                  .filter(Boolean)
                  .join(" "),
        });
        router.refresh();
      } catch (e) {
        setNotice({
          ok: false,
          text:
            e instanceof Error
              ? e.message
              : `${channel} 게시물을 등록하지 못했습니다.`,
        });
      }
    });
  }

  function submitPromotion(form: HTMLFormElement) {
    setNotice(null);
    startTransition(async () => {
      try {
        const res = await savePromotion(new FormData(form));
        if (!res.ok) {
          setNotice({ ok: false, text: res.message });
          return;
        }
        form.reset();
        resetPromoChannels();
        setEditingPromo(null);
        setNotice({
          ok: true,
          text:
            res.saved > 1
              ? `${res.saved}개 채널에 저장했습니다.`
              : "저장했습니다.",
        });
        router.refresh();
      } catch (e) {
        setNotice({
          ok: false,
          text: e instanceof Error ? e.message : "저장하지 못했습니다.",
        });
      }
    });
  }

  function removePromotion(row: PromotionResult) {
    if (
      !confirm(
        `'${promoFirstLine(row.title)}' 홍보 실적을 삭제할까요? 되돌릴 수 없습니다.`,
      )
    )
      return;
    setNotice(null);
    startTransition(async () => {
      const res = await deletePromotion(row.id);
      if (!res.ok) {
        setNotice({ ok: false, text: res.message });
        return;
      }
      if (editingPromo?.id === row.id) setEditingPromo(null);
      setNotice({ ok: true, text: "삭제했습니다." });
      router.refresh();
    });
  }

  if (!data.configured)
    return (
      // 빨강: 조치가 필요한 상태 안내
      <section className={panelToneCls("red")}>
        <h2 className={sectionTitleCls("red")}>사업실적 저장 준비가 필요합니다</h2>
        <p className="mt-2 text-sm leading-6 text-ink-muted">
          화면과 저장 기능은 준비됐습니다. 운영 Supabase에 새 테이블을 적용하기
          전이라 현재 앱 데이터에는 영향을 주지 않습니다.
        </p>
      </section>
    );

  return (
    <div className="space-y-4">
      {/* 파랑: 조회 조건(연도·월·사업) */}
      <section className={panelToneCls("blue")}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <label className={labelCls}>
              연도
              <select
                className={`${inputCls} min-w-28`}
                value={year}
                onChange={(e) => changeRange(Number(e.target.value), period)}
              >
                {[2025, 2026, 2027].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label className={labelCls}>
              조회 범위
              <select
                className={`${inputCls} min-w-28`}
                value={period}
                onChange={(e) => changeRange(year, e.target.value)}
              >
                <option value="month">월별</option>
                <option value="q1">1분기</option>
                <option value="q2">2분기</option>
                <option value="q3">3분기</option>
                <option value="q4">4분기</option>
                <option value="h1">상반기</option>
                <option value="h2">하반기</option>
                <option value="year">연간</option>
              </select>
            </label>
            {period === "month" && (
              <label className={labelCls}>
                월
                <select
                  className={`${inputCls} min-w-24`}
                  value={month}
                  onChange={(e) =>
                    changeRange(year, period, Number(e.target.value))
                  }
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((v) => (
                    <option key={v} value={v}>
                      {v}월
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {period === "month" && (
              <button
                type="button"
                disabled={pending}
                className={btnSecondary}
                onClick={resyncRental}
                title="홈페이지 대관 기록으로 이 달 자동 실적을 다시 계산합니다. 수기로 고친 행과 제출된 행의 숫자는 바꾸지 않습니다."
              >
                홈페이지 대관·기관방문 다시 불러오기
              </button>
            )}
            <span className={badgeNeutral}>공동 저장</span>
          </div>
        </div>
        {data.isAdmin && (
          <details className="mt-3 border-t border-line pt-3 text-sm">
            <summary className="cursor-pointer text-xs font-bold text-navy">
              관리자 · 홈페이지 대관 기간 다시 불러오기 (연령·성별 인원 채우기)
            </summary>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className={labelCls}>
                시작 월
                <input
                  type="month"
                  className={`${inputCls} w-auto`}
                  value={backfillFrom}
                  onChange={(e) => setBackfillFrom(e.target.value)}
                />
              </label>
              <label className={labelCls}>
                끝 월
                <input
                  type="month"
                  className={`${inputCls} w-auto`}
                  value={backfillTo}
                  onChange={(e) => setBackfillTo(e.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={Boolean(backfilling) || pending}
                className={btnSecondary}
                onClick={() => void runBackfill()}
              >
                {backfilling ? "불러오는 중…" : "기간 다시 불러오기"}
              </button>
              {backfilling && (
                <span className="text-xs text-ink-hint">{backfilling}</span>
              )}
            </div>
            {backfillLog.length > 0 && (
              <ul className="mt-2 space-y-0.5 text-xs">
                {backfillLog.map((l, i) => (
                  <li key={i} className={l.ok ? "text-ink-body" : "font-semibold text-stamp"}>
                    {l.text}
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-[11px] text-ink-hint">
              고른 기간을 한 달씩 홈페이지에서 다시 받아 대관예약의 연령·성별 인원을 채운 뒤, 그
              달 사업실적 자동 행을 다시 계산합니다. 수기로 고친 행과 제출된 행의 숫자는 바꾸지
              않고 &lsquo;홈페이지 연령 기준&rsquo; 차이만 표시합니다.
            </p>
          </details>
        )}
      </section>
      <Tabs
        ariaLabel="사업실적 메뉴"
        value={tab}
        onChange={setTab}
        items={visibleTabs}
      />
      {notice && (
        <p className={notice.ok ? noticeSuccess : noticeError}>
          {notice.text}
        </p>
      )}
      {unregName && tab === "programs" && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-ink-body">
          <span>
            &lsquo;{unregName}&rsquo;은(는) 등록된 프로그램 목록에 없는 이름입니다.{" "}
            {data.canEditPrograms
              ? "프로그램 관리에 등록하시겠습니까?"
              : "프로그램 관리 담당자(관장·부장·김혜지 팀장)에게 등록을 요청하세요."}
          </span>
          {data.canEditPrograms && (
            <button
              type="button"
              className="rounded-lg border border-line bg-card px-3 py-1 text-xs font-bold text-navy hover:bg-navy-soft"
              onClick={() => {
                setUnregName(null);
                setTab("registry");
              }}
            >
              프로그램 관리로 이동
            </button>
          )}
          <button
            type="button"
            className="ml-auto text-xs text-ink-muted hover:underline"
            onClick={() => setUnregName(null)}
          >
            닫기
          </button>
        </div>
      )}
      {tab === "overview" && (
        <div className="space-y-4">
          <section className="overflow-hidden rounded-2xl bg-gradient-to-br from-navy via-[#254f78] to-[#2563b1] p-5 text-white shadow-md sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-white/70">
                  PERFORMANCE
                </p>
                <h2 className="mt-1 text-2xl font-bold">
                  {periodLabel} 사업 운영 실적
                </h2>
                <p className="mt-2 text-sm text-white/75">
                  {startMonth}월부터 {endMonth}월까지 등록된 자료의 누적
                  현황입니다.
                </p>
              </div>
              <div className="rounded-xl bg-white/12 px-5 py-3 text-center ring-1 ring-white/20">
                <p className="text-xs text-white/70">청소년 이용률</p>
                <strong className="mt-1 block text-3xl">{youthRate}%</strong>
              </div>
            </div>
          </section>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {metricCards.map((card) => (
              <article
                key={card.key}
                className="overflow-hidden rounded-2xl border border-line bg-card shadow-sm"
              >
                <div className={`h-1.5 bg-gradient-to-r ${card.color}`} />
                <div className="p-4">
                  <div
                    className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-bold ${card.soft}`}
                  >
                    {card.label}
                  </div>
                  <p className="mt-3 text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
                    {number.format(totals[card.key])}
                    <span className="ml-1 text-sm font-semibold text-ink-muted">
                      {card.unit}
                    </span>
                  </p>
                </div>
              </article>
            ))}
          </section>
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_.65fr]">
            <article className={cardCls}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-ink">이용 규모 비교</h3>
                  <p className="mt-1 text-xs text-ink-muted">
                    참가인원·연인원·실별 이용인원
                  </p>
                </div>
                <span className="rounded-full bg-navy-soft px-3 py-1 text-xs font-bold text-navy">
                  단위: 명
                </span>
              </div>
              <div className="mt-6 space-y-5">
                {[
                  ["참가인원", totals.participants, "bg-brand-blue"],
                  ["연인원", totals.attendance, "bg-brand-yellow"],
                  ["실별 이용", totals.uses, "bg-brand-red"],
                ].map(([label, value, color]) => (
                  <div key={String(label)}>
                    <div className="mb-2 flex items-end justify-between text-sm">
                      <span className="font-semibold text-ink-body">
                        {label}
                      </span>
                      <strong className="text-ink">
                        {number.format(Number(value))}
                      </strong>
                    </div>
                    <div className="h-3 overflow-hidden rounded-full bg-surface">
                      <div
                        className={`h-full rounded-full ${color}`}
                        style={{
                          width: `${Math.max(Number(value) ? 4 : 0, (Number(value) / chartMax) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </article>
            <article className={cardCls}>
              <h3 className="font-bold text-ink">이용자 구성</h3>
              <div
                className="mx-auto mt-5 flex aspect-square max-w-44 items-center justify-center rounded-full"
                style={{
                  background: totals.uses
                    ? `conic-gradient(#2563b1 0 ${youthRate}%, #e5e7eb ${youthRate}% 100%)`
                    : "#e5e7eb",
                }}
              >
                <div className="flex h-[72%] w-[72%] flex-col items-center justify-center rounded-full bg-white shadow-inner">
                  <strong className="text-2xl text-brand-blue">
                    {youthRate}%
                  </strong>
                  <span className="mt-1 text-xs text-ink-muted">청소년</span>
                </div>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 text-center text-xs">
                <div className="rounded-lg bg-brand-blue-soft p-2">
                  <b className="block text-brand-blue-strong">
                    {number.format(totals.youth)}명
                  </b>
                  청소년
                </div>
                <div className="rounded-lg bg-surface p-2">
                  <b className="block text-ink-body">
                    {number.format(Math.max(0, totals.uses - totals.youth))}명
                  </b>
                  기타
                </div>
              </div>
            </article>
          </section>
          {/* 초록: 집계된 실적(결과) */}
          <section className={panelToneCls("green")}>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className={sectionTitleCls("green")}>프로그램별 실적</h3>
                <p className="mt-1 text-sm text-ink-muted">
                  같은 프로그램은 선택 기간의 수치를 합산합니다.
                </p>
              </div>
              <span className="text-sm font-semibold text-ink-muted">
                총 {aggregatedResults.length}개 프로그램
              </span>
            </div>
            {hasOnlySummaryRows && (
              <div className="mt-4 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm leading-6 text-[#8a5a08]">
                <b>현재는 월간 총괄자료만 등록되어 있습니다.</b> 프로그램별
                원자료가 들어오면 이 표에 개별 사업 목록이 자동으로 늘어납니다.
              </div>
            )}
            {aggregatedResults.length ? (
              <div className="mt-4 overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[1180px] border-collapse text-sm">
                  <thead className="bg-navy text-white">
                    <tr>
                      {[
                        "분야",
                        "프로그램명",
                        "횟수",
                        "참가 청",
                        "참가 기",
                        "참가 계",
                        "연인원 청",
                        "연인원 기",
                        "연인원 계",
                        "실인원 청",
                        "실인원 기",
                        "실인원 계",
                        "상태",
                      ].map((label) => (
                        <th
                          key={label}
                          className="border-r border-white/15 px-3 py-3 text-center font-semibold last:border-r-0"
                        >
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {aggregatedResults.map((row, index) => (
                      <tr
                        key={`${row.category}-${row.program_name}`}
                        className={index % 2 ? "bg-surface/70" : "bg-white"}
                      >
                        <td className="border-r border-t border-line px-3 py-3 text-center text-ink-muted">
                          {row.category}
                        </td>
                        <td className="border-r border-t border-line px-3 py-3 font-semibold text-ink">
                          {row.program_name}
                        </td>
                        {[
                          number.format(row.sessions),
                          ...trio(
                            row.participants_youth,
                            row.participants_other,
                            row.participants,
                          ),
                          ...trio(
                            row.attendance_youth,
                            row.attendance_other,
                            row.attendance,
                          ),
                          number.format(row.youth_uses),
                          number.format(row.other_uses),
                          number.format(row.youth_uses + row.other_uses),
                        ].map((value, i) => (
                          <td
                            key={i}
                            className="border-r border-t border-line px-3 py-3 text-right tabular-nums text-ink-body"
                          >
                            {value}
                          </td>
                        ))}
                        <td className="border-t border-line px-3 py-3 text-center">
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-bold ${row.status === "submitted" ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}
                          >
                            {row.status === "submitted" ? "제출" : "작성 중"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-navy-soft font-bold text-navy">
                    <tr>
                      <td
                        colSpan={2}
                        className="border-r border-t border-line px-3 py-3 text-center"
                      >
                        기간 합계
                      </td>
                      {[
                        number.format(totals.sessions),
                        ...trio(
                          totals.participantsYouth,
                          totals.participantsOther,
                          totals.participants,
                        ),
                        ...trio(
                          totals.attendanceYouth,
                          totals.attendanceOther,
                          totals.attendance,
                        ),
                        number.format(totals.youth),
                        number.format(Math.max(0, totals.uses - totals.youth)),
                        number.format(totals.uses),
                      ].map((value, i) => (
                        <td
                          key={i}
                          className="border-r border-t border-line px-3 py-3 text-right tabular-nums"
                        >
                          {value}
                        </td>
                      ))}
                      <td className="border-t border-line" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-line bg-surface px-4 py-10 text-center text-sm text-ink-muted">
                이 기간에 등록된 사업실적이 없습니다.
              </div>
            )}
          </section>
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <article className={cardCls}>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-ink">분야별 실적</h3>
                <span className="text-xs text-ink-muted">연인원 기준</span>
              </div>
              <div className="mt-4 space-y-3">
                {categoryStats.length ? (
                  categoryStats.map((item, index) => (
                    <div
                      key={item.category}
                      className="grid grid-cols-[90px_1fr_auto] items-center gap-3 text-sm"
                    >
                      <span className="truncate font-semibold text-ink-body">
                        {item.category}
                      </span>
                      <div className="h-2.5 overflow-hidden rounded-full bg-surface">
                        <div
                          className={`h-full rounded-full ${["bg-brand-blue", "bg-brand-green", "bg-brand-yellow", "bg-brand-red"][index % 4]}`}
                          style={{
                            width: `${Math.max(item.attendance ? 5 : 0, (item.attendance / Math.max(1, ...categoryStats.map((v) => v.attendance))) * 100)}%`,
                          }}
                        />
                      </div>
                      {/* 고정 폭이면 큰 수가 칸을 넘음 — 최소 폭만 두고 늘어나게 */}
                      <b className="min-w-16 whitespace-nowrap text-right tabular-nums text-ink">
                        {number.format(item.attendance)}
                      </b>
                    </div>
                  ))
                ) : (
                  <p className="py-8 text-center text-sm text-ink-muted">
                    표시할 분야별 자료가 없습니다.
                  </p>
                )}
              </div>
            </article>
            <article className={cardCls}>
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-ink">홍보·대외협력</h3>
                <span className="rounded-full bg-stamp-soft px-3 py-1 text-xs font-bold text-stamp">
                  총 {number.format(promoTotal)}회
                </span>
              </div>
              <div className="mt-4 space-y-2">
                {data.promotions.length ? (
                  data.promotions.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-line px-3 py-3 text-sm"
                    >
                      <div className="min-w-0">
                        <b className="block truncate text-ink" title={row.title}>
                          {promoFirstLine(row.title)}
                        </b>
                        <span className="text-xs text-ink-muted">
                          {row.category}
                        </span>
                      </div>
                      <strong className="shrink-0 text-stamp">
                        {number.format(row.count)}회
                      </strong>
                    </div>
                  ))
                ) : (
                  <p className="py-8 text-center text-sm text-ink-muted">
                    등록된 홍보·협력 실적이 없습니다.
                  </p>
                )}
              </div>
            </article>
          </section>
        </div>
      )}
      {tab === "programs" && (
        <div className="space-y-4">
          <Tabs
            variant="segment"
            ariaLabel="청소년 활동 보기"
            idPrefix="programs"
            value={programView}
            onChange={setProgramView}
            items={[
              { key: "input", label: editing ? "실적 수정" : "실적 입력" },
              { key: "list", label: "목록", count: data.results.length },
            ]}
          />
          {/* 노랑: 입력 구역 */}
          <section
            role="tabpanel"
            id="programs-panel-input"
            aria-labelledby="programs-tab-input"
            hidden={programView !== "input"}
            className={panelToneCls("yellow")}
          >
            <h2 className={sectionTitleCls("yellow")}>
              {editing ? "프로그램 실적 수정" : "프로그램 실적 입력"}
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              제출된 자료도 수정 버튼으로 다시 열어 고칠 수 있습니다.
            </p>
            <ProgramResultForm
              key={editing?.id ?? `new-${newFormSeq}`}
              year={year}
              month={month}
              editing={editing}
              registry={data.registry}
              carryOver={editing ? null : carryOver}
              onCancel={() => {
                const wasEditing = !!editing;
                setEditing(null);
                if (wasEditing) setProgramView("list");
              }}
              onSaved={(text) => {
                const wasEditing = !!editing;
                setEditing(null);
                setUnregName(null);
                setNotice({ ok: true, text });
                if (wasEditing) setProgramView("list");
              }}
              onUnregisteredSaved={setUnregName}
              onSavedAndNext={(carry) => {
                setEditing(null);
                setUnregName(null);
                setCarryOver(carry);
                setNewFormSeq((n) => n + 1);
                setNotice({
                  ok: true,
                  text: "저장했습니다. 이어서 다음 실적을 입력하세요(월·분야·담당자는 그대로 두었습니다).",
                });
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
            {editing && data.detailsConfigured && (
              <div className="mt-4">
                <DetailRowsEditor
                  key={editing.id}
                  resultId={editing.id}
                  details={editingDetails}
                />
              </div>
            )}
          </section>
          <section
            role="tabpanel"
            id="programs-panel-list"
            aria-labelledby="programs-tab-list"
            hidden={programView !== "list"}
            className={panelToneCls("yellow")}
          >
            <h2 className={sectionTitleCls("yellow")}>
              {periodNames[period] ?? `${month}월`} 실적 목록
            </h2>
            {data.results.length === 0 && (
              <p className="py-6 text-center text-sm text-ink-hint">
                이 기간에 입력된 실적이 없습니다.
              </p>
            )}
            <div className="mt-3 space-y-2">
              {resultsPage.rows.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg border border-line p-3 text-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <strong>{r.program_name}</strong>
                      <span className="ml-2 text-xs text-ink-muted">
                        {r.report_month}월 ·{" "}
                        {r.status === "submitted" ? "제출" : "작성 중"}
                      </span>
                      {isAutoRow(r) && (
                        <span className={`ml-2 ${badgeAuto}`}>
                          자동 · {autoLabel(r)}
                        </span>
                      )}
                      {isAutoRow(r) && r.manual_override && (
                        <span className={`ml-1 ${badgeManual}`}>수기 수정됨</span>
                      )}
                      {/* 대관 자동 행에서 직원이 청소년/기타를 나눈 경우 — 총인원이 바뀌면
                          비율대로 맞춰 두고 확인을 요청합니다(lib/rentalResultContent). */}
                      {/* 홈페이지가 준 연령·성별 인원으로 청소년/기타를 자동 구분한 행 —
                          직원이 나눈 값보다 우선합니다(lib/businessRentalSync). */}
                      {r.source_type === RENTAL_SOURCE &&
                        !r.manual_override &&
                        r.status !== "submitted" &&
                        r.source_snapshot?.age_audience && (
                          <span
                            className={`ml-1 ${badgeAuto}`}
                            title={
                              r.source_snapshot.age_audience.mode === "partial"
                                ? `홈페이지 연령·성별 인원으로 청소년/기타를 나눴습니다. 연령 자료가 없는 예약 ${r.source_snapshot.age_audience.unknown_participants}명은 기본 구분(또는 직원이 나눈 비율)으로 넣었습니다.`
                                : "홈페이지 연령·성별 인원으로 청소년(초·중·고·학교밖·대학생)/기타(영유아·성인)를 나눴습니다."
                            }
                          >
                            홈페이지 연령 기준 자동
                            {r.source_snapshot.age_audience.mode === "partial"
                              ? "(일부)"
                              : ""}
                          </span>
                        )}
                      {isAutoRow(r) &&
                        !r.manual_override &&
                        r.source_snapshot?.audience_split &&
                        r.source_snapshot.age_audience?.mode !== "full" &&
                        (r.source_snapshot.audience_split.total !==
                        r.source_snapshot.participants ? (
                          <span
                            className={`ml-1 ${badgeManual}`}
                            title={`나눌 때 ${r.source_snapshot.audience_split.total}명 → 지금 ${r.source_snapshot.participants}명. 비율대로 맞춰 두었습니다. [수정]에서 청소년/기타를 확인하고 저장하면 사라집니다.`}
                          >
                            나눈 값 확인 필요
                          </span>
                        ) : (
                          <span
                            className={`ml-1 ${badgeAuto}`}
                            title="직원이 나눈 청소년/기타 인원을 유지하고, 동기화는 총인원만 맞춥니다."
                          >
                            청소년/기타 직접 나눔
                          </span>
                        ))}
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-navy hover:bg-navy-soft"
                        onClick={() => {
                          setEditing(r);
                          setProgramView("input");
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        수정
                      </button>
                      {isAutoRow(r) ? (
                        // 자동 행 — 삭제 대신 [수기로 전환] / [홈페이지 값으로 되돌리기].
                        r.manual_override ? (
                          r.status !== "submitted" && (
                            <button
                              type="button"
                              disabled={pending}
                              className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink-muted hover:bg-surface"
                              onClick={() => revertToRental(r)}
                            >
                              {r.source_type === VISIT_SOURCE ? "기관방문 대장 값으로 되돌리기" : "홈페이지 값으로 되돌리기"}
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            disabled={pending}
                            className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink-muted hover:bg-surface"
                            onClick={() => convertToManual(r)}
                          >
                            수기로 전환
                          </button>
                        )
                      ) : (
                        canManage(r) && (
                          <button
                            type="button"
                            disabled={pending}
                            className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink-muted hover:bg-surface"
                            onClick={() => removeResult(r)}
                          >
                            삭제
                          </button>
                        )
                      )}
                    </div>
                  </div>
                  <p className="mt-1 text-ink-muted">
                    {r.category} · {r.sessions}회 · 참가 {r.participants}명 ·
                    연인원 {r.attendance}명 · 작성 {r.author_name}
                    {r.manager_name ? ` · 담당 ${r.manager_name}` : ""}
                  </p>
                  {rentalSnapshotNote(r) && (
                    <p className="mt-0.5 text-xs text-ink-hint">
                      {rentalSnapshotNote(r)}
                    </p>
                  )}
                  {rentalAgeNote(r) && (
                    <p className="mt-0.5 text-xs text-ink-hint">
                      {rentalAgeNote(r)}
                    </p>
                  )}
                </div>
              ))}
            </div>
            <Pager total={resultsPage.total} page={resultsPage.page} size={resultsPage.size} ariaLabel="청소년 활동 실적 목록 페이지" />
          </section>
        </div>
      )}
      {tab === "registry" && data.canEditPrograms && (
        <div className="space-y-4">
          <ProgramAdminTab />
          {/* 분야 추가·이름변경, 표시순서, 대관 연결 설정(종전 '사업 등록 관리'). */}
          <ProgramRegistryManager
            registry={data.registry}
            rentalLinks={data.rentalLinks ?? []}
            canManage={data.canManagePrograms}
          />
        </div>
      )}
      {tab === "promotions" && (
        // 노랑: 입력 구역(실적 입력과 같은 뜻)
        <section className={panelToneCls("yellow")}>
          {/* 좁은 화면(휴대폰)에서는 제목 아래로 버튼이 내려가고 버튼 3개가
              세로로 쌓입니다. 예전에는 한 줄에 우겨넣느라 버튼 글자가 한 자씩
              세로로 꺾이고 아래 안내문과 겹쳤습니다(관장 실기기 제보).
              sm(640px) 이상에서는 종전과 똑같이 제목 오른쪽에 가로로 붙습니다.
              채용공고 목록 머리글(app/hr/RecruitmentPostingsTab.tsx)과 같은
              flex-wrap + w-full sm:w-auto 패턴입니다. */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={sectionTitleCls("yellow")}>
              {editingPromo
                ? "홍보·대외협력 수정"
                : `${periodLabel} 홍보·대외협력`}
            </h2>
            {/* 가져오기 — 누르면 아직 등록 안 된 게시물이 전부 즉시 등록됩니다
                (고르는 단계 없음). 권한은 수기 입력과 동일(이 화면에 들어온 직원).
                인스타그램은 토큰이 있어야 보이고, 블로그·보도자료는 공개 RSS 라
                항상 보입니다. */}
            {!editingPromo && (
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-3">
                {data.instagramConfigured && (
                  <button
                    type="button"
                    disabled={pending}
                    className={`${btnSecondary} h-9 w-full whitespace-nowrap px-3 text-xs sm:w-auto`}
                    onClick={() =>
                      runImport("인스타그램", importInstagramPromotions)
                    }
                  >
                    📷 인스타그램에서 가져오기
                  </button>
                )}
                <button
                  type="button"
                  disabled={pending}
                  className={`${btnSecondary} h-9 w-full whitespace-nowrap px-3 text-xs sm:w-auto`}
                  onClick={() => runImport("블로그", importBlogPromotions)}
                >
                  ✍️ 블로그에서 가져오기
                </button>
                {/* 보도자료 — 홈페이지 게시판 RSS. 구분은 "홈페이지" 로
                    들어갑니다(직원들이 수기로 쓰던 값과 같음).
                    ★ RSS 가 최근 20건만 내려줘서 게시판 전체보다 적게
                      들어오는 것이 정상입니다. 과거분 소급은 범위 밖. */}
                <button
                  type="button"
                  disabled={pending}
                  className={`${btnSecondary} h-9 w-full whitespace-nowrap px-3 text-xs sm:w-auto`}
                  onClick={() =>
                    runImport("보도자료", importHomepageNewsPromotions)
                  }
                >
                  📰 보도자료에서 가져오기
                </button>
              </div>
            )}
            {editingPromo && (
              <button
                type="button"
                className="text-sm font-semibold text-ink-muted hover:underline"
                onClick={() => {
                  setEditingPromo(null);
                  resetPromoChannels();
                }}
              >
                수정 취소
              </button>
            )}
          </div>

          {/* ④ RSS 는 최근 글만 내려줍니다 — 게시판 전체가 다 들어오지
              않는 것이 정상이라는 점을 화면에도 남겨, "왜 다 안 들어오지" 로
              읽히지 않게 합니다. 과거분 소급은 이번 범위가 아닙니다. */}
          {!editingPromo && (
            <p className="mt-2 text-[11px] text-ink-hint">
              가져오기는 각 채널 RSS·API 가 내려주는 최근 글만 대상입니다(보도자료는
              최근 20건). 게시판·블로그의 과거 글은 들어오지 않으니 필요하면 수기로
              등록해 주세요.
            </p>
          )}

          <form
            key={editingPromo?.id ?? "new"}
            className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              submitPromotion(e.currentTarget);
            }}
          >
            <input type="hidden" name="id" value={editingPromo?.id ?? ""} />
            <input
              type="hidden"
              name="year"
              value={editingPromo?.report_year ?? year}
            />
            <input
              type="hidden"
              name="month"
              value={editingPromo?.report_month ?? month}
            />
            {editingPromo ? (
              <label className={labelCls}>
                구분
                <select
                  name="category"
                  className={inputCls}
                  defaultValue={editingPromo.category}
                >
                  {/* 목록에 없는 과거 구분값도 수정 시 그대로 보존합니다. */}
                  {(!promotionCategories.includes(editingPromo.category)
                    ? [editingPromo.category, ...promotionCategories]
                    : promotionCategories
                  ).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            ) : (
              /* 등록 — 같은 활동을 밴드·SNS·홈페이지에 함께 올렸다면 모두 체크하면
                 됩니다. 날짜·홍보내용·횟수·결과물은 한 번만 쓰고, 체크한 채널 수만큼
                 저장됩니다. 1개만 체크하면 종전과 같은 1건 등록입니다. */
              <div className={`${labelCls} md:col-span-3`}>
                구분 — 여러 채널에 함께 올렸다면 모두 선택하세요 (선택한 수만큼
                저장됩니다)
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {promotionCategories.map((c) => {
                    const on = promoChannels.includes(c);
                    return (
                      <label
                        key={c}
                        className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                          on
                            ? "border-navy bg-navy-soft text-navy"
                            : "border-line text-ink-muted hover:bg-surface"
                        }`}
                      >
                        <input
                          type="checkbox"
                          name="categories"
                          value={c}
                          checked={on}
                          onChange={() => togglePromoChannel(c)}
                        />
                        {c}
                      </label>
                    );
                  })}
                </div>
                {/* 채널이 2개 이상일 때만 채널별 링크 칸을 엽니다 — 밴드 링크와
                    블로그 링크가 다른 경우용. 비우면 아래 공통 링크로 저장됩니다. */}
                {promoChannels.length > 1 && (
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {promoChannels.map((c) => (
                      <label key={c} className="flex items-center gap-2">
                        <span className="w-16 shrink-0 text-xs font-semibold text-ink-body">
                          {c}
                        </span>
                        <input
                          name={`url_${c}`}
                          type="url"
                          className={`${inputCls} mt-0`}
                          value={promoChannelUrls[c] ?? ""}
                          onChange={(e) =>
                            setPromoChannelUrls((prev) => ({
                              ...prev,
                              [c]: e.target.value,
                            }))
                          }
                          placeholder="이 채널 링크 (비우면 공통 링크)"
                        />
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            <label className={labelCls}>
              날짜
              <input
                required
                type="date"
                name="activity_date"
                className={inputCls}
                defaultValue={editingPromo?.activity_date ?? ""}
              />
            </label>
            <label className={labelCls}>
              횟수
              <input
                name="count"
                type="number"
                min="0"
                defaultValue={editingPromo?.count ?? 1}
                className={inputCls}
              />
            </label>
            <label className={labelCls}>
              {!editingPromo && promoChannels.length > 1 ? "공통 링크" : "링크"}
              <input
                name="url"
                type="url"
                className={inputCls}
                defaultValue={editingPromo?.url ?? ""}
              />
            </label>
            {/* 홍보내용 — 예전 '제목'+'설명' 두 칸을 합친 한 칸입니다(김민정 9/16).
                Enter 로 줄을 바꿔 여러 줄로 쓸 수 있고, 줄바꿈은 목록·출력물까지
                그대로 이어집니다(세부 실적 운영내용과 같은 방식). */}
            <label className={`${labelCls} md:col-span-3`}>
              홍보내용
              <textarea
                required
                name="title"
                rows={4}
                className={inputCls}
                defaultValue={editingPromo?.title ?? ""}
              />
            </label>
            {/* 결과물 — 선택 입력. 비우면 목록·출력물에 "-" 로 표시됩니다. */}
            <label className={`${labelCls} md:col-span-2`}>
              결과물 (선택)
              <input
                name="deliverable"
                className={inputCls}
                placeholder="예: 웹포스터, 활동 사진, 카드뉴스"
                defaultValue={editingPromo?.deliverable ?? ""}
              />
            </label>
            <button
              disabled={pending}
              className={`${btnPrimary} md:col-span-3 md:w-fit`}
            >
              {editingPromo ? "수정 저장" : "저장"}
            </button>
          </form>
          <div className="mt-6 space-y-2">
            {promoPage.rows.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-line p-3 text-sm"
              >
                <div className="min-w-0">
                  {/* 여러 줄 홍보내용은 첫 줄만 — 전체는 [수정] 에서 봅니다. */}
                  <strong className="block truncate" title={r.title}>
                    {promoFirstLine(r.title)}
                  </strong>
                  <p className="mt-1 text-ink-muted">
                    {r.activity_date} · {r.category} · {r.count}회 · 결과물{" "}
                    {r.deliverable?.trim() || "-"} · 작성 {r.author_name}
                  </p>
                </div>
                {(canManage(r) || canDeletePromotion(r)) && (
                  <div className="flex shrink-0 gap-1">
                    {canManage(r) && (
                      <button
                        type="button"
                        className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-navy hover:bg-navy-soft"
                        onClick={() => {
                          setEditingPromo(r);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                      >
                        수정
                      </button>
                    )}
                    {canDeletePromotion(r) && (
                      <button
                        type="button"
                        disabled={pending}
                        className="rounded-lg border border-line px-3 py-1.5 text-xs font-bold text-ink-muted hover:bg-surface"
                        onClick={() => removePromotion(r)}
                      >
                        삭제
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
          <Pager total={promoPage.total} page={promoPage.page} size={promoPage.size} ariaLabel="홍보·대외협력 목록 페이지" />
        </section>
      )}
      {tab === "coinpay" && (
        <CoinPayTab
          year={year}
          month={month}
          periodLabel={periodNames[period]}
          configured={data.coinPayConfigured}
          rows={data.coinPay}
          cumulative={data.coinPayCumulative}
        />
      )}
      {/* 온나 탭은 아직 플레이스홀더입니다(이번 범위 아님).
          ※ 나중에 여기에 실적을 붙일 때, 시설(온나/센터) 판정은 새로 만들지
            말고 lib/rental.ts 의 rentalFacility() 를 쓰세요 — 대관예약 조회
            화면(/hr/facility/rentals)이 쓰는 것과 같은 순수 함수입니다.
            판정 규칙은 space_name 의 '온나' 접두사이고, DB 컬럼이 아니라
            파생값입니다. 규칙이 갈라지면 같은 달 온나 건수가 두 화면에서
            다르게 나옵니다. */}
      {tab === "onna" && (
        // 준비 중인 것은 맞습니다. 다만 "준비 중" 한 줄만 두면 온나 자료가
        //   아예 없는 줄 압니다 — 지금 볼 수 있는 자리를 같이 알려 줍니다.
        <section className={panelCls}>
          <h2 className={sectionTitleCls("navy")}>온나(사직동 자유공간)</h2>
          <p className="mt-3 text-sm font-medium text-ink">
            온나 실적 집계 화면은 준비 중입니다.
          </p>
          <p className="mt-1 text-sm leading-6 text-ink-muted">
            실적을 어떻게 집계할지는 직원 의논 후 정합니다. 그때까지도 온나
            대관·청소년 공간 이용 내역은 [시설관리 › 대관예약]의 온나 탭에서
            그대로 볼 수 있습니다.
          </p>
          <div className="mt-4">
            <Link href="/hr/facility/rentals" className={btnSecondary}>
              대관예약에서 온나 이용 내역 보기
            </Link>
          </div>
        </section>
      )}
      {tab === "trainings" && (
        <StaffTrainingTab
          year={year}
          month={month}
          periodLabel={periodLabel}
          configured={data.staffTrainingConfigured}
          rows={data.staffTrainings}
        />
      )}
      {tab === "report" && (
        // 초록: 집계된 결과물
        <section className={panelToneCls("green")}>
          <h2 className={sectionTitleCls("green")}>{periodLabel} 종합보고서</h2>
          <div className="mt-4 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <p>
              사업 {aggregatedResults.length}개 / 운영 {totals.sessions}회
            </p>
            <p>
              참가 {totals.participants}명 / 연인원 {totals.attendance}명
            </p>
            <p>
              실별 이용 {totals.uses}명 / 청소년 {totals.youth}명
            </p>
            <p>
              청소년 이용률 {youthRate}% / 홍보·협력 {promoTotal}회
            </p>
          </div>
          <p className="mt-3 text-xs leading-5 text-ink-muted">
            화면과 다운로드 문서 모두 선택한 기간의 누적값으로 생성됩니다.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <a
              className={btnPrimary}
              href={`/business-results/export/word?year=${year}&startMonth=${startMonth}&endMonth=${endMonth}&label=${encodeURIComponent(periodNames[period])}`}
            >
              Word 결과보고서
            </a>
            <a
              className={btnPrimary}
              href={`/business-results/export/excel?year=${year}&startMonth=${startMonth}&endMonth=${endMonth}&label=${encodeURIComponent(periodNames[period])}`}
            >
              Excel 결과보고서
            </a>
          </div>
        </section>
      )}
    </div>
  );
}
