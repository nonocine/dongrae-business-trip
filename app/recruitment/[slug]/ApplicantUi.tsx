import Link from "next/link";
import type { ReactNode } from "react";

// =====================================================================
// 지원자 화면 공용 부품 (2026-12 리디자인) — 공고 상세·본인 확인·지원서 작성·내 지원서.
//   · 휴대폰 우선(390px), PC 에서는 가운데 최대 폭 480px 로 같은 모양.
//   · 흰 바탕 + 회색 면(#F2F4F6 / 카드 #F9FAFB, 모서리 20px)으로만 구역 구분.
//     테두리 선·그라데이션 띠·왼쪽 색 막대 없음.
//   · 글자 #191F28 / #4E5968 / #6B7684, 강조 #1B64DA(연한 #E8F1FF), 완료 #12A150(#E7F7EE).
//   · 버튼은 화면 아래 고정, 높이 56px·모서리 16px. 아이콘은 선 아이콘(Lucide 모양), 이모지 없음.
//   서버·클라이언트 양쪽에서 쓰는 순수 표시 부품(상태 없음).
// =====================================================================

export const C = {
  ink: "text-[#191F28]",
  sub: "text-[#4E5968]",
  desc: "text-[#6B7684]",
};

// 주 버튼 / 보조 버튼 / 카카오 버튼 — 높이 56, 모서리 16.
export const btnMain =
  "inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#1B64DA] px-5 text-[17px] font-bold text-white transition active:scale-[0.99] disabled:bg-[#B0C9F2] disabled:cursor-not-allowed";
export const btnSub =
  "inline-flex h-14 items-center justify-center gap-2 rounded-2xl bg-[#F2F4F6] px-5 text-base font-bold text-[#333D4B] transition active:scale-[0.99] disabled:text-[#B0B8C1] disabled:cursor-not-allowed";
export const btnKakao =
  "inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#FEE500] text-[17px] font-bold text-[#191919]";

// 입력칸 — 높이 56, 모서리 14. 늘 1px #D1D6DB 테두리 + #F9FAFB 바탕(2026-12).
//   누르면 2px #1B64DA(테두리 1px + 같은 색 링 1px — 칸 크기가 흔들리지 않게) + 흰 바탕.
//   오류(aria-invalid)는 2px #E5484D. 읽기 전용은 포커스 색 없음.
export const fieldCls =
  "block h-14 w-full rounded-[14px] border border-[#D1D6DB] bg-[#F9FAFB] px-4 text-[17px] text-[#191F28] outline-none transition placeholder:text-[#8B95A1] focus:border-[#1B64DA] focus:bg-white focus:ring-1 focus:ring-[#1B64DA] aria-[invalid=true]:border-[#E5484D] aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-[#E5484D] read-only:focus:border-[#D1D6DB] read-only:focus:bg-[#F9FAFB] read-only:focus:ring-0 disabled:opacity-100";

// 고르는 버튼(성별·서명 방식 등) — 안 고른 것도 1px 테두리, 고른 것은 2px 파랑 + 연한 파랑 바탕 + 굵게.
export function choiceCls(selected: boolean): string {
  return `h-14 rounded-[14px] text-[17px] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B64DA] disabled:cursor-default ${
    selected
      ? "border border-[#1B64DA] bg-[#E8F1FF] font-bold text-[#1B64DA] ring-1 ring-[#1B64DA]"
      : "border border-[#D1D6DB] bg-white font-medium text-[#4E5968]"
  }`;
}
export const fieldLabelCls = "mb-2 block text-sm font-medium text-[#4E5968]";

// 화면 틀 — 가운데 480px, 아래 고정 버튼 자리만큼 여백.
// 화면 틀 — 크기별 배치(2026-12):
//   · 휴대폰(768px 미만): 가운데 최대 480px, 아래 고정 버튼 자리만큼 여백.
//   · 태블릿(768~1023px): 같은 휴대폰 배치, 최대 640px.
//   · PC(1024px 이상): layout 에 따라
//       wide  — 최대 1080px(공고 상세·지원서 작성은 안에서 두 칸으로 나눔)
//       card480 / card560 — 회색 바탕 가운데 흰 카드(본인 확인 480px, 내 지원서 560px)
//   Tailwind 가 클래스를 찾을 수 있게 배치마다 글자 그대로 적습니다.
export type ScreenLayout = "wide" | "card480" | "card560";
const SCREEN_OUTER: Record<ScreenLayout, string> = {
  wide: "min-h-dvh w-full bg-white text-[#191F28]",
  card480: "min-h-dvh w-full bg-white text-[#191F28] lg:bg-[#F2F4F6] lg:py-16",
  card560: "min-h-dvh w-full bg-white text-[#191F28] lg:bg-[#F2F4F6] lg:py-16",
};
const SCREEN_INNER: Record<ScreenLayout, string> = {
  wide: "mx-auto w-full max-w-[480px] md:max-w-[640px] lg:max-w-[1080px] lg:px-8 lg:pb-20",
  card480:
    "mx-auto w-full max-w-[480px] md:max-w-[640px] lg:max-w-[480px] lg:overflow-hidden lg:rounded-[28px] lg:bg-white lg:pb-10 lg:shadow-[0_8px_32px_rgba(0,0,0,0.06)]",
  card560:
    "mx-auto w-full max-w-[480px] md:max-w-[640px] lg:max-w-[560px] lg:overflow-hidden lg:rounded-[28px] lg:bg-white lg:pb-10 lg:shadow-[0_8px_32px_rgba(0,0,0,0.06)]",
};
export function Screen({
  children,
  layout = "wide",
  bottomSpace = true,
}: {
  children: ReactNode;
  layout?: ScreenLayout;
  bottomSpace?: boolean;
}) {
  return (
    <div className={SCREEN_OUTER[layout]}>
      <div
        className={`${SCREEN_INNER[layout]} ${
          bottomSpace ? "pb-[calc(112px+env(safe-area-inset-bottom))]" : "pb-8"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

// 작은 상단바 — 뒤로(링크) · 가운데 글 · 오른쪽 칸.
export function TopBar({
  backHref,
  backLabel = "뒤로",
  onBack,
  center,
  right,
}: {
  backHref?: string;
  backLabel?: string;
  // 있으면 링크 대신 버튼(지원서 작성 — 저장하고 나가기).
  onBack?: () => void;
  center?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-20 flex h-14 items-center justify-between bg-white/95 px-3 backdrop-blur">
      <div className="flex w-[88px] items-center">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={backLabel}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[#191F28] active:bg-[#F2F4F6]"
          >
            <Icon name="chevronLeft" size={24} />
          </button>
        ) : backHref ? (
          <Link
            href={backHref}
            aria-label={backLabel}
            className="flex h-11 w-11 items-center justify-center rounded-full text-[#191F28] active:bg-[#F2F4F6]"
          >
            <Icon name="chevronLeft" size={24} />
          </Link>
        ) : null}
      </div>
      <div className="min-w-0 flex-1 truncate text-center text-[15px] font-medium text-[#4E5968]">{center}</div>
      <div className="flex min-w-[88px] items-center justify-end">{right}</div>
    </div>
  );
}

// 화면 아래 고정 버튼 줄(휴대폰·태블릿).
//   PC(1024px 이상)에서는 desktop 에 따라
//     hide   — 숨김(그 화면이 PC 용 버튼을 따로 그림: 공고 상세 오른쪽 카드, 지원서 입력 칸 아래)
//     inline — 고정을 풀고 카드 안 맨 아래에 놓음(본인 확인·내 지원서)
export function BottomBar({
  children,
  above,
  desktop = "inline",
}: {
  children: ReactNode;
  above?: ReactNode;
  desktop?: "hide" | "inline";
}) {
  return (
    <div
      className={
        desktop === "hide"
          ? "fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur lg:hidden"
          : "fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur lg:static lg:bg-transparent lg:backdrop-blur-none"
      }
    >
      <div className="mx-auto w-full max-w-[480px] px-5 pb-[max(20px,env(safe-area-inset-bottom))] pt-3 md:max-w-[640px] lg:max-w-none lg:px-10 lg:pb-0 lg:pt-10">
        {above}
        <div className="flex gap-2">{children}</div>
      </div>
    </div>
  );
}

export function Badge({ tone = "gray", children }: { tone?: "blue" | "gray" | "green" | "red" | "orange"; children: ReactNode }) {
  const cls =
    tone === "blue"
      ? "bg-[#E8F1FF] text-[#1B64DA]"
      : tone === "green"
        ? "bg-[#E7F7EE] text-[#12A150]"
        : tone === "red"
          ? "bg-[#FFEEEE] text-[#D22030]"
          : tone === "orange"
            ? "bg-[#FFF3E0] text-[#C25E00]"
            : "bg-[#F2F4F6] text-[#4E5968]";
  return <span className={`inline-flex items-center rounded-lg px-2.5 py-[5px] text-[13px] font-bold ${cls}`}>{children}</span>;
}

// 회색 카드(#F9FAFB, 모서리 20).
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-[20px] bg-[#F9FAFB] p-5 ${className}`}>{children}</div>;
}

// 카드 안 한 줄(왼쪽 설명 · 오른쪽 값).
export function InfoRow({ label, children, strong = false }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 text-[15px]">
      <span className="shrink-0 text-[#6B7684]">{label}</span>
      <span className={`min-w-0 break-keep text-right ${strong ? "font-bold" : "font-medium"}`}>{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------------
// 선 아이콘 — Lucide(ISC) 모양, 24 격자·선 2. 색은 currentColor.
// ---------------------------------------------------------------------
const ICON_PATHS = {
  chevronLeft: ["M15 18l-6-6 6-6"],
  chevronRight: ["M9 18l6-6-6-6"],
  chevronDown: ["M6 9l6 6 6-6"],
  share: ["M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7", "M16 6l-4-4-4 4", "M12 2v13"],
  check: ["M20 6L9 17l-5-5"],
  save: ["M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z", "M17 21v-8H7v8", "M7 3v5h8"],
  pencil: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"],
  fileDown: ["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z", "M14 2v6h6", "M12 18v-6", "M9 15l3 3 3-3"],
  download: ["M12 3v12", "M7 10l5 5 5-5", "M5 21h14"],
  alert: ["M12 9v4", "M12 17h.01", "M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"],
  clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
  user: ["M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", "M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z"],
  upload: ["M12 15V3", "M7 8l5-5 5 5", "M5 21h14"],
  x: ["M18 6L6 18", "M6 6l12 12"],
  fileText: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4", "M16 13H8", "M16 17H8"],
  copy: ["M8 8h12v12H8z", "M16 8V4H4v12h4"],
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function Icon({ name, size = 20, className = "", strokeWidth = 2 }: { name: IconName; size?: number; className?: string; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {ICON_PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function KakaoMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#191919"
        d="M12 4C7 4 3 7.1 3 11c0 2.5 1.7 4.7 4.2 5.9l-.9 3.3c-.1.3.2.5.5.4l3.9-2.6c.4 0 .9.1 1.3.1 5 0 9-3.1 9-7s-4-7.1-9-7.1z"
      />
    </svg>
  );
}

// 본인 확인(카카오 로그인 전) 화면 — 지원서 쓰기·내 지원서 공용.
//   next: 로그인 뒤 돌아갈 곳(apply = 지원서 작성, my = 내 지원서).
export function KakaoGate({
  slug,
  next,
  deadline,
  backHref,
  title = "지원서를 쓰려면\n본인 확인이 필요해요",
  lead = "카카오 계정 하나로 지원서를 이어서 쓰고, 낸 뒤에도 다시 볼 수 있어요.",
}: {
  slug: string;
  next: "apply" | "my";
  deadline: string; // "12월 16일 15시" 같은 표기
  backHref: string;
  title?: string;
  lead?: string;
}) {
  const href = `/api/auth/kakao?slug=${encodeURIComponent(slug)}${next === "my" ? "&next=my" : ""}`;
  const items: { icon: IconName; title: string; desc: string }[] = [
    { icon: "save", title: "제출 전까지 자동 저장·이어 쓰기", desc: `창을 닫았다가 다시 와도 ${deadline} 마감 전까지 이어서 쓸 수 있어요.` },
    { icon: "check", title: "제출 전에 미리 보기로 확인해요", desc: "제출한 뒤에는 고칠 수 없어서, 내기 전에 PDF로 한 번 더 볼 수 있어요." },
    { icon: "fileDown", title: "낸 지원서를 PDF로 받을 수 있어요", desc: "면접 준비할 때 내가 쓴 내용을 다시 확인하세요." },
  ];
  return (
    <Screen layout="card480">
      <TopBar backHref={backHref} />
      <div className="flex flex-col gap-9 px-6 pt-4 lg:px-10 lg:pt-6">
        <div className="flex flex-col gap-3">
          <h1 className="whitespace-pre-line text-[26px] font-extrabold leading-[1.38] tracking-[-0.5px]">{title}</h1>
          <p className="text-[15px] leading-[1.6] text-[#4E5968]">{lead}</p>
        </div>
        <ul className="flex flex-col gap-[22px]">
          {items.map((it) => (
            <li key={it.icon} className="flex items-start gap-3.5">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E8F1FF] text-[#1B64DA]">
                <Icon name={it.icon} size={20} />
              </span>
              <span className="flex flex-col gap-[3px]">
                <span className="text-base font-bold">{it.title}</span>
                <span className="text-sm leading-[1.5] text-[#6B7684]">{it.desc}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <BottomBar above={<p className="mb-3 text-center text-xs text-[#6B7684]">카카오 계정 정보는 본인 확인에만 쓰여요.</p>}>
        <a href={href} className={btnKakao}>
          <KakaoMark />
          카카오로 계속하기
        </a>
      </BottomBar>
    </Screen>
  );
}

// 간단 안내 화면(접수 전·마감·지원서 없음 등).
export function MessageScreen({
  backHref,
  title,
  lead,
  icon = "clock",
  tone = "blue",
  actions,
  right,
}: {
  backHref: string;
  right?: ReactNode; // 상단바 오른쪽(로그인 표시 등)
  title: string;
  lead?: ReactNode;
  icon?: IconName;
  tone?: "blue" | "gray";
  actions?: ReactNode;
}) {
  return (
    <Screen layout="card480">
      <TopBar backHref={backHref} right={right} />
      <div className="flex flex-col gap-3.5 px-6 pt-3 lg:px-10 lg:pt-6">
        <span
          className={`flex h-14 w-14 items-center justify-center rounded-full ${
            tone === "blue" ? "bg-[#E8F1FF] text-[#1B64DA]" : "bg-[#F2F4F6] text-[#6B7684]"
          }`}
        >
          <Icon name={icon} size={28} strokeWidth={2.5} />
        </span>
        <h1 className="whitespace-pre-line text-[26px] font-extrabold leading-[1.38] tracking-[-0.5px]">{title}</h1>
        {lead && <div className="text-[15px] leading-[1.6] text-[#4E5968]">{lead}</div>}
      </div>
      {actions && <BottomBar>{actions}</BottomBar>}
    </Screen>
  );
}

// 확인 창(브라우저 기본 confirm 대신)·토스트 — 훅이 있어 클라이언트 파일에 두고 여기서 다시 내보냅니다.
export { ConfirmDialog, useConfirm, useToast, type ConfirmOptions } from "./ApplicantDialog";
