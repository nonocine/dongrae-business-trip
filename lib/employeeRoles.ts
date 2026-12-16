// =====================================================================
// 직원 직무(역할) — 코드 고정 목록. (EMPLOYEE_DOC_SLOTS 패턴 복제)
//   * 직급(drivers.rank)·권한등급(auth_level)과 별개의 "담당 업무".
//   * employee_roles.role_key 에 저장되는 값과 key 가 일치해야 합니다.
//   * 한 직원이 여러 직무를 가질 수 있고(다중), 0개도 허용합니다.
//   * 향후 직무는 이 배열에 항목을 추가해 확장(연결될 실제 기능은 별도 개발).
//   * 2026-12 '채용(recruitment)' 직무 폐지 — 채용은 M0 만(직무로 열지 않음).
//   * 표시(HR 인사기록카드·직원 마이페이지)·저장 검증이 이 단일 출처를 공유합니다.
// =====================================================================
export type EmployeeRole = {
  key: string;
  label: string;
  description: string;
  // 관장(·master)만 주고 뺄 수 있고, 지정 화면에서도 관장에게만 보이는 칸.
  chiefOnly?: boolean;
};

export const EMPLOYEE_ROLES: EmployeeRole[] = [
  { key: "facility", label: "시설관리", description: "비품·거래처 관리" },
  { key: "accounting", label: "회계", description: "호봉표·급여 기준값·강사비·예산 (개인별 급여는 인사 파일 열람)" },
  {
    key: "hr",
    label: "인사",
    description: "의무교육 일정·계약서 조항·명함첩 (직원 파일은 인사 파일 열람)",
  },
  {
    key: "saem",
    label: "강사관리",
    description: "외부 강사·프로그램·근무일지(동래샘들)",
  },
  {
    // 직원 자치 상조회. 회장이 교체되는 조직이라 회계와 분리한 전용 직무.
    key: "mutual",
    label: "상조회",
    description: "회비·장부·경조사 지출",
  },
  {
    // 방과후아카데미 학부모앱(동래방카) — 학생·보호자 명단·초대 링크.
    key: "bangka",
    label: "방과후아카데미",
    description: "학생·보호자 관리(동래방카)",
  },
  {
    // 사업실적 [프로그램 관리] 탭·분야/대관 연결 설정(lib/businessProgramAccess).
    //   관장·부장(M0)·master 는 이 행 없이도 자동 포함. 부여는 DB 에서 직접.
    key: "business_admin",
    label: "사업실적 프로그램 관리",
    description: "사업실적 프로그램 등록·수정·미등록 이름 정리·분야/대관 연결 설정",
  },
  {
    // 지출결의 ② 지출 결재의 지출원(회계 설정 화면이 이 직무를 읽음). 관장만 지정.
    key: "expense_officer",
    label: "지출원",
    description: "지출결의 지출 결재에서 지출원으로 결재",
    chiefOnly: true,
  },
  {
    // 수입결의 결재선에서 관장 앞에 들어가는 수입원. 비워 두면 기본 결재선 그대로. 관장만 지정.
    key: "revenue_officer",
    label: "수입원",
    description: "수입결의 결재에서 수입원으로 결재",
    chiefOnly: true,
  },
  {
    // 다른 직원의 인사 파일(인사기록·계약·급여·연가·증명서·의무교육 개인별) 열람.
    //   관장·부장은 이 행 없이도 자동 포함(lib/personnel.ts). hr·회계 직무와 별개.
    key: "personnel",
    label: "인사 파일 열람",
    description: "다른 직원의 인사기록·계약서·급여·증명서·의무교육 열람 (관장만 지정)",
    chiefOnly: true,
  },
];

// 정의된 직무 key 인지 검증 (저장 시 허용 key 체크).
export function isEmployeeRoleKey(key: string): boolean {
  return EMPLOYEE_ROLES.some((r) => r.key === key);
}

// key → label (표시용). 정의에 없으면 key 그대로.
export function roleLabel(key: string): string {
  return EMPLOYEE_ROLES.find((r) => r.key === key)?.label ?? key;
}
