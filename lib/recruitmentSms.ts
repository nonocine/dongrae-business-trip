import { DEFAULT_INTERVIEW_NOTE, fmtInterviewDate, type InterviewSchedule } from "./recruitmentInterviewSchedule";
// =====================================================================
// 채용 문자 (2026-12) — 문구 서식·대상 고르기 (순수 함수, 서버·화면·테스트 공용)
//
//   · 자동: 지원서 처음 제출 때 접수 안내(receipt). (2026-12 제출 후 지원자 수정 불가)
//   · 관리자 예외: 심사 화면 [작성 중으로 되돌리기] 뒤 M0 가 확인하고 보내는 수정 열림 안내(reopen).
//   · 수동 일괄(심사 화면 [문자 보내기]): 대상 × 서식.
//       대상  screening_passed  서류 합격자(서류 합격 이후 단계 전부)
//             screening_failed  서류 불합격자
//             interview         면접 대상자(서류 합격, 아직 면접 결과 없음 = screening_passed)
//             final_passed      최종 합격자
//             selected          선택한 지원자
//       서식  screening_result  서류 결과(합격/불합격 문구를 그 사람 상태로)
//             interview_notice  면접 안내(일시·장소는 공고 값)
//             final_result      최종 결과(합격/불합격 문구를 그 사람 상태로)
//     그 사람 상태에 맞는 문구가 없으면(예: 결과 미정) 건너뜁니다.
//   · 심사위원 로그인 안내(judge_login) — 위원 배정 화면.
//   실제 발송은 lib/sms/sendOne(sendLoggedSms)이 하고, 지원자별 기록은 recruitment_sms_logs.
// =====================================================================

export const RECRUITMENT_SMS_SENDER = "0519880924";
export const RECRUITMENT_SMS_PROGRAM = "recruitment";

export type RecruitmentSmsTemplate =
  | "receipt"
  | "reopen"
  | "screening_result"
  | "interview_notice"
  | "final_result"
  | "judge_login";

export type BulkSmsTemplate = Exclude<RecruitmentSmsTemplate, "receipt" | "reopen" | "judge_login">;

export const RECRUITMENT_SMS_TEMPLATE_LABEL: Record<RecruitmentSmsTemplate, string> = {
  receipt: "접수 안내(자동)",
  reopen: "지원서 수정 열림 안내",
  screening_result: "서류 결과",
  interview_notice: "면접 안내",
  final_result: "최종 결과",
  judge_login: "심사위원 로그인 안내",
};

export const BULK_SMS_TEMPLATES: { key: BulkSmsTemplate; label: string; hint: string }[] = [
  { key: "screening_result", label: "서류 결과", hint: "서류 합격·불합격 문구를 각자 상태에 맞춰" },
  { key: "interview_notice", label: "면접 안내", hint: "면접 일시·장소는 공고에 적힌 값" },
  { key: "final_result", label: "최종 결과", hint: "최종 합격·불합격 문구를 각자 상태에 맞춰" },
];

export type SmsTarget =
  | "screening_passed"
  | "screening_failed"
  | "interview"
  | "final_passed"
  | "selected";

export const SMS_TARGETS: { key: SmsTarget; label: string }[] = [
  { key: "screening_passed", label: "서류 합격자" },
  { key: "screening_failed", label: "서류 불합격자" },
  { key: "interview", label: "면접 대상자" },
  { key: "final_passed", label: "최종 합격자" },
  { key: "selected", label: "선택한 지원자" },
];

const PASSED_SCREENING = [
  "screening_passed",
  "interview_passed",
  "interview_failed",
  "final_passed",
  "final_rejected",
];

export function isInTarget(target: SmsTarget, status: string, selected: boolean): boolean {
  switch (target) {
    case "screening_passed":
      return PASSED_SCREENING.includes(status);
    case "screening_failed":
      return status === "screening_failed";
    case "interview":
      return status === "screening_passed";
    case "final_passed":
      return status === "final_passed";
    case "selected":
      return selected && status !== "draft";
  }
}

export type SmsPostingInfo = {
  title: string;
  interview_datetime: string | null;
  interview_location: string | null;
  // 면접 개인별 시간 배정(2026-12) — 있으면 면접 안내에 그 사람 시간이 들어갑니다.
  schedule?: InterviewSchedule | null;
};

const HEAD = "[동래구청소년센터]";

// 문구 머리 — "[동래구청소년센터] 채용 ○○ 안내 — " (2026-12).
//   문자 이력 화면은 모든 직원에게 앞 20자를 보여 주므로, 지원자·위원 이름이 그 안에 오지 않게
//   서식 이름을 먼저 둡니다(머리만 22자 이상).
export function smsHead(kind: string): string {
  return `${HEAD} 채용 ${kind} 안내 — `;
}

// 서식 → 그 사람에게 보낼 문구. 상태에 맞는 문구가 없으면 { skip }.
export function bulkSmsText(
  template: BulkSmsTemplate,
  person: { name: string; status: string; slotTime?: string | null },
  posting: SmsPostingInfo
): { text: string } | { skip: string } {
  const name = person.name.trim() || "지원자";
  const title = posting.title.trim();
  if (template === "screening_result") {
    if (PASSED_SCREENING.includes(person.status))
      return {
        text: `${smsHead("서류 결과")}${name}님, ${title} 서류전형에 합격하셨습니다. 면접 일정은 따로 안내해 드리겠습니다.`,
      };
    if (person.status === "screening_failed")
      return {
        text: `${smsHead("서류 결과")}${name}님, ${title} 서류전형 결과 아쉽게도 합격하지 못하셨습니다. 지원해 주셔서 감사합니다.`,
      };
    return { skip: "서류 결과가 아직 없음" };
  }
  if (template === "interview_notice") {
    if (!PASSED_SCREENING.includes(person.status)) return { skip: "서류 합격자가 아님" };
    const sch = posting.schedule ?? null;
    if (sch) {
      if (!person.slotTime) return { skip: "면접 시간이 배정되지 않음" };
      const place = sch.place || (posting.interview_location ?? "").trim();
      return {
        text:
          `${smsHead("면접")}${name}님, ${title} 서류전형에 합격하셨습니다. 면접을 안내해 드립니다.\n` +
          `일시: ${fmtInterviewDate(sch.date)} ${person.slotTime}\n` +
          (place ? `장소: ${place}\n` : "") +
          (sch.note || DEFAULT_INTERVIEW_NOTE) +
          "\n면접일정은 동래구청소년센터 홈페이지 채용공고 게시판을 확인해 주세요.",
      };
    }
    const when = (posting.interview_datetime ?? "").trim();
    const where = (posting.interview_location ?? "").trim();
    if (!when) return { skip: "공고에 면접 일시가 없음" };
    return {
      text:
        `${smsHead("면접")}${name}님, ${title} 면접을 안내해 드립니다.\n` +
        `일시: ${when}\n` +
        (where ? `장소: ${where}\n` : "") +
        "신분증을 지참하시고 10분 전까지 와 주세요.",
    };
  }
  // final_result
  if (person.status === "final_passed")
    return {
      text: `${smsHead("최종 결과")}${name}님, ${title}에 최종 합격하셨습니다. 축하드립니다. 임용 관련 사항은 따로 연락드리겠습니다.`,
    };
  if (person.status === "final_rejected" || person.status === "interview_failed")
    return {
      text: `${smsHead("최종 결과")}${name}님, ${title} 최종 결과 아쉽게도 합격하지 못하셨습니다. 지원해 주셔서 감사합니다.`,
    };
  return { skip: "최종 결과가 아직 없음" };
}

// "12/16 15:00" — KST.
export function kstShortDateTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const d = new Date(t + 9 * 3600 * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hh}:${mm}`;
}

// "12월 16일 15시" — 분이 있으면 "15시 30분". KST.
export function kstMonthDayHour(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const d = new Date(t + 9 * 3600 * 1000);
  const m = d.getUTCMinutes();
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${d.getUTCHours()}시${m ? ` ${m}분` : ""}`;
}

// 지원서 처음 제출 때 자동 접수 안내(2026-12 문구).
//   문자는 본인 휴대폰으로만 가므로 접수번호 전체(recruitment_applicants.applicant_number)를 넣습니다.
//   (접수 확인 메일은 전달·노출 가능성이 있어 끝 4자리만 — apply/actions.ts)
export function receiptSmsText(input: {
  name: string;
  applicantNumber: string;
  applicationEnd: string;
  myUrl: string; // 내 지원서 주소
}): string {
  return (
    `${smsHead("접수")}${input.name.trim() || "지원자"}님 지원서가 접수되었습니다. 접수번호 ${input.applicantNumber.trim()}. ` +
    `내 지원서 확인: ${input.myUrl}`
  );
}

// 관리자가 [작성 중으로 되돌리기] 한 뒤 보내는 안내(M0 확인 후 발송).
//   머리는 "채용 수정 안내 — "(22자) — 이름이 앞 20자 안에 오지 않게(문자 이력 화면 규칙).
export function reopenSmsText(input: {
  name: string;
  applicationEnd: string;
  applyUrl: string; // 지원서 작성 주소
}): string {
  return (
    `${smsHead("수정")}${input.name.trim() || "지원자"}님 요청하신 지원서 수정이 열렸어요. ` +
    `${kstMonthDayHour(input.applicationEnd)}까지 다시 제출해 주세요: ${input.applyUrl}`
  );
}

export function judgeLoginSmsText(input: { name: string; title: string; url: string }): string {
  return (
    `${smsHead("심사위원 로그인")}${input.name.trim()} 위원님, ${input.title} 면접 채점 로그인 주소입니다. ` +
    `이름과 휴대폰 번호로 로그인해 주세요: ${input.url}`
  );
}

// sendLoggedSms 와 같은 휴대폰 번호 규칙(010… 등 01x 10~11자리). 숫자만 남겨 판단.
export function smsPhoneProblem(raw: string | null | undefined): "no_phone" | "invalid_phone" | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (!digits) return "no_phone";
  return /^01[0-9]{8,9}$/.test(digits) ? null : "invalid_phone";
}

export const SMS_SKIP_LABEL: Record<"no_phone" | "invalid_phone", string> = {
  no_phone: "번호 없음",
  invalid_phone: "번호 형식 오류",
};
