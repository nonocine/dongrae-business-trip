"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  EDUCATION_DEGREES,
  FAMILY_RELATIONS,
  APPOINTMENT_TYPES,
  departmentOptions,
  type EmployeeEducation,
  type EmployeeFamily,
  type EmployeeLicense,
  type EmployeeCareer,
  type EmployeeAward,
  type EmployeeTraining,
  type EmployeeAppointment,
} from "@/lib/supabase";
import {
  EMPLOYEE_DOC_MAX_BYTES,
  EMPLOYEE_DOC_SLOTS,
  type EmployeeDocFile,
  type EmployeeDocFiles,
  type EmployeeDocItem,
} from "@/lib/employeeDocs";
import { EMPLOYEE_ROLES } from "@/lib/employeeRoles";
import Tabs from "@/app/components/Tabs";

// 서버액션 결과(공통) — { ok } 판별 유니온.
type ActionResult = { ok: true } | { ok: false; message: string };

// =====================================================================
// 인사기록카드 탭 (편집 화면)
// =====================================================================
export type ProfileTabKey =
  | "basic"
  | "education"
  | "family"
  | "license"
  | "career"
  | "award"
  | "training"
  | "appointment"
  | "documents";

export const PROFILE_TABS: { key: ProfileTabKey; label: string }[] = [
  { key: "basic", label: "기본정보" },
  { key: "education", label: "학력" },
  { key: "family", label: "가족" },
  { key: "license", label: "자격증" },
  { key: "career", label: "경력" },
  { key: "award", label: "수상·포상" },
  { key: "training", label: "교육이수" },
  { key: "appointment", label: "인사발령" },
  { key: "documents", label: "첨부서류" },
];

export function ProfileTabs({
  current,
  onChange,
}: {
  current: ProfileTabKey;
  onChange: (t: ProfileTabKey) => void;
}) {
  // 카드 안의 섹션 전환 — 인사 관리(상위 탭) 아래에 놓이므로 하위(segment) 탭입니다.
  return (
    <Tabs
      variant="segment"
      ariaLabel="인사기록카드 항목"
      value={current}
      onChange={onChange}
      items={PROFILE_TABS}
    />
  );
}

// 아직 구현되지 않은 탭의 안내 카드
export function PlaceholderTab({ title }: { title: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-surface py-16 text-center">
      <div aria-hidden className="text-4xl text-ink-hint">
        🗂
      </div>
      <p className="text-sm font-medium text-ink-muted">{title}</p>
      <p className="text-xs text-ink-hint">다음 단계에서 제공될 예정입니다.</p>
    </div>
  );
}

// =====================================================================
// 동적 폼 공통 스타일/부품
// =====================================================================
const subInputBase =
  "block w-full rounded-md border border-line px-2.5 py-1.5 text-sm text-ink-body shadow-sm placeholder:text-ink-hint focus:border-navy focus:outline-none focus:ring-1 focus:ring-navy";
const subLabelCls = "text-xs font-medium text-ink-muted";

// 겉모양 — 기본 "admin"(인사기록카드·관리 화면, 지금 모양 그대로).
//   지원자 지원서 화면(app/recruitment/[slug]/apply)만 <ProfileFormSkin.Provider value="applicant">
//   로 감싸 큰 입력칸·회색 면 카드로 바꿉니다(2026-12). 동작·데이터는 같습니다.
export type ProfileFormSkinName = "admin" | "applicant";
export const ProfileFormSkin = createContext<ProfileFormSkinName>("admin");

// 지원자 모양 — 늘 1px #D1D6DB 테두리 + #F9FAFB 바탕, 누르면 2px #1B64DA + 흰 바탕(지원서 화면 입력칸과 같음).
const applicantInputBase =
  "block min-h-14 w-full rounded-[14px] border border-[#D1D6DB] bg-[#F9FAFB] px-4 py-3 text-[17px] text-[#191F28] outline-none transition placeholder:text-[#8B95A1] focus:border-[#1B64DA] focus:bg-white focus:ring-1 focus:ring-[#1B64DA]";

function fieldClsOf(readOnly: boolean, skin: ProfileFormSkinName = "admin"): string {
  if (skin === "applicant")
    return readOnly
      ? `${applicantInputBase} text-[#4E5968] focus:border-[#D1D6DB] focus:bg-[#F9FAFB] focus:ring-0`
      : applicantInputBase;
  return readOnly
    ? `${subInputBase} cursor-not-allowed bg-surface text-ink-muted`
    : `${subInputBase} bg-card`;
}

function subLabelClsOf(skin: ProfileFormSkinName): string {
  return skin === "applicant" ? "mb-2 block text-sm font-medium text-[#4E5968]" : subLabelCls;
}

// 동적 폼 카드 한 칸 (추가 버튼 / 빈 상태 / 항목 카드 머리)
function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  const skin = useContext(ProfileFormSkin);
  if (skin === "applicant")
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl bg-[#E8F1FF] px-3.5 text-sm font-bold text-[#1B64DA]"
      >
        + {label}
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 rounded-md border border-navy bg-card px-2.5 py-1 text-xs font-semibold text-navy hover:bg-navy-soft"
    >
      ＋ {label}
    </button>
  );
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  const skin = useContext(ProfileFormSkin);
  if (skin === "applicant")
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-9 items-center rounded-lg bg-[#F2F4F6] px-3 text-sm font-medium text-[#4E5968]"
      >
        삭제
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-stamp bg-card px-2 py-0.5 text-xs font-medium text-stamp hover:bg-stamp-soft"
    >
      🗑 삭제
    </button>
  );
}

function EmptyHint({ text }: { text: string }) {
  const skin = useContext(ProfileFormSkin);
  if (skin === "applicant")
    return (
      <p className="rounded-[20px] bg-[#F9FAFB] px-4 py-8 text-center text-[15px] text-[#6B7684]">{text}</p>
    );
  return (
    <p className="rounded-md border border-dashed border-line bg-surface px-3 py-6 text-center text-xs text-ink-hint">
      {text}
    </p>
  );
}

// 항목 카드 래퍼
function ItemCard({
  index,
  label,
  readOnly,
  onRemove,
  children,
}: {
  index: number;
  label: string;
  readOnly: boolean;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const skin = useContext(ProfileFormSkin);
  if (skin === "applicant")
    return (
      <li className="rounded-[20px] bg-[#F9FAFB] p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[15px] font-bold text-[#191F28]">
            {label} {index + 1}
          </span>
          {!readOnly && <RemoveButton onClick={onRemove} />}
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4">{children}</div>
      </li>
    );
  return (
    <li className="rounded-lg border border-line bg-hr-bg p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-navy">
          {label} {index + 1}
        </span>
        {!readOnly && <RemoveButton onClick={onRemove} />}
      </div>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {children}
      </div>
    </li>
  );
}

// =====================================================================
// 학력
// =====================================================================
function emptyEducation(): EmployeeEducation {
  return {
    school: "",
    major: "",
    degree: "졸업",
    enter_date: "",
    graduate_date: "",
    note: "",
  };
}

export function EducationTab({
  education,
  onChange,
  readOnly,
}: {
  education: EmployeeEducation[];
  onChange: (next: EmployeeEducation[]) => void;
  readOnly: boolean;
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  function update(idx: number, patch: Partial<EmployeeEducation>) {
    onChange(education.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          학력 사항을 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="학력 추가"
            onClick={() => onChange([...education, emptyEducation()])}
          />
        )}
      </div>

      {education.length === 0 ? (
        <EmptyHint text="등록된 학력이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {education.map((edu, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="학력"
              readOnly={readOnly}
              onRemove={() => onChange(education.filter((_, i) => i !== idx))}
            >
              <div>
                <label className={subLabelClsOf(skin)}>학교명</label>
                <input
                  type="text"
                  value={edu.school}
                  onChange={(e) => update(idx, { school: e.target.value })}
                  readOnly={readOnly}
                  placeholder="○○대학교"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>전공 (선택)</label>
                <input
                  type="text"
                  value={edu.major}
                  onChange={(e) => update(idx, { major: e.target.value })}
                  readOnly={readOnly}
                  placeholder="○○학과"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>구분</label>
                <select
                  value={edu.degree}
                  onChange={(e) =>
                    update(idx, {
                      degree: e.target.value as EmployeeEducation["degree"],
                    })
                  }
                  disabled={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                >
                  {EDUCATION_DEGREES.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={subLabelClsOf(skin)}>입학</label>
                  <input
                    type="month"
                    value={edu.enter_date}
                    onChange={(e) =>
                      update(idx, { enter_date: e.target.value })
                    }
                    readOnly={readOnly}
                    className={`mt-0.5 ${fieldCls}`}
                  />
                </div>
                <div>
                  <label className={subLabelClsOf(skin)}>졸업</label>
                  <input
                    type="month"
                    value={edu.graduate_date}
                    onChange={(e) =>
                      update(idx, { graduate_date: e.target.value })
                    }
                    readOnly={readOnly}
                    className={`mt-0.5 ${fieldCls}`}
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className={subLabelClsOf(skin)}>비고 (선택)</label>
                <input
                  type="text"
                  value={edu.note}
                  onChange={(e) => update(idx, { note: e.target.value })}
                  readOnly={readOnly}
                  placeholder="장학생 · 우수상 등"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// =====================================================================
// 가족
// =====================================================================
function emptyFamily(): EmployeeFamily {
  return {
    relation: "자녀",
    name: "",
    birth_date: "",
    occupation: "",
    cohabit: false,
    note: "",
  };
}

export function FamilyTab({
  family,
  onChange,
  readOnly,
}: {
  family: EmployeeFamily[];
  onChange: (next: EmployeeFamily[]) => void;
  readOnly: boolean;
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  function update(idx: number, patch: Partial<EmployeeFamily>) {
    onChange(family.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          가족 사항을 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="가족 추가"
            onClick={() => onChange([...family, emptyFamily()])}
          />
        )}
      </div>

      {family.length === 0 ? (
        <EmptyHint text="등록된 가족이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {family.map((fam, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="가족"
              readOnly={readOnly}
              onRemove={() => onChange(family.filter((_, i) => i !== idx))}
            >
              <div>
                <label className={subLabelClsOf(skin)}>관계</label>
                <select
                  value={fam.relation}
                  onChange={(e) =>
                    update(idx, {
                      relation: e.target.value as EmployeeFamily["relation"],
                    })
                  }
                  disabled={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                >
                  {FAMILY_RELATIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>이름</label>
                <input
                  type="text"
                  value={fam.name}
                  onChange={(e) => update(idx, { name: e.target.value })}
                  readOnly={readOnly}
                  placeholder="홍길동"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>생년월일</label>
                <input
                  type="date"
                  value={fam.birth_date}
                  onChange={(e) => update(idx, { birth_date: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>직업 (선택)</label>
                <input
                  type="text"
                  value={fam.occupation}
                  onChange={(e) => update(idx, { occupation: e.target.value })}
                  readOnly={readOnly}
                  placeholder="회사원 · 학생 등"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="flex items-center gap-1.5 text-sm text-ink-body">
                  <input
                    type="checkbox"
                    checked={fam.cohabit}
                    onChange={(e) => update(idx, { cohabit: e.target.checked })}
                    disabled={readOnly}
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  동거 중
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className={subLabelClsOf(skin)}>비고 (선택)</label>
                <input
                  type="text"
                  value={fam.note}
                  onChange={(e) => update(idx, { note: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// =====================================================================
// 자격증
// =====================================================================
function emptyLicense(): EmployeeLicense {
  return {
    name: "",
    issuer: "",
    acquired_date: "",
    registration_number: "",
    note: "",
  };
}

export function LicenseTab({
  licenses,
  onChange,
  readOnly,
}: {
  licenses: EmployeeLicense[];
  onChange: (next: EmployeeLicense[]) => void;
  readOnly: boolean;
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  function update(idx: number, patch: Partial<EmployeeLicense>) {
    onChange(licenses.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          자격증·면허를 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="자격증 추가"
            onClick={() => onChange([...licenses, emptyLicense()])}
          />
        )}
      </div>

      {licenses.length === 0 ? (
        <EmptyHint text="등록된 자격증이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {licenses.map((lic, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="자격증"
              readOnly={readOnly}
              onRemove={() => onChange(licenses.filter((_, i) => i !== idx))}
            >
              <div>
                <label className={subLabelClsOf(skin)}>자격증명</label>
                <input
                  type="text"
                  value={lic.name}
                  onChange={(e) => update(idx, { name: e.target.value })}
                  readOnly={readOnly}
                  placeholder="청소년지도사 2급"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>발급기관</label>
                <input
                  type="text"
                  value={lic.issuer}
                  onChange={(e) => update(idx, { issuer: e.target.value })}
                  readOnly={readOnly}
                  placeholder="여성가족부"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>취득일</label>
                <input
                  type="date"
                  value={lic.acquired_date}
                  onChange={(e) =>
                    update(idx, { acquired_date: e.target.value })
                  }
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>등록번호 (선택)</label>
                <input
                  type="text"
                  value={lic.registration_number}
                  onChange={(e) =>
                    update(idx, { registration_number: e.target.value })
                  }
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={subLabelClsOf(skin)}>비고 (선택)</label>
                <input
                  type="text"
                  value={lic.note}
                  onChange={(e) => update(idx, { note: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// =====================================================================
// 경력
// =====================================================================
function emptyCareer(): EmployeeCareer {
  return {
    company: "",
    department: "",
    start_date: "",
    end_date: "",
    current: false,
    duties: "",
    note: "",
  };
}

export function CareerTab({
  careers,
  onChange,
  readOnly,
}: {
  careers: EmployeeCareer[];
  onChange: (next: EmployeeCareer[]) => void;
  readOnly: boolean;
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  function update(idx: number, patch: Partial<EmployeeCareer>) {
    onChange(careers.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          경력 사항을 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="경력 추가"
            onClick={() => onChange([...careers, emptyCareer()])}
          />
        )}
      </div>

      {careers.length === 0 ? (
        <EmptyHint text="등록된 경력이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {careers.map((car, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="경력"
              readOnly={readOnly}
              onRemove={() => onChange(careers.filter((_, i) => i !== idx))}
            >
              <div>
                <label className={subLabelClsOf(skin)}>회사명</label>
                <input
                  type="text"
                  value={car.company}
                  onChange={(e) => update(idx, { company: e.target.value })}
                  readOnly={readOnly}
                  placeholder="○○회사"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>부서 / 직위</label>
                <input
                  type="text"
                  value={car.department}
                  onChange={(e) => update(idx, { department: e.target.value })}
                  readOnly={readOnly}
                  placeholder="기획팀 / 대리"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>시작일</label>
                <input
                  type="date"
                  value={car.start_date}
                  onChange={(e) => update(idx, { start_date: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>종료일</label>
                <label className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-body">
                  <input
                    type="checkbox"
                    checked={car.current}
                    onChange={(e) =>
                      update(
                        idx,
                        e.target.checked
                          ? { current: true, end_date: "" }
                          : { current: false }
                      )
                    }
                    disabled={readOnly}
                    className="h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy"
                  />
                  현재 재직
                </label>
                <input
                  type="date"
                  value={car.end_date}
                  onChange={(e) => update(idx, { end_date: e.target.value })}
                  readOnly={readOnly}
                  disabled={car.current}
                  className={
                    car.current ? fieldClsOf(true) : `${fieldCls}`
                  }
                />
              </div>
              <div className="sm:col-span-2">
                <label className={subLabelClsOf(skin)}>담당업무</label>
                <textarea
                  value={car.duties}
                  onChange={(e) => update(idx, { duties: e.target.value })}
                  readOnly={readOnly}
                  rows={3}
                  className={`mt-0.5 resize-y ${fieldCls}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={subLabelClsOf(skin)}>비고 (선택)</label>
                <input
                  type="text"
                  value={car.note}
                  onChange={(e) => update(idx, { note: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// =====================================================================
// 수상
// =====================================================================
function emptyAward(): EmployeeAward {
  return { name: "", issuer: "", date: "", reason: "", note: "" };
}

export function AwardTab({
  awards,
  onChange,
  readOnly,
}: {
  awards: EmployeeAward[];
  onChange: (next: EmployeeAward[]) => void;
  readOnly: boolean;
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  function update(idx: number, patch: Partial<EmployeeAward>) {
    onChange(awards.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          수상 내역을 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="수상 추가"
            onClick={() => onChange([...awards, emptyAward()])}
          />
        )}
      </div>

      {awards.length === 0 ? (
        <EmptyHint text="등록된 수상 내역이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {awards.map((awd, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="수상"
              readOnly={readOnly}
              onRemove={() => onChange(awards.filter((_, i) => i !== idx))}
            >
              <div>
                <label className={subLabelClsOf(skin)}>상명</label>
                <input
                  type="text"
                  value={awd.name}
                  onChange={(e) => update(idx, { name: e.target.value })}
                  readOnly={readOnly}
                  placeholder="○○상"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>시상기관</label>
                <input
                  type="text"
                  value={awd.issuer}
                  onChange={(e) => update(idx, { issuer: e.target.value })}
                  readOnly={readOnly}
                  placeholder="여성가족부"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>수상일</label>
                <input
                  type="date"
                  value={awd.date}
                  onChange={(e) => update(idx, { date: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>비고 (선택)</label>
                <input
                  type="text"
                  value={awd.note}
                  onChange={(e) => update(idx, { note: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={subLabelClsOf(skin)}>수상 이유 (선택)</label>
                <textarea
                  value={awd.reason}
                  onChange={(e) => update(idx, { reason: e.target.value })}
                  readOnly={readOnly}
                  rows={2}
                  className={`mt-0.5 resize-y ${fieldCls}`}
                />
              </div>
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// =====================================================================
// 교육이수
// =====================================================================
function emptyTraining(): EmployeeTraining {
  return {
    name: "",
    institution: "",
    start_date: "",
    end_date: "",
    hours: "",
    note: "",
  };
}

export function TrainingTab({
  trainings,
  onChange,
  readOnly,
}: {
  trainings: EmployeeTraining[];
  onChange: (next: EmployeeTraining[]) => void;
  readOnly: boolean;
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  function update(idx: number, patch: Partial<EmployeeTraining>) {
    onChange(trainings.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          교육이수 내역을 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="교육 추가"
            onClick={() => onChange([...trainings, emptyTraining()])}
          />
        )}
      </div>

      {trainings.length === 0 ? (
        <EmptyHint text="등록된 교육이수 내역이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {trainings.map((trn, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="교육"
              readOnly={readOnly}
              onRemove={() => onChange(trainings.filter((_, i) => i !== idx))}
            >
              <div>
                <label className={subLabelClsOf(skin)}>교육명</label>
                <input
                  type="text"
                  value={trn.name}
                  onChange={(e) => update(idx, { name: e.target.value })}
                  readOnly={readOnly}
                  placeholder="○○ 직무교육"
                  className={`mt-0.5 font-semibold ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>기관</label>
                <input
                  type="text"
                  value={trn.institution}
                  onChange={(e) =>
                    update(idx, { institution: e.target.value })
                  }
                  readOnly={readOnly}
                  placeholder="한국청소년활동진흥원"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>시작일</label>
                <input
                  type="date"
                  value={trn.start_date}
                  onChange={(e) => update(idx, { start_date: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>종료일</label>
                <input
                  type="date"
                  value={trn.end_date}
                  onChange={(e) => update(idx, { end_date: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>이수 시간</label>
                <input
                  type="text"
                  value={trn.hours}
                  onChange={(e) => update(idx, { hours: e.target.value })}
                  readOnly={readOnly}
                  placeholder="예: 16시간"
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
              <div>
                <label className={subLabelClsOf(skin)}>비고 (선택)</label>
                <input
                  type="text"
                  value={trn.note}
                  onChange={(e) => update(idx, { note: e.target.value })}
                  readOnly={readOnly}
                  className={`mt-0.5 ${fieldCls}`}
                />
              </div>
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// =====================================================================
// 인사발령
// =====================================================================
export function emptyAppointment(): EmployeeAppointment {
  return {
    type: "입사",
    title: "",
    department: "",
    duty: "",
    effective_date: "",
    note: "",
  };
}

// 부서 셀렉트에서 "직접 입력"을 고른 상태를 나타내는 표식(실제 값이 아님).
const DEPT_CUSTOM = "__custom__";

export function AppointmentTab({
  appointments,
  onChange,
  readOnly,
  knownDepartments,
}: {
  appointments: EmployeeAppointment[];
  onChange: (next: EmployeeAppointment[]) => void;
  readOnly: boolean;
  /** 조직 전체의 기존 부서명(다른 직원 발령에 쓰인 값 포함). */
  knownDepartments?: string[];
}) {
  function update(idx: number, patch: Partial<EmployeeAppointment>) {
    onChange(appointments.map((e, i) => (i === idx ? { ...e, ...patch } : e)));
  }

  // DP-1. 선택지 = 상수 부서 + 조직 전체 기존값 + 이 직원 발령에 쓰인 값.
  const deptOptions = useMemo(
    () =>
      departmentOptions(
        knownDepartments,
        appointments.map((a) => a.department)
      ),
    [knownDepartments, appointments]
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          인사발령 내역을 입력하세요. 항목이 없어도 저장됩니다.
        </p>
        {!readOnly && (
          <AddButton
            label="발령 추가"
            onClick={() => onChange([...appointments, emptyAppointment()])}
          />
        )}
      </div>

      {appointments.length === 0 ? (
        <EmptyHint text="등록된 인사발령 내역이 없습니다." />
      ) : (
        <ul className="space-y-3">
          {appointments.map((apt, idx) => (
            <ItemCard
              key={idx}
              index={idx}
              label="발령"
              readOnly={readOnly}
              onRemove={() =>
                onChange(appointments.filter((_, i) => i !== idx))
              }
            >
              <AppointmentFields
                apt={apt}
                onPatch={(patch) => update(idx, patch)}
                readOnly={readOnly}
                deptOptions={deptOptions}
              />
            </ItemCard>
          ))}
        </ul>
      )}
    </div>
  );
}

// 발령 한 건의 입력칸 — 관리 화면 AppointmentTab 과 직원 본인 입력
//   (app/(app)/profile/hr/MyAppointmentsPanel)이 같이 씁니다. 2열 그리드 안에 놓입니다.
export function AppointmentFields({
  apt,
  onPatch,
  readOnly,
  deptOptions,
}: {
  apt: EmployeeAppointment;
  onPatch: (patch: Partial<EmployeeAppointment>) => void;
  readOnly: boolean;
  deptOptions: string[];
}) {
  const skin = useContext(ProfileFormSkin);
  const fieldCls = fieldClsOf(readOnly, skin);
  // "직접 입력"을 눌렀지만 아직 값을 안 적은 상태(값이 비어 있어도 입력칸 유지).
  const [customOn, setCustomOn] = useState(false);
  const v = apt.department.trim();
  // 목록에 없는 기존 값은 자동으로 직접입력 모드로 열어 준다(과거 표기 보존).
  const isCustom = customOn || (v !== "" && !deptOptions.includes(v));

  return (
    <>
      <div>
        <label className={subLabelClsOf(skin)}>발령 유형</label>
        <select
          value={apt.type}
          onChange={(e) =>
            onPatch({ type: e.target.value as EmployeeAppointment["type"] })
          }
          disabled={readOnly}
          className={`mt-0.5 ${fieldCls}`}
        >
          {APPOINTMENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className={subLabelClsOf(skin)}>직위 / 직책</label>
        <input
          type="text"
          value={apt.title}
          onChange={(e) => onPatch({ title: e.target.value })}
          readOnly={readOnly}
          placeholder="팀장"
          className={`mt-0.5 font-semibold ${fieldCls}`}
        />
      </div>
      <div>
        <label className={subLabelClsOf(skin)}>담당업무 (선택)</label>
        <input
          type="text"
          value={apt.duty}
          onChange={(e) => onPatch({ duty: e.target.value })}
          readOnly={readOnly}
          placeholder="시설관리, 회계, 청소년사업"
          className={`mt-0.5 ${fieldCls}`}
        />
        <p className="mt-0.5 text-[11px] text-ink-hint">
          증명서 「직위 및 담당업무」에 “팀장(시설관리)”처럼 함께 표기됩니다.
        </p>
      </div>
      {/* DP-1. 부서 — 선택식 + 직접 입력 병행(오타·표기 흔들림 방지). */}
      <div>
        <label className={subLabelClsOf(skin)}>부서</label>
        {isCustom ? (
          <div className="mt-0.5 flex gap-1">
            <input
              type="text"
              value={apt.department}
              onChange={(e) => onPatch({ department: e.target.value })}
              readOnly={readOnly}
              placeholder="새 부서명"
              className={fieldCls}
              autoFocus={customOn}
            />
            {!readOnly && (
              <button
                type="button"
                onClick={() => {
                  setCustomOn(false);
                  onPatch({ department: "" });
                }}
                className="shrink-0 rounded-md border border-line px-2 text-xs text-ink-muted hover:bg-surface"
                title="목록에서 고르기"
              >
                목록
              </button>
            )}
          </div>
        ) : (
          <select
            value={apt.department}
            onChange={(e) => {
              if (e.target.value === DEPT_CUSTOM) {
                setCustomOn(true);
                onPatch({ department: "" });
                return;
              }
              setCustomOn(false);
              onPatch({ department: e.target.value });
            }}
            disabled={readOnly}
            className={`mt-0.5 ${fieldCls}`}
          >
            <option value="">(부서 없음)</option>
            {deptOptions.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
            {!readOnly && <option value={DEPT_CUSTOM}>+ 직접 입력…</option>}
          </select>
        )}
        <p className="mt-0.5 text-[11px] text-ink-hint">
          관장·부장처럼 팀 소속이 없으면 (부서 없음)으로 두세요.
        </p>
      </div>
      <div>
        <label className={subLabelClsOf(skin)}>발령일</label>
        <input
          type="date"
          value={apt.effective_date}
          onChange={(e) => onPatch({ effective_date: e.target.value })}
          readOnly={readOnly}
          className={`mt-0.5 ${fieldCls}`}
        />
      </div>
      <div className="sm:col-span-2">
        <label className={subLabelClsOf(skin)}>비고 (선택)</label>
        <textarea
          value={apt.note}
          onChange={(e) => onPatch({ note: e.target.value })}
          readOnly={readOnly}
          rows={2}
          className={`mt-0.5 resize-y ${fieldCls}`}
        />
      </div>
    </>
  );
}

// =====================================================================
// 첨부서류 탭 — 직원 인사기록 첨부서류 9종(EMPLOYEE_DOC_SLOTS).
//   * HR 직원관리 폼과 직원 본인 마이페이지가 공유합니다.
//   * 목록·업로드/교체/삭제/열람 동작은 콜백으로 주입 — HR/본인 각자의 서버액션.
//   * 파일은 즉시 업로드(폼 저장과 무관). 한 행 = 한 파일(employee_document_files).
//   * 여러 장 허용(multiple) 서류는 [+ 파일 추가], 나머지는 1개(올리면 교체).
//   * 필수 서류는 1개 이상이면 충족. 열기(브라우저 보기)와 내려받기(이름 자동) 분리.
//   * 동업자씨에서 전자 체결한 근로계약서(f.auto)는 자동으로 붙고, 교체·삭제 대신
//     "계약서 보기"(contractHref)로 계약서 화면에 연결합니다(서버도 교체·삭제를 막음).
// =====================================================================
export function EmployeeDocumentsSection({
  readOnly,
  onList,
  onUpload,
  onDelete,
  onOpen,
  contractHref,
}: {
  readOnly: boolean;
  contractHref?: string; // 자동 첨부 근로계약서의 "계약서 보기" 링크
  onList: () => Promise<EmployeeDocFiles>;
  onUpload: (docKey: string, file: File, replaceId: string | null) => Promise<ActionResult>;
  onDelete: (fileId: string) => Promise<ActionResult>;
  onOpen: (fileId: string, download: boolean) => Promise<string | null>;
}) {
  const [files, setFiles] = useState<EmployeeDocFiles | null>(null);
  // 처리 중 표시 — 서류 key 또는 파일 id.
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(
    () =>
      onList()
        .then(setFiles)
        .catch(() => setError("첨부서류 목록을 불러오지 못했습니다.")),
    [onList]
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  function run(key: string, task: () => Promise<ActionResult>, failLabel: string) {
    setError(null);
    setBusy(key);
    task()
      .then((res) => {
        if (!res.ok) setError(res.message);
        return reload();
      })
      .catch((e: unknown) =>
        setError(e instanceof Error ? `${failLabel}: ${e.message}` : `${failLabel} 중 오류가 발생했습니다.`)
      )
      .finally(() => setBusy(null));
  }

  function upload(docKey: string, file: File, replaceId: string | null) {
    if (file.size > EMPLOYEE_DOC_MAX_BYTES) {
      setError("파일 용량은 16MB 이하여야 합니다.");
      return;
    }
    run(replaceId ?? docKey, () => onUpload(docKey, file, replaceId), "업로드 실패");
  }

  function remove(fileId: string) {
    if (!confirm("이 파일을 삭제할까요?")) return;
    run(fileId, () => onDelete(fileId), "삭제 실패");
  }

  function open(fileId: string, download: boolean) {
    setError(null);
    setBusy(fileId);
    onOpen(fileId, download)
      .then((url) => {
        if (!url) setError("열람 URL을 발급하지 못했습니다.");
        else if (!download) window.open(url, "_blank", "noopener,noreferrer");
        else {
          // 서명 URL 의 download 파라미터가 Content-Disposition: attachment 를 붙입니다.
          const a = document.createElement("a");
          a.href = url;
          a.rel = "noopener";
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
      })
      .catch(() => setError("열람 중 오류가 발생했습니다."))
      .finally(() => setBusy(null));
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-muted">PDF · JPG · PNG · WEBP, 파일당 16MB 이하.</p>
      {files === null ? (
        <p className="text-xs text-ink-hint">불러오는 중…</p>
      ) : (
        <ul className="space-y-2">
          {EMPLOYEE_DOC_SLOTS.map((doc) => (
            <EmployeeDocRow
              key={doc.key}
              doc={doc}
              files={files[doc.key] ?? []}
              busy={busy}
              readOnly={readOnly}
              contractHref={contractHref}
              onPick={(file, replaceId) => upload(doc.key, file, replaceId)}
              onOpen={open}
              onDelete={remove}
            />
          ))}
        </ul>
      )}
      {error && <p className="text-xs text-stamp">{error}</p>}
    </div>
  );
}

const DOC_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

// 파일 고르기 버튼(label 안에 숨은 input).
function DocPickButton({
  label,
  disabled,
  onPick,
}: {
  label: string;
  disabled: boolean;
  onPick: (file: File) => void;
}) {
  return (
    <label
      className={`cursor-pointer rounded-lg border border-navy bg-card px-3 py-1.5 text-xs font-semibold text-navy hover:bg-navy-soft ${
        disabled ? "pointer-events-none opacity-60" : ""
      }`}
    >
      {label}
      <input
        type="file"
        accept={DOC_ACCEPT}
        className="sr-only"
        disabled={disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onPick(f);
        }}
      />
    </label>
  );
}

function EmployeeDocRow({
  doc,
  files,
  busy,
  readOnly,
  contractHref,
  onPick,
  onOpen,
  onDelete,
}: {
  doc: EmployeeDocItem;
  files: EmployeeDocFile[];
  busy: string | null;
  readOnly: boolean;
  contractHref?: string;
  onPick: (file: File, replaceId: string | null) => void;
  onOpen: (fileId: string, download: boolean) => void;
  onDelete: (fileId: string) => void;
}) {
  const anyBusy = busy !== null;
  const canAdd = !readOnly && (doc.multiple || files.length === 0);
  return (
    <li className="rounded-lg border border-line bg-card p-3 shadow-sm" data-testid={`doc-slot-${doc.key}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-ink">{doc.label}</span>
            {doc.required ? (
              <span className="rounded-full bg-stamp-soft px-1.5 py-0.5 text-[10px] font-semibold text-stamp">
                필수
              </span>
            ) : (
              <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                선택
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-ink-hint">
            {files.length > 0
              ? doc.multiple
                ? `${files.length}개 업로드됨`
                : "업로드됨"
              : "파일을 선택해주세요"}
            {doc.multiple && " · 여러 장 올릴 수 있습니다"}
          </p>
        </div>
        {canAdd && (
          <div className="shrink-0">
            <DocPickButton
              label={busy === doc.key ? "처리 중…" : files.length > 0 ? "+ 파일 추가" : "업로드"}
              disabled={anyBusy}
              onPick={(f) => onPick(f, null)}
            />
          </div>
        )}
      </div>

      {files.length > 0 && (
        <ul className="mt-2 space-y-1.5 border-t border-line pt-2">
          {files.map((f, i) => (
            <li key={f.id} className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="min-w-0 truncate text-xs text-ink-body">
                {files.length > 1 ? `${i + 1}. ` : ""}
                {f.file_name ?? `기존 첨부 (${f.ext.toUpperCase() || "파일"})`}
                {f.auto && (
                  <span className="ml-1.5 rounded-full bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
                    동업자씨 전자 체결
                  </span>
                )}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpen(f.id, false)}
                  disabled={anyBusy}
                  className="rounded-lg border border-brand-blue bg-card px-2.5 py-1.5 text-xs font-semibold text-brand-blue hover:bg-brand-blue-soft disabled:opacity-60"
                >
                  열기 ↗
                </button>
                <button
                  type="button"
                  onClick={() => onOpen(f.id, true)}
                  disabled={anyBusy}
                  className="rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-medium text-ink-body hover:bg-surface disabled:opacity-60"
                >
                  내려받기
                </button>
                {f.auto && contractHref && (
                  <a
                    href={contractHref}
                    className="rounded-lg border border-navy bg-card px-2.5 py-1.5 text-xs font-semibold text-navy hover:bg-navy-soft"
                  >
                    계약서 보기
                  </a>
                )}
                {!readOnly && !f.auto && (
                  <DocPickButton
                    label={busy === f.id ? "처리 중…" : "교체"}
                    disabled={anyBusy}
                    onPick={(file) => onPick(file, f.id)}
                  />
                )}
                {!readOnly && !f.auto && (
                  <button
                    type="button"
                    onClick={() => onDelete(f.id)}
                    disabled={anyBusy}
                    className="rounded-lg border border-stamp bg-card px-2.5 py-1.5 text-xs font-medium text-stamp hover:bg-stamp-soft disabled:opacity-60"
                  >
                    삭제
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

// =====================================================================
// 담당 직무 섹션 — 직원에게 부여된 직무(EMPLOYEE_ROLES) 다중 선택.
//   * HR 직원관리 폼: 편집 가능(M0). 저장 시 onSave(roleKeys) 호출.
//   * 직원 본인 마이페이지: readOnly(열람만, onSave 없음).
//   * 권한등급 박스와 동일한 톤. 0개 선택도 정상.
//   * 관장 전용 직무(chiefOnly — 인사 파일 열람)는 showChiefOnly 일 때만 칸이 보입니다.
//     읽기 전용(본인 마이페이지 등)에서는 가진 경우에만 보입니다. 숨겨도 선택 상태는
//     그대로 들고 저장하므로, 관장 아닌 사람이 저장해도 그 직무는 바뀌지 않습니다.
// =====================================================================
export function EmployeeRolesSection({
  initialRoles,
  readOnly,
  onSave,
  showChiefOnly = false,
}: {
  initialRoles: string[];
  readOnly: boolean;
  onSave?: (roleKeys: string[]) => Promise<ActionResult>;
  showChiefOnly?: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(initialRoles)
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  function toggle(key: string) {
    setOk(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleSave() {
    if (!onSave) return;
    setError(null);
    setOk(null);
    setPending(true);
    onSave([...selected])
      .then((res) => {
        if (res.ok) setOk("담당 직무가 저장되었습니다.");
        else setError(res.message);
      })
      .catch((e: unknown) =>
        setError(
          e instanceof Error ? e.message : "직무 저장 중 오류가 발생했습니다."
        )
      )
      .finally(() => setPending(false));
  }

  return (
    <div className="mt-4 rounded-lg border border-line bg-card p-3">
      <div className="flex items-center justify-between">
        <span className="block text-xs font-bold text-navy">담당 직무</span>
        {readOnly && (
          <span className="text-[11px] text-ink-hint">M0만 변경 가능</span>
        )}
      </div>
      <p className="mt-0.5 text-[11px] text-ink-hint">
        대시보드 메뉴·기능 접근의 기준이 됩니다. 여러 개 선택할 수 있습니다.
      </p>
      <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {EMPLOYEE_ROLES.filter(
          (r) => !r.chiefOnly || showChiefOnly || (readOnly && selected.has(r.key))
        ).map((r) => {
          const on = selected.has(r.key);
          return (
            <label
              key={r.key}
              className={`flex items-start gap-2 rounded-md border px-2.5 py-2 ${
                on ? "border-navy bg-navy-soft" : "border-line bg-card"
              } ${readOnly ? "cursor-default" : "cursor-pointer"}`}
            >
              <input
                type="checkbox"
                checked={on}
                disabled={readOnly}
                onChange={() => {
                  if (!readOnly) toggle(r.key);
                }}
                className="mt-0.5 h-3.5 w-3.5 rounded border-line text-navy focus:ring-navy disabled:opacity-60"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-ink">
                  {r.label}
                </span>
                <span className="mt-0.5 block text-[11px] text-ink-hint">
                  {r.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {readOnly && selected.size === 0 && (
        <p className="mt-2 text-[11px] text-ink-hint">
          지정된 담당 직무가 없습니다.
        </p>
      )}
      {!readOnly && onSave && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSave}
            disabled={pending}
            className="shrink-0 rounded-lg border border-navy bg-card px-3 py-2 text-xs font-semibold text-navy hover:bg-navy-soft disabled:opacity-60"
          >
            {pending ? "저장 중…" : "직무 저장"}
          </button>
          {error && <span className="text-xs text-stamp">{error}</span>}
          {ok && <span className="text-xs text-success">{ok}</span>}
        </div>
      )}
    </div>
  );
}
