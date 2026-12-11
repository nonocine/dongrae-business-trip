"use client";

// 연도별 사업 화면 공용 부품 — 금액 입력(천 단위 쉼표), 화면 안 페이지 넘김(20개씩), 알림 줄.
import { noticeError, noticeSuccess, inputCls } from "@/lib/ui";
import { won } from "@/lib/businessYearOptions";

export const PAGE_SIZE = 20;

export type Msg = { ok: boolean; text: string } | null;

export function MsgLine({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={msg.ok ? noticeSuccess : noticeError} role={msg.ok ? "status" : "alert"}>
      {msg.text}
    </p>
  );
}

// 원 단위 금액 입력 — 보여 줄 때는 쉼표, 값은 숫자 글자만.
export function MoneyInput({
  value,
  onChange,
  disabled,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (digits: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}) {
  const shown = value === "" ? "" : won(Number(value));
  return (
    <input
      className={`${inputCls} text-right tabular-nums`}
      inputMode="numeric"
      value={shown}
      disabled={disabled}
      placeholder={placeholder ?? "0"}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, ""))}
    />
  );
}

// 화면 안 목록 페이지 넘김 — 한 화면에서 이미 다 불러온 목록을 20개씩 나눠 봅니다.
//   (서버 목록용 app/components/Pager 와 같은 모양: PC 번호 줄 / 휴대폰 이전·다음)
export function LocalPager({
  total,
  page,
  onPage,
  size = PAGE_SIZE,
}: {
  total: number;
  page: number;
  onPage: (p: number) => void;
  size?: number;
}) {
  const last = Math.max(1, Math.ceil(total / size));
  if (total <= size) return null;
  const cur = Math.min(Math.max(1, page), last);
  const box =
    "inline-flex h-9 min-w-9 items-center justify-center rounded-lg px-2 text-sm font-medium transition";
  const idle = `${box} text-ink-body hover:bg-surface`;
  const on = `${box} bg-navy text-white`;
  const off = `${box} text-ink-hint cursor-default`;
  const first = (cur - 1) * size + 1;
  const lastRow = Math.min(total, cur * size);
  const nums = Array.from({ length: last }, (_, i) => i + 1);
  return (
    <nav aria-label="목록 페이지" className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1">
        <button type="button" className={cur > 1 ? idle : off} disabled={cur <= 1} onClick={() => onPage(cur - 1)} aria-label="이전 페이지">
          ‹<span className="ml-1 md:hidden">이전</span>
        </button>
        <span className="hidden items-center gap-1 md:flex">
          {nums.map((n) => (
            <button
              key={n}
              type="button"
              className={n === cur ? on : idle}
              aria-current={n === cur ? "page" : undefined}
              aria-label={`${n}페이지`}
              onClick={() => onPage(n)}
            >
              {n}
            </button>
          ))}
        </span>
        <span className="px-2 text-sm text-ink-muted md:hidden">
          {cur} / {last}
        </span>
        <button type="button" className={cur < last ? idle : off} disabled={cur >= last} onClick={() => onPage(cur + 1)} aria-label="다음 페이지">
          <span className="mr-1 md:hidden">다음</span>›
        </button>
      </div>
      <span className="hidden text-xs text-ink-muted md:inline">
        전체 {total}건 중 {first}–{lastRow}
      </span>
    </nav>
  );
}

export function digitsOf(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : String(Math.trunc(n));
}
