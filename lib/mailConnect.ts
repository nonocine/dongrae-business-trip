// 메일 연결(OAuth) 시작·콜백이 함께 쓰는 것 — 서버 전용.
//   * 연결 확인 쿠키: 시작할 때 nonce·종류·직원 id·돌아갈 곳을 서명해 httpOnly 쿠키로 두고,
//     구글이 돌려준 state(nonce)와 맞춰 봅니다(CSRF·다른 사람 콜백 끼워 넣기 방지). 10분 유효.
//   * 누가 무엇을 연결할 수 있나
//     - 개인: 구글로 로그인한 재직 직원 본인 계정만(로그인 이메일 = 연결한 Gmail 주소).
//     - 공용: M0(관장·부장·master)만, 그리고 공용 주소(sharedMailAddress)만.
import { getGoogleSession } from "@/app/actions";
import { ctxIsM0, resolveAuthContext } from "@/lib/authContext";
import type { MailAccountKind } from "@/lib/mailAccounts";

export const MAIL_CONNECT_COOKIE = "dongrae_mail_connect";
export const MAIL_CONNECT_MAX_AGE = 600;

export type MailConnectState = {
  nonce: string;
  kind: MailAccountKind;
  driverId: string | null;
  email: string; // 시작한 사람의 로그인 이메일
  next: string;
  exp: number;
};

export type MailConnectActor = { email: string; driverId: string | null; name: string; isM0: boolean };

// 지금 로그인한 사람 — 메일 연결은 구글 로그인 세션이 있어야 합니다(본인 이메일 확인용).
export async function mailConnectActor(): Promise<MailConnectActor | null> {
  const g = await getGoogleSession();
  if (!g) return null;
  const ctx = await resolveAuthContext(g, null);
  return { email: g.email.toLowerCase(), driverId: g.driverId, name: g.driverName ?? g.name, isM0: ctxIsM0(ctx) };
}

export { safeMailNext } from "@/lib/mailConnectPure";

// 결과 코드 → 화면 문구(?mail_connect=…).
// 크롬에 구글 계정이 여러 개 로그인돼 있으면 계정 선택 단계에서 구글이 오류를 내는 일이 있습니다.
export const MAIL_CONNECT_MULTI_ACCOUNT_HINT = "크롬에 구글 계정이 여러 개 로그인돼 있으면 시크릿 창에서 다시 해 보세요.";

export const MAIL_CONNECT_MESSAGES: Record<string, string> = {
  ok: "메일을 연결했습니다.",
  login_required: "구글 계정으로 로그인한 뒤 연결해 주세요(비밀번호·PIN 로그인으로는 연결할 수 없습니다).",
  no_staff: "직원 정보와 연결된 구글 계정만 개인 메일을 연결할 수 있습니다.",
  forbidden: "공용 계정 연결은 관장·부장만 할 수 있습니다.",
  state: "연결 요청이 만료되었거나 맞지 않습니다. 다시 눌러 주세요.",
  denied: `구글 화면에서 허용하지 않아 연결하지 않았습니다. ${MAIL_CONNECT_MULTI_ACCOUNT_HINT}`,
  google_error: `구글 연결 화면에서 오류가 나 연결하지 못했습니다. ${MAIL_CONNECT_MULTI_ACCOUNT_HINT}`,
  scope: "메일 읽기 권한에 체크하지 않아 연결하지 않았습니다. 다시 눌러 권한을 모두 허용해 주세요.",
  send_scope: "공용 계정은 메일 보내기 권한도 필요합니다. 다시 눌러 권한을 모두 허용해 주세요.",
  wrong_email: "로그인한 본인 계정이 아닌 다른 구글 계정을 골랐습니다. 본인 계정으로 다시 연결해 주세요.",
  wrong_shared: "공용 계정 주소가 아닙니다. 공용 계정으로 다시 골라 주세요.",
  no_refresh: "구글이 장기 권한을 주지 않았습니다. 구글 계정 > 보안 > 서드파티 앱에서 이 앱을 지운 뒤 다시 연결해 주세요.",
  conflict: "이미 다른 용도(공용/다른 직원)로 연결된 주소입니다.",
  config: "서버 설정(구글 클라이언트·암호화 키)이 없어 연결하지 못했습니다. 관리자에게 알려 주세요.",
  error: "연결 중 오류가 났습니다. 잠시 뒤 다시 시도해 주세요.",
};
