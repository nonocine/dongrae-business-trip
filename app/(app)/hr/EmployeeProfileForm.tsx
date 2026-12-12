"use client";

import { useUrlTab } from "@/app/components/UrlTabs";
import CardAwardsTab from "@/app/(app)/hr/CardAwardsTab";
import IssuedDocsSection from "@/app/(app)/hr/IssuedDocsSection";
import RrnReveal from "@/app/(app)/hr/RrnReveal";
import DisciplineSummaryPanel from "@/app/(app)/hr/discipline/DisciplineSummaryPanel";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import {
  saveEmployeeProfile,
  deleteEmployeeProfile,
  getEmployeePhotoUrl,
  listEmployeeDocuments,
  uploadEmployeeDocument,
  deleteEmployeeDocument,
  getEmployeeDocumentUrl,
  saveEmployeeAuthLevel,
  saveEmploymentStatus,
  getEmployeeRoles,
  setEmployeeRoles,
} from "@/app/(app)/hr/actions";
import {
  AUTH_LEVELS,
  AUTH_LEVEL_LABELS,
  normalizeAuthLevel,
} from "@/lib/authLevels";
import {
  parseResidentNumber,
  normalizeEducationList,
  normalizeFamilyList,
  normalizeLicenseList,
  normalizeCareerList,
  normalizeTrainingList,
  normalizeAppointmentList,
  type Driver,
  type EmployeeProfile,
  type EmployeeEducation,
  type EmployeeFamily,
  type EmployeeLicense,
  type EmployeeCareer,
  type EmployeeTraining,
  type EmployeeAppointment,
} from "@/lib/supabase";
import {
  ProfileTabs,
  PROFILE_TABS,
  EducationTab,
  FamilyTab,
  LicenseTab,
  CareerTab,
  TrainingTab,
  AppointmentTab,
  EmployeeDocumentsSection,
  EmployeeRolesSection,
  type ProfileTabKey,
} from "@/app/(app)/hr/ProfileFormParts";
import CurrentAssignment from "@/app/(app)/hr/CurrentAssignment";
import AppointmentReviewPanel from "@/app/(app)/hr/AppointmentReviewPanel";
import { isConfirmedAppointment } from "@/lib/appointments";
import { contractsPath } from "@/lib/contractCore";
import {
  btnPrimary,
  btnDanger,
  badgeSuccess,
  badgeWarning,
  badgeNeutral,
  noticeError,
  noticeSuccess,
} from "@/lib/ui";

// 인사기록카드 양식 — 네이비 굵은 테두리 + #FAFAFA 배경
const formCardCls =
  "rounded-xl border-2 border-hr-border bg-hr-bg p-4 shadow-sm sm:p-5";
const baseInputCls =
  "mt-1 block w-full rounded-md border border-line px-3 py-2 text-sm text-ink-body shadow-sm placeholder:text-ink-hint focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy";
const labelCls = "block text-xs font-bold text-navy";

// "1984-02-24" → "1984년 2월 24일"
function formatBirthDate(d: string): string {
  const [y, m, day] = d.split("-");
  return `${Number(y)}년 ${Number(m)}월 ${Number(day)}일`;
}

// 작성일 표기 — updated_at 우선, 없으면 created_at, 프로필 없으면 "신규"
function formatDocDate(profile: EmployeeProfile | null): string {
  if (!profile) return "신규";
  const d = profile.updated_at ?? profile.created_at;
  if (!d) return "—";
  return d.slice(0, 10).replaceAll("-", ".");
}

const PROFILE_TAB_KEYS: readonly ProfileTabKey[] = PROFILE_TABS.map((t) => t.key);

export default function EmployeeProfileForm({
  driver,
  profile,
  canManageAuth,
  canGrantPersonnel,
  knownDepartments,
  today,
  onDeleted,
  viewOnly = false,
  canRevealRrn = false,
}: {
  // [주민번호 보기] — M0·hr 직무만(서버 revealEmployeeRrn 이 다시 확인).
  canRevealRrn?: boolean;
  // hr 직무 열람 전용 — 모든 칸 읽기 전용, 저장·삭제·첨부서류·사진·발령 처리 숨김(서버도 records 만 허용).
  viewOnly?: boolean;
  knownDepartments?: string[];
  // KST 오늘 "YYYY-MM-DD" — 현재 소속 판정 기준(서버 계산).
  today: string;
  driver: Driver;
  profile: EmployeeProfile | null;
  // 권한등급(auth_level) 변경 가능 여부 — 관장(최고권한)만 true.
  canManageAuth: boolean;
  canGrantPersonnel: boolean; // '인사 파일 열람' 직무 칸 — 관장(·master)에게만
  onDeleted: () => void;
}) {
  const cardLocked = profile?.is_locked === true;
  const locked = cardLocked || viewOnly;

  // 카드 항목 탭 = 주소 &section= (화면 탭 정리 2단계). '확인할 일'의
  //   /hr?tab=records&driver=…&section=appointment 가 그 탭으로 바로 엽니다.
  //   직원을 바꾸면 HrDashboard 가 section 을 지웁니다(기본정보부터).
  const { value: tab, select: setTab } = useUrlTab<ProfileTabKey>({
    keys: PROFILE_TAB_KEYS,
    defaultKey: "basic",
    param: "section",
  });
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [deletePending, deleteTransition] = useTransition();

  // 권한등급(auth_level) — 본 폼 저장과 독립적으로 별도 저장(관장만).
  const [authLevel, setAuthLevel] = useState<string>(
    () => normalizeAuthLevel(profile?.auth_level) ?? ""
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [authOk, setAuthOk] = useState<string | null>(null);
  const [authPending, authTransition] = useTransition();

  function handleAuthSave() {
    setAuthError(null);
    setAuthOk(null);
    authTransition(async () => {
      const res = await saveEmployeeAuthLevel(driver.id, authLevel);
      if (res.ok) setAuthOk("권한등급이 저장되었습니다.");
      else setAuthError(res.message);
    });
  }

  // 재직 상태(employment_status/resignation_date) — 급여·증명서 기준. M0만 변경.
  //   본 폼 저장과 독립적으로 별도 저장(권한등급 패턴과 동일).
  const [empStatus, setEmpStatus] = useState<"active" | "resigned">(
    () => profile?.employment_status ?? "active"
  );
  const [resignDate, setResignDate] = useState<string>(
    () => profile?.resignation_date ?? ""
  );
  const [empError, setEmpError] = useState<string | null>(null);
  const [empOk, setEmpOk] = useState<string | null>(null);
  const [empPending, empTransition] = useTransition();

  function handleEmpSave() {
    setEmpError(null);
    setEmpOk(null);
    empTransition(async () => {
      const res = await saveEmploymentStatus(
        driver.id,
        empStatus,
        empStatus === "resigned" ? resignDate : null
      );
      if (res.ok) setEmpOk("재직 상태가 저장되었습니다.");
      else setEmpError(res.message);
    });
  }

  // 담당 직무 — 마운트 시 로드(null=로딩중). 저장은 M0만(canManageAuth).
  const [roles, setRoles] = useState<string[] | null>(null);
  useEffect(() => {
    // 열람 전용(hr 직무)은 직무 목록을 받지 않습니다(인사 파일 영역 — 서버도 records 만).
    if (viewOnly) return;
    let alive = true;
    getEmployeeRoles(driver.id).then((r) => {
      if (alive) setRoles(r);
    });
    return () => {
      alive = false;
    };
  }, [driver.id, viewOnly]);

  // 첨부서류 — HR 서버액션을 콜백으로 주입.
  const onDocList = useCallback(() => listEmployeeDocuments(driver.id), [driver.id]);
  const onDocUpload = (docKey: string, file: File, replaceId: string | null) => {
    const fd = new FormData();
    fd.set("driver_id", driver.id);
    fd.set("doc_key", docKey);
    fd.set("file", file);
    if (replaceId) fd.set("replace_id", replaceId);
    return uploadEmployeeDocument(fd);
  };
  const onDocDelete = (fileId: string) =>
    deleteEmployeeDocument(driver.id, fileId);
  const onDocOpen = (fileId: string, download: boolean) =>
    getEmployeeDocumentUrl(driver.id, fileId, download);

  // 주민번호는 제어 입력 — 입력 즉시 생년월일·성별을 재계산합니다.
  //   화면에는 앞 7자리만 보이고, 칸은 '바꿀 때만' 새 13자리를 입력합니다(빈칸 = 그대로).
  const [rrn, setRrn] = useState("");
  const parsed = useMemo(() => parseResidentNumber(rrn), [rrn]);
  const rrnFilled = rrn.trim().length > 0;

  // 재직 중 여부 — 첫 로드 시 leave_date 없으면 재직 중.
  const [employed, setEmployed] = useState(!profile?.leave_date);
  const [education, setEducation] = useState<EmployeeEducation[]>(() =>
    normalizeEducationList(profile?.education ?? [])
  );
  const [family, setFamily] = useState<EmployeeFamily[]>(() =>
    normalizeFamilyList(profile?.family ?? [])
  );
  const [licenses, setLicenses] = useState<EmployeeLicense[]>(() =>
    normalizeLicenseList(profile?.licenses ?? [])
  );
  const [careers, setCareers] = useState<EmployeeCareer[]>(() =>
    normalizeCareerList(profile?.career ?? [])
  );
  const [trainings, setTrainings] = useState<EmployeeTraining[]>(() =>
    normalizeTrainingList(profile?.trainings ?? [])
  );
  // 인사발령 — 폼(AppointmentTab)은 확정된 발령만 편집합니다. 직원이 올린 대기·반려
  //   건은 AppointmentReviewPanel 에서 확정·반려만(서버 저장도 DB 대기 건을 살림).
  //   apptBase = 마지막으로 서버와 맞춘 확정 목록 — 저장 안 한 변경(dirty) 판정용.
  const [allAppointments] = useState<EmployeeAppointment[]>(() =>
    normalizeAppointmentList(profile?.appointments ?? [])
  );
  const [appointments, setAppointments] = useState<EmployeeAppointment[]>(() =>
    allAppointments.filter(isConfirmedAppointment)
  );
  const [apptBase, setApptBase] = useState(appointments);
  const [apptReview, setApptReview] = useState<EmployeeAppointment[]>(() =>
    allAppointments.filter((a) => !isConfirmedAppointment(a))
  );
  const apptDirty = JSON.stringify(appointments) !== JSON.stringify(apptBase);
  function applyAppointments(all: EmployeeAppointment[]) {
    const confirmed = all.filter(isConfirmedAppointment);
    setAppointments(confirmed);
    setApptBase(confirmed);
    setApptReview(all.filter((a) => !isConfirmedAppointment(a)));
  }

  // 증명사진 — 마운트 시 1시간 임시 URL 조회 (관장은 조회만)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  const fieldCls = locked
    ? `${baseInputCls} cursor-not-allowed bg-surface text-ink-muted`
    : `${baseInputCls} bg-card`;
  const leaveCls =
    locked || employed
      ? `${baseInputCls} cursor-not-allowed bg-surface text-ink-muted`
      : `${baseInputCls} bg-card`;

  useEffect(() => {
    // 열람 전용은 사진(인사 파일)을 받지 않습니다.
    if (viewOnly) return;
    let alive = true;
    getEmployeePhotoUrl(driver.id).then((url) => {
      if (alive) setPhotoUrl(url);
    });
    return () => {
      alive = false;
    };
  }, [driver.id, viewOnly]);

  return (
    <div className="space-y-4">
      {viewOnly && (
        <div className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink-muted">
          👁 열람 전용(인사 담당) — 수정·삭제·첨부서류·증명사진·인사발령 처리는 인사 파일 열람 권한자만 할 수 있습니다.
        </div>
      )}
      {cardLocked && (
        <div className="rounded-xl border border-warning bg-warning-soft px-4 py-3 text-sm text-warning">
          🔒 잠긴 인사기록카드입니다. 수정하려면 먼저 잠금을 해제해야 합니다.
          (잠금 해제 기능은 다음 단계에서 제공됩니다.)
        </div>
      )}

      <section className={formCardCls}>
        {/* 양식 배너 */}
        <div className="flex items-end justify-between border-b-2 border-hr-border pb-3">
          <h3 className="text-base font-bold tracking-[0.35em] text-navy sm:text-lg">
            인사기록카드
          </h3>
          <span className="shrink-0 pb-0.5 text-xs text-ink-muted">
            작성일 {formatDocDate(profile)}
          </span>
        </div>

        {/* 직원명 + 상태 */}
        <div className="mt-3 flex items-center justify-between">
          <h4 className="text-sm font-bold text-ink">
            {driver.name}
            {driver.rank && (
              <span className="ml-1.5 text-xs font-normal text-ink-muted">
                {driver.rank}
              </span>
            )}
          </h4>
          <span
            className={
              locked ? badgeWarning : profile ? badgeSuccess : badgeNeutral
            }
          >
            {locked ? "🔒 잠김" : profile ? "입력됨" : "미입력"}
          </span>
        </div>
        {/* 현재 소속 — 저장된 인사발령 이력에서 계산(lib/appointments). */}
        <CurrentAssignment
          appointments={profile?.appointments}
          today={today}
          variant="card"
        />

        <div className="mt-3">
          <ProfileTabs current={tab} onChange={setTab} />
        </div>

        <form
          action={(formData) => {
            setError(null);
            setOk(null);
            startTransition(async () => {
              try {
                await saveEmployeeProfile(formData);
                setApptBase(appointments);
                setOk("저장되었습니다.");
              } catch (e) {
                setError(
                  e instanceof Error
                    ? e.message
                    : "저장 중 오류가 발생했습니다."
                );
              }
            });
          }}
          className="mt-4 space-y-3"
        >
          <input type="hidden" name="driver_id" value={driver.id} />
          <input
            type="hidden"
            name="education"
            value={JSON.stringify(education)}
          />
          <input type="hidden" name="family" value={JSON.stringify(family)} />
          <input
            type="hidden"
            name="licenses"
            value={JSON.stringify(licenses)}
          />
          <input type="hidden" name="career" value={JSON.stringify(careers)} />
          <input
            type="hidden"
            name="trainings"
            value={JSON.stringify(trainings)}
          />
          <input
            type="hidden"
            name="appointments"
            value={JSON.stringify(appointments)}
          />

          {/* 기본정보 탭 */}
          <div className={tab === "basic" ? "" : "hidden"}>
            {/* 증명사진 (관장 조회 — 읽기 전용) */}
            <div className="mb-4">
              <div className="h-32 w-24 overflow-hidden rounded-md border border-line bg-card">
                {photoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoUrl}
                    alt="증명사진"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-3xl text-ink-hint">
                    👤
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>한자명</label>
                <input
                  name="name_chinese"
                  type="text"
                  defaultValue={profile?.name_chinese ?? ""}
                  placeholder="洪吉童"
                  readOnly={locked}
                  className={fieldCls}
                />
              </div>

              <div>
                <label className={labelCls}>주민등록번호</label>
                <RrnReveal
                  driverId={driver.id}
                  mask={profile?.resident_number_mask ?? null}
                  canReveal={canRevealRrn}
                />
                <input
                  name="resident_number"
                  type="text"
                  value={rrn}
                  onChange={(e) => setRrn(e.target.value)}
                  placeholder={
                    profile?.resident_number_mask
                      ? "바꿀 때만 13자리 입력"
                      : "000000-0000000"
                  }
                  readOnly={locked}
                  autoComplete="off"
                  className={`${fieldCls} font-mono`}
                />
                {rrnFilled &&
                  (parsed ? (
                    <p className="mt-1 text-xs text-success">
                      → 생년월일:{" "}
                      {parsed.birthDate
                        ? formatBirthDate(parsed.birthDate)
                        : "-"}{" "}
                      / 성별: {parsed.gender ?? "-"}
                    </p>
                  ) : (
                    <p className="mt-1 text-xs text-stamp">
                      → 형식이 올바르지 않습니다
                    </p>
                  ))}
                <p className="mt-1 text-[11px] text-ink-hint">
                  생년월일·성별은 주민등록번호에서 자동 계산됩니다. 외국인 등은
                  비워두세요. 비워 두면 등록된 번호가 그대로 유지됩니다.
                </p>
              </div>

              <div className="sm:col-span-2">
                <label className={labelCls}>주소</label>
                <input
                  name="address"
                  type="text"
                  defaultValue={profile?.address ?? ""}
                  placeholder="부산광역시 동래구 …"
                  readOnly={locked}
                  className={fieldCls}
                />
              </div>

              <div>
                <label className={labelCls}>이메일</label>
                <input
                  name="email"
                  type="email"
                  defaultValue={profile?.email ?? ""}
                  placeholder="name@example.com"
                  readOnly={locked}
                  className={fieldCls}
                />
              </div>
              <div>
                <label className={labelCls}>전화번호</label>
                <input
                  name="phone"
                  type="tel"
                  defaultValue={profile?.phone ?? ""}
                  placeholder="010-0000-0000"
                  readOnly={locked}
                  className={fieldCls}
                />
              </div>

              <div>
                <label className={labelCls}>입사일</label>
                <input
                  name="join_date"
                  type="date"
                  defaultValue={profile?.join_date ?? ""}
                  readOnly={locked}
                  className={fieldCls}
                />
              </div>
              <div>
                <label className={labelCls}>퇴사일</label>
                <label className="mt-1 flex items-center gap-1.5 text-sm text-ink-body">
                  <input
                    type="checkbox"
                    name="employed"
                    checked={employed}
                    onChange={(e) => setEmployed(e.target.checked)}
                    disabled={locked}
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  재직 중
                </label>
                <input
                  name="leave_date"
                  type="date"
                  defaultValue={profile?.leave_date ?? ""}
                  disabled={employed || locked}
                  className={leaveCls}
                />
              </div>

              <div className="sm:col-span-2">
                <label className={labelCls}>병역 (선택)</label>
                <input
                  name="military_service"
                  type="text"
                  defaultValue={profile?.military_service ?? ""}
                  placeholder="예: 육군 병장 만기전역 / 해당없음"
                  readOnly={locked}
                  className={fieldCls}
                />
              </div>
            </div>

            {/* 권한등급(auth_level) — 직급과 별개의 ERP 호환 시스템 권한. 관장만 변경. */}
            <div className="mt-4 rounded-lg border border-line bg-card p-3">
              <div className="flex items-center justify-between">
                <label className={labelCls}>권한등급 (시스템 권한)</label>
                {!canManageAuth && (
                  <span className="text-[11px] text-ink-hint">
                    관장만 변경 가능
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-ink-hint">
                직급(팀장·팀원)과 별개의 시스템 권한입니다. ERP 와 동일
                코드(M0/M1/M3)를 사용합니다.
              </p>
              <div className="mt-2 flex items-center gap-2">
                <select
                  value={authLevel}
                  onChange={(e) => setAuthLevel(e.target.value)}
                  disabled={!canManageAuth}
                  className={`!mt-0 max-w-xs ${
                    canManageAuth
                      ? `${baseInputCls} bg-card`
                      : `${baseInputCls} cursor-not-allowed bg-surface text-ink-muted`
                  }`}
                >
                  <option value="">미지정</option>
                  {AUTH_LEVELS.map((lv) => (
                    <option key={lv} value={lv}>
                      {AUTH_LEVEL_LABELS[lv]}
                    </option>
                  ))}
                </select>
                {canManageAuth && (
                  <button
                    type="button"
                    onClick={handleAuthSave}
                    disabled={authPending}
                    className="shrink-0 rounded-lg border border-navy bg-card px-3 py-2 text-xs font-semibold text-navy hover:bg-navy-soft disabled:opacity-60"
                  >
                    {authPending ? "저장 중…" : "권한 저장"}
                  </button>
                )}
              </div>
              {authError && (
                <p className="mt-1 text-xs text-stamp">{authError}</p>
              )}
              {authOk && <p className="mt-1 text-xs text-success">{authOk}</p>}
            </div>

            {/* 재직 상태 — 급여·증명서 기준(레거시 퇴사일과 별개). 관장·부장만 변경. */}
            <div className="mt-4 rounded-lg border border-line bg-card p-3">
              <div className="flex items-center justify-between">
                <label className={labelCls}>재직 상태</label>
                {!canManageAuth ? (
                  <span
                    className={
                      empStatus === "resigned" ? badgeWarning : badgeSuccess
                    }
                  >
                    {empStatus === "resigned" ? "퇴사" : "재직"}
                  </span>
                ) : (
                  <span className="text-[11px] text-ink-hint">
                    관장·부장만 변경 가능
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-ink-hint">
                급여·증명서 발급의 기준이 되는 재직 상태입니다. 퇴사 처리해도
                인사기록은 삭제되지 않고 보존됩니다.
              </p>
              {canManageAuth ? (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <select
                    value={empStatus}
                    onChange={(e) =>
                      setEmpStatus(e.target.value as "active" | "resigned")
                    }
                    className={`!mt-0 max-w-[140px] ${baseInputCls} bg-card`}
                  >
                    <option value="active">재직</option>
                    <option value="resigned">퇴사</option>
                  </select>
                  {empStatus === "resigned" && (
                    <div>
                      <label className="block text-[11px] font-bold text-navy">
                        퇴사일
                      </label>
                      <input
                        type="date"
                        value={resignDate}
                        onChange={(e) => setResignDate(e.target.value)}
                        className={`!mt-0.5 max-w-[170px] ${baseInputCls} bg-card`}
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={handleEmpSave}
                    disabled={empPending}
                    className="shrink-0 rounded-lg border border-navy bg-card px-3 py-2 text-xs font-semibold text-navy hover:bg-navy-soft disabled:opacity-60"
                  >
                    {empPending ? "저장 중…" : "상태 저장"}
                  </button>
                </div>
              ) : (
                empStatus === "resigned" &&
                resignDate && (
                  <p className="mt-2 text-xs text-ink-muted">
                    퇴사일: {resignDate}
                  </p>
                )
              )}
              {empError && <p className="mt-1 text-xs text-stamp">{empError}</p>}
              {empOk && <p className="mt-1 text-xs text-success">{empOk}</p>}
            </div>

            {/* 담당 직무 — M0만 편집, 그 외 읽기전용 */}
            {roles !== null && (
              <EmployeeRolesSection
                initialRoles={roles}
                readOnly={!canManageAuth}
                showChiefOnly={canGrantPersonnel}
                onSave={
                  canManageAuth
                    ? (keys) => setEmployeeRoles(driver.id, keys)
                    : undefined
                }
              />
            )}
          </div>

          {/* 학력 탭 */}
          <div className={tab === "education" ? "" : "hidden"}>
            <EducationTab
              education={education}
              onChange={setEducation}
              readOnly={locked}
            />
          </div>

          {/* 가족 탭 */}
          <div className={tab === "family" ? "" : "hidden"}>
            <FamilyTab family={family} onChange={setFamily} readOnly={locked} />
          </div>

          {/* 자격증 탭 */}
          <div className={tab === "license" ? "" : "hidden"}>
            <LicenseTab
              licenses={licenses}
              onChange={setLicenses}
              readOnly={locked}
            />
          </div>

          {/* 경력 탭 */}
          <div className={tab === "career" ? "" : "hidden"}>
            <CareerTab
              careers={careers}
              onChange={setCareers}
              readOnly={locked}
            />
          </div>

          {/* 수상 탭 */}
          <div className={tab === "award" ? "" : "hidden"}>
            {/* 2026-10 — 옛 '수상'(employee_profiles.awards) 대신 hr_awards. 열람 범위는 서버가 정함. */}
            <CardAwardsTab driverId={driver.id} />
          </div>

          {/* 교육이수 탭 */}
          <div className={tab === "training" ? "" : "hidden"}>
            <TrainingTab
              trainings={trainings}
              onChange={setTrainings}
              readOnly={locked}
            />
          </div>

          {/* 인사발령 탭 */}
          <div className={`space-y-3 ${tab === "appointment" ? "" : "hidden"}`}>
            {!viewOnly && (
              <AppointmentReviewPanel
                driverId={driver.id}
                items={apptReview}
                confirmed={appointments}
                dirty={apptDirty}
                onApplied={applyAppointments}
              />
            )}
            <AppointmentTab
              appointments={appointments}
              onChange={setAppointments}
              readOnly={locked}
              knownDepartments={knownDepartments}
            />
          </div>

          {/* 첨부서류 탭 */}
          <div className={tab === "documents" ? "" : "hidden"}>
            {viewOnly ? (
              <p className="rounded-lg border border-dashed border-line bg-surface py-8 text-center text-sm text-ink-muted">
                첨부서류는 인사 파일 열람 권한자만 볼 수 있습니다.
              </p>
            ) : (
            <EmployeeDocumentsSection
              readOnly={locked}
              contractHref={contractsPath({ tab: "employment", driverId: driver.id })}
              onList={onDocList}
              onUpload={onDocUpload}
              onDelete={onDocDelete}
              onOpen={onDocOpen}
            />
            )}
            {profile && <IssuedDocsSection driverId={driver.id} />}
          </div>

          {error && <p className={noticeError}>{error}</p>}
          {ok && <p className={noticeSuccess}>{ok}</p>}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {!locked && (
              <button
                type="submit"
                disabled={pending}
                className={`${btnPrimary} w-full sm:w-auto sm:px-6`}
              >
                {pending ? "저장 중…" : "저장"}
              </button>
            )}

            {profile && !viewOnly && (
              <button
                type="button"
                disabled={deletePending || locked}
                onClick={() => {
                  if (locked) return;
                  if (
                    !confirm(
                      `${driver.name}님의 인사기록카드를 삭제할까요?\n복구할 수 없습니다.`
                    )
                  )
                    return;
                  setError(null);
                  setOk(null);
                  deleteTransition(async () => {
                    try {
                      await deleteEmployeeProfile(driver.id);
                      onDeleted();
                    } catch (e) {
                      setError(
                        e instanceof Error
                          ? e.message
                          : "삭제 중 오류가 발생했습니다."
                      );
                    }
                  });
                }}
                className={`${btnDanger} w-full sm:w-auto sm:px-6`}
              >
                {deletePending ? "삭제 중…" : "삭제"}
              </button>
            )}
          </div>

          {cardLocked && !viewOnly && profile && (
            <p className="text-xs text-ink-muted">
              🔒 잠금 상태에서는 삭제할 수 없습니다.
            </p>
          )}
        </form>
      </section>

      {/* 상벌 — 관장·부장(M0)에게만. 인사 담당(hr 직무)은 이 구역을 받지 않습니다. */}
      {canManageAuth && <DisciplineSummaryPanel driverId={driver.id} />}
    </div>
  );
}
