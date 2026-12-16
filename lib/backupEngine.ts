import JSZip from "jszip";
import { JWT } from "google-auth-library";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { sendSlack } from "@/lib/slack";
import { applyRetention, retentionIsLive, retentionNote } from "@/lib/backupRetention";

// =====================================================================
// 데이터 백업 엔진 — 화이트리스트 테이블 → JSON → ZIP → Google Drive
//   * 읽기 전용: backup_logs 를 제외한 어떤 테이블에도 절대 쓰지 않습니다.
//     (select 만 사용. insert/update/delete 는 backup_logs 한 곳뿐)
//   * service_role(supabaseAdmin) 사용 → 서버 전용 모듈. 클라이언트에서
//     import 하면 supabaseAdmin 의 window 가드가 즉시 throw 합니다.
//   * 공유 Supabase 인스턴스이므로 "화이트리스트" 방식입니다. 테이블 목록을
//     자동 탐색하지 않습니다 — 타 앱(스탬프투어 등)·소유 불명 테이블을
//     실수로 반출하지 않기 위함.
//   * 슬랙 알림은 부가기능 — 실패해도 백업 결과에 영향을 주지 않습니다.
// =====================================================================

// --- 화이트리스트 -----------------------------------------------------
// ① 이 저장소 코드가 실제로 참조하는 테이블 (grep 기준 50개)
// ② 코드 참조는 없지만 이 앱 소유가 확실한 테이블 (6개)
// ③ 2026-10 백업 점검에서 추가(관장 지시)
// ④ 2026-10 점검 후속 — "결정 대기" 17개를 관장 결정으로 포함
//    shared_credentials 는 암호문 그대로입니다. 복호화 키(CREDENTIAL_MASTER_KEY,
//    환경변수)는 DB 에 없고 이 엔진은 테이블만 읽으므로 백업에 들어가지 않습니다
//    — 키를 settings 등 테이블에 넣지 마세요.
// ⑤ 2026-10 관장 지시 — 동래방카(bk_*) 3개, 파일 백업 진행 기록 2개
// ⑥ 2026-10 관장 지시 — 동래방카 콘텐츠(공지·알림장·급식·연간일정) 5개
// ⑦ 2026-11 백업 점검(관장 지시) — 연차정산·재무·강사계약·ERP 사본 20개
// ⑧ 2026-11 백업 점검 후속(관장 지시) — 직접 입력 데이터 23개
// ⑨ 2026-12 백업 점검(관장 지시) — 전자결재·문서번호·감사기록·사업·재무 등 36개
//    finance_bank_accounts·finance_expenditures 의 계좌는 암호문(_enc)과 끝 4자리뿐입니다.
//    shared_credentials 와 같이 암호문 그대로 백업하고, 복호화 키는 DB 에 없습니다.
// 개인정보 칸은 아래 BACKUP_MASKED_COLUMNS 에서 가립니다.
// 백업하지 않는 public 테이블은 아래 BACKUP_EXCLUDED 에 이유와 함께 적습니다.
//   둘 다에 없는 테이블이 생기면 백업 Cron 이 관장에게 DM(lib/backupCoverage).
export const BACKUP_TABLES: readonly string[] = [
  // --- 활동/차량 ---
  "activities",
  // business_trips 는 2026-10 점검 때 운영 DB 에 없어(매번 skipped) 목록에서 뺐습니다.
  "drivers",
  "driving_logs",
  "settings",
  // --- 인사 ---
  "employee_profiles",
  "employee_roles",
  "announcements",
  "leave_plan_requests",
  "certificate_issues",
  "certificate_requests",
  "employment_contracts", // ②
  "salary_contracts", // ②
  "certificates_issued", // ②
  "employee_document_files", // ③ 인사기록 첨부서류(한 행 = 한 파일)
  "hr_awards", // ④ 수상·포상
  "hr_committees", // ④ 인사위원회
  "hr_disciplines", // ④ 징계
  "hr_evaluations", // ④ 근무평정
  "hr_incident_reports", // ④ 경위서
  "shared_credentials", // ④ 공용 비밀번호(암호문)
  "credential_viewers", // ④ 공용 비밀번호 열람자
  // --- 거래처·명함 ---
  "business_cards", // ④
  "business_partners", // ④
  "partner_contacts", // ④
  "partner_transaction_logs", // ④
  // --- 기관 대장 ---
  "org_agreements", // ③
  "org_awards", // ③
  "org_record_files", // ③
  // --- 급여 ---
  "salary_config",
  "salary_grade_table",
  "employee_salary_profiles",
  "payroll_records",
  // --- 교육 ---
  "mandatory_trainings",
  "training_completions",
  "mandatory_training_targets",
  "staff_training_results",
  "training_notification_log", // ③ 의무교육 알림 중복방지 기록
  // --- 채용 ---
  "recruitment_postings",
  "recruitment_applicants",
  "recruitment_applications",
  "recruitment_scores",
  "recruitment_judges",
  "recruitment_status_logs", // 2026-12 상태 변경 기록
  "recruitment_application_versions", // 2026-12 수정 재제출 이전 제출본
  "recruitment_sms_logs", // 2026-12 지원자·위원별 채용 문자 기록
  "external_judges_pool",
  "recruitment_document_scores", // ②
  "recruitment_interview_scores", // ②
  "recruitment_interview_schedule", // ②
  // --- 시설/안전 ---
  "facility_assets",
  "facility_locations",
  "safety_checks",
  "safety_check_items",
  "safety_check_results",
  // --- 강사(동래샘들) ---
  "saem_instructors",
  "saem_instructor_documents",
  "saem_projects",
  "saem_terms",
  "saem_programs",
  "saem_sessions",
  "saem_enrollments",
  "saem_attendance",
  "saem_settlements",
  "saem_settlement_items",
  "saem_club_budget_plans", // ④
  "saem_club_expenses", // ④
  "saem_club_monthly_reports", // ④
  "saem_lecture_certificates", // ④
  "saem_member_roles", // ④
  // --- 동래방카 ---
  "bk_students", // ⑤ 방과후아카데미 학생 명단
  "bk_guardians", // ⑤ 보호자 로그인 계정(PIN 은 해시 — drivers 와 같은 기준)
  "bk_guardian_students", // ⑤ 보호자 ↔ 학생
  "bk_posts", // ⑥ 공지·알림장·월간 수업안
  "bk_post_files", // ⑥ 게시물 첨부(파일은 bangka-media — 파일 백업)
  "bk_post_reads", // ⑥ 보호자 읽음 확인
  "bk_meals", // ⑥ 급식
  "bk_events", // ⑥ 연간일정
  // --- 상조회 ---
  "mutual_members",
  "mutual_ledger",
  // --- 사업실적 ---
  "business_results",
  "business_result_rooms",
  "business_result_details",
  "business_categories",
  "business_programs",
  "business_promotions",
  "business_program_rental_links", // ③ 사업 ↔ 대관 프로그램 연결
  "business_program_name_exclusions", // 직접 입력 이름 '프로그램 아님' 표시(2026-11)
  "report_rooms",
  "coin_pay_results",
  // --- 공용 메일함 ---
  "mail_messages",
  "mail_replies", // ④
  // --- 파일 백업(lib/fileBackupEngine) 진행 기록 ---
  "file_backup_items", // ⑤ 원본 파일 ↔ Drive 파일
  "file_backup_folders", // ⑤ 원본 폴더 ↔ Drive 폴더
  // --- 연차 사용촉진·미사용 수당 정산 ---
  "leave_promotion_notices", // ⑦ 연차 사용촉진 통지
  "leave_payout_runs", // ⑦ 연차수당 정산 회차
  "leave_payout_lines", // ⑦ 연차수당 정산 직원별 줄
  // --- 재무(예산·거래 검토) ---
  "finance_budget_versions", // ⑦
  "finance_budget_lines", // ⑦
  "finance_tx_reviews", // ⑦
  // --- 강사 계약 ---
  "instructor_contract_templates", // ⑦
  "instructor_contracts", // ⑦ 주민번호는 마스킹 사본(rrn_mask_snapshot)만
  "instructor_contract_logs", // ⑦
  "instructor_contract_programs", // ⑦
  // --- ERP 동기화 사본(ERP 장애·해지 대비 보관) ---
  "erp_sync_runs", // ⑦
  "erp_employees", // ⑦
  "erp_duties", // ⑦
  "erp_leave_balances", // ⑦
  "erp_schedules", // ⑦
  "erp_rentals", // ⑦
  "erp_documents", // ⑦
  "erp_code_snapshots", // ⑦
  "erp_expenditures", // ⑦ 계좌는 끝 4자리만
  "erp_transactions", // ⑦ 계좌는 별칭·끝 4자리만
  "erp_institution_visits", // ⑦ 홈페이지 기관방문 신청 — 연락처 암호문은 백업에서 비움(가림값만)
  "erp_institution_visit_ledger_years", // ⑦ 기관방문 대장 연도별 마감·해제 이력
  // --- 결재·직인 대장 ---
  "approvals", // ⑧ 결재
  "seal_requests", // ⑧ 직인 사용 신청
  "seal_recipients", // ⑧ 직인 발급 대상(발급번호)
  "seal_number_counters", // ⑧ 연도별 발급번호 — 번호 연속성
  // --- 동래방카 공결·모집·신청·방카톡·식단 ---
  "bk_absences", // ⑧ 공결확인서
  "bk_absence_files", // ⑧ 공결 증빙(파일은 파일 백업)
  "bk_recruitments", // ⑧ 모집 공고
  "bk_applications", // ⑧ 입소 신청서 — sensitive(알레르기 건강정보) 칸은 가림
  "bk_application_files", // ⑧ 신청 서류
  "bk_application_recommendations", // ⑧ 추천서(token_hash 는 해시)
  "bk_talk_threads", // ⑧ 방카톡 대화방
  "bk_talk_messages", // ⑧ 방카톡 메시지
  "bk_talk_files", // ⑧ 방카톡 첨부
  "bk_talk_settings", // ⑧ 방카톡 운영 시간
  "bk_meal_weeks", // ⑧ 주간 식단 정보
  // --- 동의·계약 변경 이력 ---
  "consent_records", // ⑧ 개인정보 동의 기록(법적 증빙)
  "contract_date_changes", // ⑧ 계약일 변경 이력(사유)
  // --- 언론 ---
  "press_articles", // ⑧ 보도 기사
  "press_releases", // ⑧ 보도자료
  "press_reporters", // ⑧ 기자 명단(수동 칸 포함)
  // --- 문자 ---
  "sms_contact_groups", // ⑧ 연락처 그룹
  "sms_contact_group_members", // ⑧ 연락처 그룹 구성원
  "sms_templates", // ⑧ 문자 서식
  // --- 전자결재(결재판) ---
  "approval_documents", // ⑨ 결재 문서
  "approval_lines", // ⑨ 결재선·결재 칸
  "approval_events", // ⑨ 결재 이력
  "approval_viewers", // ⑨ 공람·열람자
  "approval_absences", // ⑨ 부재·대리 결재 지정
  "approval_delegation_rules", // ⑨ 전결 규정
  "approval_doc_templates", // ⑨ 문서 양식
  "approval_line_templates", // ⑨ 결재선 서식
  "doc_number_counters", // ⑨ 연도별 문서번호 — 번호 연속성(doc_number_next)
  "doc_number_voids", // ⑨ 문서번호 결번 기록(사유)
  // --- 감사·열람 기록 ---
  "audit_logs", // ⑨ 변경 전후 감사 기록(결재 엔진이 씀)
  "sensitive_access_logs", // ⑨ 개인정보 열람 기록(접속기록 보관)
  // --- 연도별 사업·회차·설문·사업 예산 ---
  "business_year_goals", // ⑨ 연도별 사업 분류
  "business_program_years", // ⑨ 사업 × 연도
  "business_program_budget_lines", // ⑨ 사업 예산 줄
  "business_program_budget_changes", // ⑨ 사업 예산 변경 이력
  "business_rounds", // ⑨ 사업 회차
  "business_round_sessions", // ⑨ 회차 세션
  "business_participants", // ⑨ 회차 참여자 명단(개인정보)
  "business_attendance", // ⑨ 회차 출석
  "business_round_photos", // ⑨ 회차 사진(파일은 Storage)
  "business_survey_templates", // ⑨ 만족도 설문 서식
  "business_survey_template_versions", // ⑨ 설문 서식 버전
  "business_survey_responses", // ⑨ 설문 응답
  // --- 재무(예산·수입·지출·통장) ---
  "finance_accounts", // ⑨ 예산 과목
  "finance_subsidies", // ⑨ 재원·보조사업
  "finance_funding_sources", // ⑨ 예산출처(재원 이름·통장 연결)
  "finance_org_units", // ⑨ 회계 단위(회계 설정)
  "finance_settings", // ⑨ 회계 설정(결제방법·번호 모양·전용 규칙)
  "finance_settings_log", // ⑨ 회계 설정 바꾼 기록
  "finance_budgets", // ⑨ 과목별 예산
  "finance_budget_changes", // ⑨ 예산 변경 이력
  "finance_revenues", // ⑨ 수입
  "finance_expenditures", // ⑨ 지출 — 계좌는 암호문·끝 4자리
  "finance_bank_accounts", // ⑨ 통장 — 계좌는 암호문·끝 4자리
  "finance_bank_transactions", // ⑨ 통장 거래내역
  "finance_bank_tx_links", // ⑨ 거래내역 ↔ 수입·지출 연결
  // --- 기타 직접 입력 ---
  "recruitment_application_snapshots", // ⑨ 채용 지원서 제출본(개인정보)
  "saem_monthly_fee_checks", // ⑨ 수강료 월별 납부 확인
  "user_menu_favorites", // ⑨ 메뉴 즐겨찾기
];

// --- 칸 단위 가림 -------------------------------------------------------
// 테이블은 백업하되 지정한 칸은 백업 zip 안에서 가림값으로 바꿉니다(DB 는 그대로).
//   * rrn7  : 주민번호 → 앞 7자리만(900101-1******). 숫자 13자리가 아니면 전부 *.
//   * last4 : 계좌번호 등 → 뒤 4자리만 남기고 숫자를 *.
//   * drop  : 칸 값을 null 로.
//   가림 목록은 zip 의 README.txt·manifest.json(masked_columns)에 기록됩니다.
//   ※ 이 칸들은 백업으로 복구할 수 없습니다 — 원본은 DB 에만 있습니다.
export type MaskRule = "rrn7" | "last4" | "drop";
export const BACKUP_MASKED_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, { rule: MaskRule; why: string }>>>
> = {
  employee_profiles: {
    resident_number: { rule: "rrn7", why: "직원 주민번호 — 앞 7자리만" },
  },
  saem_instructors: {
    bank_account: { rule: "last4", why: "강사 계좌번호 — 뒤 4자리만" },
  },
  erp_institution_visits: {
    applicant_tel_enc: { rule: "drop", why: "기관방문 신청자 연락처(암호문) — 백업에는 가림값(applicant_tel_mask)만 남김" },
  },
  bk_applications: {
    sensitive: { rule: "drop", why: "신청 학생 알레르기·건강정보(개인정보보호법 민감정보) — 보관기간 뒤 DB 에서 지워지므로 백업에 남기지 않음" },
  },
};

const MASK_RULE_LABEL: Record<MaskRule, string> = {
  rrn7: "앞 7자리만 남김",
  last4: "뒤 4자리만 남김",
  drop: "빈 값(null)으로 바꿈",
};

function maskValue(v: unknown, rule: MaskRule): unknown {
  if (v == null || v === "") return v;
  if (rule === "drop") return null;
  const s = String(v);
  if (rule === "rrn7") {
    const d = s.replace(/[^0-9]/g, "");
    return d.length === 13 ? `${d.slice(0, 6)}-${d[6]}******` : s.replace(/[0-9]/g, "*");
  }
  // last4 — 구분자(-) 모양은 두고 숫자만 가림
  const total = (s.match(/[0-9]/g) ?? []).length;
  let seen = 0;
  return s.replace(/[0-9]/g, (c) => (++seen > total - 4 ? c : "*"));
}

function applyMask(table: string, rows: Record<string, unknown>[]): number {
  const cols = BACKUP_MASKED_COLUMNS[table];
  if (!cols) return 0;
  let n = 0;
  for (const row of rows) {
    for (const [col, { rule }] of Object.entries(cols)) {
      if (!(col in row) || row[col] == null || row[col] === "") continue;
      row[col] = maskValue(row[col], rule);
      n++;
    }
  }
  return n;
}

function maskedColumnsList(): { table: string; column: string; rule: MaskRule; how: string; why: string }[] {
  return Object.entries(BACKUP_MASKED_COLUMNS).flatMap(([table, cols]) =>
    Object.entries(cols).map(([column, { rule, why }]) => ({ table, column, rule, how: MASK_RULE_LABEL[rule], why }))
  );
}

function readmeText(now: Date): string {
  return [
    "동업자씨 데이터 백업",
    `만든 시각: ${now.toISOString()}`,
    "",
    "tables/<테이블>.json — 테이블별 전체 행(JSON 배열). manifest.json — 테이블별 행 수·실패 사유.",
    "",
    "[가림 처리된 칸] 아래 칸은 개인정보 보호를 위해 백업에서 가렸습니다. 원본은 DB 에만 있고,",
    "이 백업으로는 복구할 수 없습니다.",
    ...maskedColumnsList().map((m) => `  - ${m.table}.${m.column}: ${m.how} — ${m.why}`),
    "",
  ].join("\n");
}

// --- 백업 제외 목록 ---------------------------------------------------
// 운영 DB public 에 있지만 백업하지 않는 테이블 — 테이블마다 이유 한 줄.
//   BACKUP_TABLES 에도 여기에도 없는 테이블이 생기면 lib/backupCoverage 가 잡아
//   관장에게 알립니다. 새 테이블을 만들면 둘 중 한 곳에 꼭 적어 주세요.
//   진짜 제외(다른 앱·임시 사본·다시 받을 수 있는 캐시·이 엔진 자신)만 둡니다.
export const BACKUP_EXCLUDED: Readonly<Record<string, string>> = {
  // 이 엔진 자신·임시 사본
  backup_logs: "백업 엔진 자신의 실행 기록",
  file_backup_runs: "파일 백업 실행 기록(backup_logs 와 같은 이유)",
  recruitment_scores_backup_v1: "채용 v1.2 점수 임시 백업본(2026-05) — 원본은 recruitment_scores",
  mail_messages_backup_20260901: "메일 정리 전 임시 사본(2026-09-01) — 원본은 mail_messages",
  // 비밀값 — 백업 파일로 내보내지 않음
  integration_tokens: "외부 연동 토큰 — 재발급 가능, 백업 금지",
  // 다시 받을 수 있는 캐시
  rental_reservations: "대관 시스템에서 매일 다시 받는 사본(rental-sync Cron)",
  // 실행·발송·접속 기록(로그) — 2026-11 점검
  bk_application_access_logs: "방카 신청서 열람 접속 기록(로그)",
  bk_application_otps: "방카 신청 휴대폰 인증번호(해시·수 분 뒤 만료) — 임시",
  press_collect_runs: "언론 기사 자동 수집 실행 기록(로그)",
  press_release_sends: "보도자료 기자별 발송 기록(로그) — 보도자료 본문은 press_releases 로 백업",
  seal_print_logs: "직인 문서 인쇄 기록(로그)",
  sms_send_logs: "문자 발송 기록(로그)",
  // 뷰(데이터 없음 — 원본 테이블이 백업됨). 점검은 PostgREST 목록을 쓰므로 뷰도 잡힙니다.
  bk_class_sessions: "뷰 — 동래방카 수업 회차(원본 saem_sessions·saem_programs 는 백업됨)",
  // 공용 인스턴스의 다른 앱(스탬프투어 등)·소유 불명 — 이 저장소 코드가 쓰지 않음
  admins: "다른 앱(스탬프투어) 관리자",
  applications: "다른 앱(스탬프투어) 신청",
  centers: "다른 앱(스탬프투어) 기관",
  profiles: "다른 앱(스탬프투어) 회원",
  programs: "다른 앱(스탬프투어) 프로그램",
  reviews: "다른 앱(스탬프투어) 후기",
  stamp_records: "다른 앱(스탬프투어) 스탬프",
  organization_logos: "다른 앱(스탬프투어) 기관 로고",
  push_subscriptions: "다른 앱 웹푸시 구독",
  global_plans: "소유 불명(이 저장소 코드 미사용)",
  reports: "소유 불명(이 저장소 코드 미사용)",
  center_reports: "소유 불명(이 저장소 코드 미사용)",
  yangjeong_drivers: "양정 차량 앱 소유",
  yangjeong_driving_logs: "양정 차량 앱 소유",
  yangjeong_settings: "양정 차량 앱 소유",
  // 2026-12 백업 점검(관장 지시)
  v_account_budget_match: "뷰 — 과목 예산 대조(원본 finance_* 는 백업됨)",
  v_program_year_budget: "뷰 — 사업 연도 예산 집계(원본 business_*·finance_* 는 백업됨)",
  v_round_summary: "뷰 — 회차 요약(원본 business_* 는 백업됨)",
  essays: "다른 앱 소감문(이 저장소 코드 미사용, 기관·참가자 구조 — 스탬프투어 쪽으로 보임)",
  gift_allocations: "다른 앱 기념품 배정(이 저장소 코드 미사용)",
  gift_config: "다른 앱 기념품 설정(이 저장소 코드 미사용)",
  gift_recipients: "다른 앱 기념품 수령(이 저장소 코드 미사용)",
  mail_bulk_done_20261212: "메일 일괄 처리 전 상태 임시 사본(2026-12-12) — 원본은 mail_messages",
  mail_accounts: "메일 연동 계정·토큰(암호문) — 다시 연결하면 됨, integration_tokens 와 같은 이유",
  menu_visit_logs: "메뉴 접속 기록(로그)",
  recruitment_notify_log: "채용 로그인 알림 30분 중복 방지 기록(로그)",
};

// backup_logs 는 이 엔진이 유일하게 쓰는 테이블입니다.
const LOG_TABLE = "backup_logs";

// Supabase 는 1회 응답 행 수에 상한이 있어 페이지네이션으로 전량을 읽습니다.
const DEFAULT_PAGE_SIZE = 1000;

export type TableDump = {
  table: string;
  rows: number;
  // 읽기 실패(테이블 없음 등) 시 사유. 있으면 rows 는 0이고 JSON 도 만들지 않습니다.
  error?: string;
  // 가림 처리(BACKUP_MASKED_COLUMNS)한 값 개수
  masked?: number;
};

export type BackupSummary = {
  ok: boolean;
  logId: string | null;
  tableCount: number;
  totalRows: number;
  fileName: string | null;
  fileSizeBytes: number | null;
  driveFileId: string | null;
  // 읽지 못한 테이블(있어도 백업 자체는 성공 처리 — 나머지는 정상 보관됨)
  skipped: TableDump[];
  errorMessage: string | null;
  elapsedMs: number;
};

// --- KST 파일명 -------------------------------------------------------
// "동업자씨_백업_YYYY-MM-DD_HHmm.zip". KST 는 UTC+9 고정(DST 없음)이라
// UTC ms 에 +9h 후 getUTC* 로 읽으면 서버 로케일과 무관하게 동일합니다.
export function backupFileName(now: Date): string {
  const k = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const p2 = (n: number) => String(n).padStart(2, "0");
  const d = `${k.getUTCFullYear()}-${p2(k.getUTCMonth() + 1)}-${p2(k.getUTCDate())}`;
  const t = `${p2(k.getUTCHours())}${p2(k.getUTCMinutes())}`;
  return `동업자씨_백업_${d}_${t}.zip`;
}

// --- 테이블 덤프 ------------------------------------------------------
// 정렬 컬럼이 테이블마다 달라(id / created_at / 없음) OFFSET 페이지네이션이
// 불안정해지지 않도록 사용 가능한 컬럼을 순서대로 시도합니다.
const ORDER_CANDIDATES = ["id", "created_at", null] as const;

// 행이 큰 테이블은 한 번에 적게 읽습니다. mail_messages 는 행당 평균 약 90KB(본문 HTML)라
//   1000행씩 읽으면 DB statement timeout 으로 2026-10-31·11-07 백업에서 통째로 빠졌습니다.
const PAGE_SIZE_BY_TABLE: Readonly<Record<string, number>> = { mail_messages: 100 };

async function fetchAll(table: string): Promise<Record<string, unknown>[]> {
  let orderBy: string | null | undefined;
  const out: Record<string, unknown>[] = [];
  const PAGE_SIZE = PAGE_SIZE_BY_TABLE[table] ?? DEFAULT_PAGE_SIZE;

  for (let from = 0; ; from += PAGE_SIZE) {
    let page: Record<string, unknown>[] | null = null;
    let lastError: string | null = null;

    // 첫 페이지에서 유효한 정렬 컬럼을 확정하고, 이후 페이지는 그대로 재사용.
    const candidates =
      orderBy === undefined ? ORDER_CANDIDATES : ([orderBy] as const);

    for (const col of candidates) {
      let q = supabaseAdmin
        .from(table)
        .select("*")
        .range(from, from + PAGE_SIZE - 1);
      if (col) q = q.order(col, { ascending: true });
      const { data, error } = await q;
      if (error) {
        lastError = error.message;
        continue; // 다음 정렬 후보로 폴백
      }
      orderBy = col;
      page = (data ?? []) as Record<string, unknown>[];
      break;
    }

    if (page === null) {
      throw new Error(lastError ?? "알 수 없는 조회 오류");
    }
    out.push(...page);
    if (page.length < PAGE_SIZE) break;
  }

  return out;
}

// --- Google 서비스 계정 키 정규화 --------------------------------------
// GDRIVE_SA_KEY 에 들어올 수 있는 형태가 여러 가지라 방어적으로 처리합니다.
//   (a) 서비스 계정 JSON 전문(콘솔에서 받은 파일 내용 그대로)
//   (b) private_key 값만 (PEM)
// 어느 쪽이든 환경변수에 한 줄로 들어가면서 개행이 리터럴 "\n" 으로
// 이스케이프되는 경우가 많고, 그대로 두면 PEM 파싱이
// `error:1E08010C:DECODER routines::unsupported` 로 실패합니다.
//
// ⚠️ 이 모듈의 어떤 로그·반환값에도 키 내용 자체는 절대 담지 않습니다.
//    (길이·마커 유무 같은 메타정보만 진단에 사용)

const PEM_BEGIN = "-----BEGIN PRIVATE KEY-----";
const PEM_END = "-----END PRIVATE KEY-----";

export type KeyDiagnostics = {
  // 환경변수 원본 길이(문자 수). 값 자체는 포함하지 않습니다.
  rawLength: number;
  // JSON 전문으로 파싱됐는지. false 면 PEM 단독으로 간주.
  jsonParsed: boolean;
  // 정규화 후 PEM 이 BEGIN 마커로 시작하는지.
  hasBeginMarker: boolean;
  // JSON 의 client_email 과 GDRIVE_SA_EMAIL 일치 여부. JSON 이 아니면 null.
  clientEmailMatches: boolean | null;
};

// 앞뒤 따옴표 제거 — 일부 CLI/대시보드가 값을 통째로 감싸 저장합니다.
function unquote(s: string): string {
  const t = s.trim();
  if (
    t.length >= 2 &&
    ((t.startsWith('"') && t.endsWith('"')) ||
      (t.startsWith("'") && t.endsWith("'")))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

// PEM 본문 정규화 — 리터럴 \n → 실제 개행, \r 제거, 앞뒤 공백 정리.
//   * 이미 실제 개행인 키는 그대로 보존됩니다(치환 대상이 없으므로).
function normalizePem(raw: string): string {
  return unquote(raw)
    .replace(/\\r\\n/g, "\n") // 리터럴 "\r\n"
    .replace(/\\n/g, "\n") // 리터럴 "\n"
    .replace(/\r/g, "") // 실제 CR(윈도우 줄바꿈 잔재)
    .trim();
}

export type ResolvedServiceAccount = {
  privateKey: string;
  // JSON 전문에서 읽은 client_email. PEM 단독이면 null.
  clientEmail: string | null;
  diag: KeyDiagnostics;
};

// GDRIVE_SA_KEY → 사용 가능한 PEM. 형식이 어긋나면 명확한 메시지로 throw.
export function resolveServiceAccountKey(
  raw: string,
  expectedEmail: string | null | undefined
): ResolvedServiceAccount {
  const rawLength = raw.length;
  const unquoted = unquote(raw);

  // (a) JSON 전문 시도 — 실패해도 throw 하지 않고 (b) 로 넘어갑니다.
  let jsonParsed = false;
  let pemSource = unquoted;
  let clientEmail: string | null = null;
  if (unquoted.startsWith("{")) {
    try {
      const o = JSON.parse(unquoted) as {
        private_key?: unknown;
        client_email?: unknown;
      };
      if (typeof o?.private_key === "string") {
        jsonParsed = true;
        pemSource = o.private_key;
        clientEmail =
          typeof o.client_email === "string" ? o.client_email : null;
      }
    } catch {
      // JSON 처럼 보였지만 파싱 실패 — PEM 단독으로 계속 시도합니다.
    }
  }

  const privateKey = normalizePem(pemSource);
  const hasBeginMarker = privateKey.startsWith(PEM_BEGIN);
  const clientEmailMatches = clientEmail
    ? clientEmail.trim().toLowerCase() ===
      (expectedEmail ?? "").trim().toLowerCase()
    : null;

  const diag: KeyDiagnostics = {
    rawLength,
    jsonParsed,
    hasBeginMarker,
    clientEmailMatches,
  };

  if (!hasBeginMarker || !privateKey.endsWith(PEM_END)) {
    throw new Error(
      `GDRIVE_SA_KEY 형식 오류 — private_key 가 "${PEM_BEGIN}" 로 시작하고 ` +
        `"${PEM_END}" 로 끝나야 합니다. 서비스 계정 JSON 전문 또는 private_key ` +
        `값을 그대로 붙여넣었는지 확인하세요.`
    );
  }

  return { privateKey, clientEmail, diag };
}

// --- 진단 힌트 --------------------------------------------------------
// 실패 원인을 화면·로그에서 좁힐 수 있도록 메타정보만 한 줄로 요약합니다.
//   * 키 값·client_email 주소 등 실제 내용은 절대 포함하지 않습니다.
//   * 어떤 상황에서도 throw 하지 않습니다(진단이 본 에러를 덮으면 안 됨).
export function describeKeyDiagnostics(): string {
  try {
    const email = process.env.GDRIVE_SA_EMAIL ?? "";
    const raw = process.env.GDRIVE_SA_KEY ?? "";
    const folder = process.env.GDRIVE_BACKUP_FOLDER_ID ?? "";

    const parts: string[] = [
      `SA_EMAIL ${email ? "설정됨" : "미설정"}`,
      `FOLDER_ID ${folder ? "설정됨" : "미설정"}`,
      `SA_KEY 길이 ${raw.length}자`,
    ];
    if (!raw) {
      return `진단: ${parts.join(" · ")}`;
    }

    let diag: KeyDiagnostics;
    try {
      diag = resolveServiceAccountKey(raw, email).diag;
    } catch {
      // 형식 오류로 throw 된 경우에도 메타정보는 다시 계산해 보여줍니다.
      const unquoted = unquote(raw);
      let jsonParsed = false;
      let pemSource = unquoted;
      let clientEmail: string | null = null;
      try {
        const o = JSON.parse(unquoted) as {
          private_key?: unknown;
          client_email?: unknown;
        };
        if (typeof o?.private_key === "string") {
          jsonParsed = true;
          pemSource = o.private_key;
          clientEmail =
            typeof o.client_email === "string" ? o.client_email : null;
        }
      } catch {
        /* PEM 단독 */
      }
      diag = {
        rawLength: raw.length,
        jsonParsed,
        hasBeginMarker: normalizePem(pemSource).startsWith(PEM_BEGIN),
        clientEmailMatches: clientEmail
          ? clientEmail.trim().toLowerCase() === email.trim().toLowerCase()
          : null,
      };
    }

    parts.push(`JSON 파싱 ${diag.jsonParsed ? "성공" : "아님(PEM 단독)"}`);
    parts.push(`PEM BEGIN 마커 ${diag.hasBeginMarker ? "있음" : "없음"}`);
    parts.push(
      `client_email ${
        diag.clientEmailMatches === null
          ? "비교불가(JSON 아님)"
          : diag.clientEmailMatches
            ? "GDRIVE_SA_EMAIL 과 일치"
            : "GDRIVE_SA_EMAIL 과 불일치"
      }`
    );
    return `진단: ${parts.join(" · ")}`;
  } catch {
    return "진단: 수집 실패";
  }
}

// 드라이브 접근 토큰 + 백업 위치(GDRIVE_BACKUP_FOLDER_ID — 공유 드라이브).
//   ZIP 백업과 파일 백업(lib/fileBackupEngine)이 함께 씁니다.
export async function driveAuth(): Promise<{ token: string; folderId: string }> {
  const email = process.env.GDRIVE_SA_EMAIL;
  const rawKey = process.env.GDRIVE_SA_KEY;
  const folderId = process.env.GDRIVE_BACKUP_FOLDER_ID;
  if (!email || !rawKey || !folderId) {
    throw new Error(
      "구글 드라이브 환경변수 미설정 — GDRIVE_SA_EMAIL / GDRIVE_SA_KEY / GDRIVE_BACKUP_FOLDER_ID 를 등록하세요."
    );
  }

  // JSON 전문/PEM 단독 모두 허용. 형식이 어긋나면 여기서 명확히 실패합니다.
  const { privateKey } = resolveServiceAccountKey(rawKey, email);

  const jwt = new JWT({
    email,
    key: privateKey,
    scopes: ["https://www.googleapis.com/auth/drive"],
  });
  const { token } = await jwt.getAccessToken();
  if (!token) throw new Error("구글 인증 토큰 발급에 실패했습니다.");
  return { token, folderId };
}

async function uploadToDrive(
  fileName: string,
  zip: Buffer
): Promise<{ id: string }> {
  const { token, folderId } = await driveAuth();

  // files.create — multipart(메타데이터 + 본문 1회 전송).
  // supportsAllDrives: 공유 드라이브 폴더에도 업로드 가능하도록.
  const boundary = `dongrae-backup-${Date.now().toString(36)}`;
  const meta = {
    name: fileName,
    parents: [folderId],
    mimeType: "application/zip",
  };
  const head = Buffer.from(
    `--${boundary}\r\n` +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      `${JSON.stringify(meta)}\r\n` +
      `--${boundary}\r\n` +
      "Content-Type: application/zip\r\n\r\n",
    "utf8"
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: new Uint8Array(Buffer.concat([head, zip, tail])),
    }
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `드라이브 업로드 실패(${res.status}) ${body.slice(0, 300)}`.trim()
    );
  }
  const json = (await res.json()) as { id?: string };
  if (!json.id) throw new Error("드라이브 업로드 응답에 파일 ID가 없습니다.");
  return { id: json.id };
}

// --- 크기 표기 --------------------------------------------------------
export function fmtBytes(n: number | null | undefined): string {
  if (n == null) return "-";
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

// --- 진행 중 백업 여부 -------------------------------------------------
// 중복 실행 방지용. running 로그가 하나라도 있으면 true.
export async function hasRunningBackup(): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from(LOG_TABLE)
    .select("id")
    .eq("status", "running")
    .limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

// --- ZIP 만들기(업로드 없음) ---------------------------------------------
// runBackup 과 드라이런이 함께 씁니다. DB 는 읽기만 합니다.
export async function buildBackupZip(
  now: Date,
  triggeredBy: string
): Promise<{ buf: Buffer; dumps: TableDump[]; totalRows: number; files: { path: string; bytes: number }[] }> {
  const zip = new JSZip();
  const dumps: TableDump[] = [];
  const files: { path: string; bytes: number }[] = [];
  let totalRows = 0;

  for (const table of BACKUP_TABLES) {
    try {
      const rows = await fetchAll(table);
      const masked = applyMask(table, rows);
      const json = JSON.stringify(rows, null, 2);
      zip.file(`tables/${table}.json`, json);
      files.push({ path: `tables/${table}.json`, bytes: Buffer.byteLength(json) });
      dumps.push(masked > 0 ? { table, rows: rows.length, masked } : { table, rows: rows.length });
      totalRows += rows.length;
    } catch (e) {
      // 개별 테이블 실패는 격리 — 나머지는 정상 보관하고 manifest 에 기록.
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[backup] ${table} 읽기 실패:`, msg);
      dumps.push({ table, rows: 0, error: msg });
    }
  }

  const manifest = {
    generated_at: now.toISOString(),
    triggered_by: triggeredBy,
    table_count: dumps.filter((d) => !d.error).length,
    total_rows: totalRows,
    masked_columns: maskedColumnsList(),
    tables: dumps,
  };
  const manifestJson = JSON.stringify(manifest, null, 2);
  zip.file("manifest.json", manifestJson);
  files.push({ path: "manifest.json", bytes: Buffer.byteLength(manifestJson) });
  const readme = readmeText(now);
  zip.file("README.txt", readme);
  files.push({ path: "README.txt", bytes: Buffer.byteLength(readme) });

  const buf = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return { buf, dumps, totalRows, files };
}

// --- 드라이런 -----------------------------------------------------------
// 드라이브 업로드·backup_logs 기록·슬랙 없이 zip 을 만들어 내용 목록만 돌려줍니다.
export async function dryRunBackup(): Promise<{
  zipBytes: number;
  totalRows: number;
  files: { path: string; bytes: number }[];
  dumps: TableDump[];
  maskedColumns: ReturnType<typeof maskedColumnsList>;
}> {
  const { buf, dumps, totalRows, files } = await buildBackupZip(new Date(), "dry-run");
  return { zipBytes: buf.length, totalRows, files, dumps, maskedColumns: maskedColumnsList() };
}

// --- 메인 -------------------------------------------------------------
// triggeredBy: "cron" | "manual" | "수동(홍길동)" 등 자유 문자열.
export async function runBackup(triggeredBy: string): Promise<BackupSummary> {
  const startedAt = Date.now();
  const now = new Date();
  const fileName = backupFileName(now);

  // 1) running 로그 선행 기록 — 실패해도 백업은 진행(로그는 부가정보).
  let logId: string | null = null;
  {
    const { data, error } = await supabaseAdmin
      .from(LOG_TABLE)
      .insert({ status: "running", triggered_by: triggeredBy })
      .select("id")
      .single();
    if (error) {
      console.warn("[backup] running 로그 기록 실패:", error.message);
    } else {
      logId = String((data as { id: string }).id);
    }
  }

  const finish = async (
    patch: Record<string, unknown>
  ): Promise<void> => {
    if (!logId) return;
    const { error } = await supabaseAdmin
      .from(LOG_TABLE)
      .update({ ...patch, finished_at: new Date().toISOString() })
      .eq("id", logId);
    if (error) console.warn("[backup] 완료 로그 기록 실패:", error.message);
  };

  try {
    // 2) 테이블별 덤프(칸 가림 포함) → ZIP
    const { buf, dumps, totalRows } = await buildBackupZip(now, triggeredBy);
    const okDumps = dumps.filter((d) => !d.error);

    // 3) 드라이브 업로드
    const { id: driveFileId } = await uploadToDrive(fileName, buf);

    const skipped = dumps.filter((d) => d.error);

    // 3-1) 보관 규칙 정리(lib/backupRetention) — 업로드가 성공한 뒤에만. 실패해도
    //   백업은 성공으로 둡니다. 정상 정리 결과(지운 파일 이름 등)는 notes(회색 보조
    //   글씨), 정리 실패만 error_message(빨간 오류)에 남깁니다.
    let retentionNoteText: string | null = null;
    let retentionError: string | null = null;
    let retentionSlack = false; // 슬랙은 실제로 지웠거나 실패했을 때만
    try {
      const { token, folderId } = await driveAuth();
      const r = await applyRetention({ token, folderId, now, protectIds: [driveFileId], live: retentionIsLive(now) });
      const line = retentionNote(r);
      if (r.failed.length > 0) retentionError = line;
      else retentionNoteText = line;
      retentionSlack = r.trashed.length > 0 || r.failed.length > 0;
    } catch (e) {
      retentionError = `보관 정리 실패: ${e instanceof Error ? e.message : String(e)}`;
      retentionSlack = true;
    }

    const errors = [
      skipped.length > 0 ? `일부 테이블 제외: ${skipped.map((s) => s.table).join(", ")}` : null,
      retentionError,
    ].filter(Boolean);
    await finish({
      status: "success",
      table_count: okDumps.length,
      total_rows: totalRows,
      file_name: fileName,
      file_size_bytes: buf.length,
      drive_file_id: driveFileId,
      error_message: errors.length > 0 ? errors.join("\n") : null,
      notes: retentionNoteText,
    });

    // 4) 슬랙 — 완전 격리(sendSlack 은 throw 하지 않음).
    await sendSlack(
      "SLACK_WEBHOOK_ADMIN",
      `✅ 백업 완료 (${okDumps.length}테이블 · ${totalRows.toLocaleString("ko-KR")}행 · ${fmtBytes(buf.length)})\n` +
        `파일: ${fileName}\n트리거: ${triggeredBy}` +
        (skipped.length > 0
          ? `\n⚠️ 제외된 테이블: ${skipped.map((s) => s.table).join(", ")}`
          : "") +
        (retentionSlack ? `\n🗂️ ${retentionError ?? retentionNoteText}` : "")
    );

    return {
      ok: true,
      logId,
      tableCount: okDumps.length,
      totalRows,
      fileName,
      fileSizeBytes: buf.length,
      driveFileId,
      skipped,
      errorMessage: null,
      elapsedMs: Date.now() - startedAt,
    };
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e);
    // 구글 인증 실패는 원인이 대부분 키 형식이라 진단 힌트를 함께 남깁니다.
    // (메타정보만 — 키 값은 포함되지 않습니다)
    const msg = `${raw}\n${describeKeyDiagnostics()}`;
    await finish({ status: "failed", error_message: msg });
    await sendSlack(
      "SLACK_WEBHOOK_ADMIN",
      `🚨 백업 실패 — ${raw}\n${describeKeyDiagnostics()}\n트리거: ${triggeredBy}`
    );
    return {
      ok: false,
      logId,
      tableCount: 0,
      totalRows: 0,
      fileName: null,
      fileSizeBytes: null,
      driveFileId: null,
      skipped: [],
      errorMessage: msg,
      elapsedMs: Date.now() - startedAt,
    };
  }
}

// --- 이력 조회 --------------------------------------------------------
export type BackupLog = {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  table_count: number | null;
  total_rows: number | null;
  file_name: string | null;
  file_size_bytes: number | null;
  drive_file_id: string | null;
  error_message: string | null;
  notes: string | null; // 정상 비고(보관 정리 결과 등) — 화면에 회색 보조 글씨
  triggered_by: string;
};

export async function listBackupLogs(limit = 50): Promise<BackupLog[]> {
  const { data, error } = await supabaseAdmin
    .from(LOG_TABLE)
    .select("*")
    .order("started_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []) as BackupLog[];
}
