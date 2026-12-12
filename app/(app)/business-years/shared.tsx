"use client";

// 연도별 사업 화면 공용 부품 — 금액 입력(천 단위 쉼표), 화면 안 페이지 넘김(20개씩), 알림 줄,
//   주소(검색 파라미터) 갱신, 저장 안 한 변경 경고.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { noticeError, noticeSuccess, inputCls } from "@/lib/ui";

// ---------------------------------------------------------------------
// 주소 = 화면 상태
//   ?year= (서버 자료 — router.push) · ?tab= (useUrlTab) · ?page= · ?q= · ?goal= · ?type= ·
//   ?audit= · ?mgr= · ?status= · ?edit=<연도별 사업 id> · ?dtab=<상세 탭(예산 등)> · ?gpage= · ?spage=
//   year 밖의 값은 서버 자료가 같으므로 window.history 로만 바꿉니다(서버 왕복 없음).
//   Next 가 pushState/replaceState 를 useSearchParams 와 연동합니다
//   (node_modules/next/dist/docs/01-app/01-getting-started/04-linking-and-navigating.md, Native History API).
//   쪽·탭·상세 열기 = push(뒤로 가기로 돌아옴), 검색어·필터 입력 = replace(기록 안 쌓임).
// ---------------------------------------------------------------------
//   ⚠️ 읽을 때는 useSearchParams 대신 useQueryParams 를 씁니다. 새로 고침 '전'에 pushState 로 쌓인
//      기록으로 뒤로 가면 Next 가 useSearchParams 를 갱신하지 않습니다(실측 — app/components/UrlTabs 주석과 같은 현상).
//      그래서 주소창(window.location.search)을 직접 구독합니다.
const URL_EVENT = "business-years:url";

function subscribeUrl(cb: () => void) {
  window.addEventListener("popstate", cb);
  window.addEventListener(URL_EVENT, cb);
  return () => {
    window.removeEventListener("popstate", cb);
    window.removeEventListener(URL_EVENT, cb);
  };
}

export function useQueryParams(): URLSearchParams {
  // 서버 렌더·Next 이동(연도 바꾸기 등) 때의 값 — 다시 그리는 계기로도 씁니다.
  const nextSp = useSearchParams();
  const serverSearch = nextSp?.toString() ? `?${nextSp.toString()}` : "";
  const search = useSyncExternalStore(
    subscribeUrl,
    () => window.location.search,
    () => serverSearch,
  );
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function setQuery(patch: Record<string, string | null | undefined>, mode: "push" | "replace") {
  const u = new URL(window.location.href);
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === "") u.searchParams.delete(k);
    else u.searchParams.set(k, v);
  }
  const next = `${u.pathname}${u.search}${u.hash}`;
  if (next === `${window.location.pathname}${window.location.search}${window.location.hash}`) return;
  if (mode === "push") window.history.pushState(null, "", next);
  else window.history.replaceState(null, "", next);
  window.dispatchEvent(new Event(URL_EVENT));
}

// 목록에서 상세를 열 때 표시 — 닫거나 저장하면 history.back() 으로 보던 목록(연도·탭·쪽·필터)에 그대로 돌아갑니다.
//   링크·새로 고침으로 상세에 바로 들어온 경우(표시 없음)에는 주소에서 edit 만 지웁니다(replace).
const FROM_LIST_KEY = "business-years:edit-from-list";

export function openProgramDetail(id: string) {
  try {
    sessionStorage.setItem(FROM_LIST_KEY, id);
  } catch {
    /* 저장소를 못 쓰면 닫을 때 replace 로 처리 */
  }
  setQuery({ edit: id }, "push");
  window.scrollTo({ top: 0 });
}

// afterLeave: 목록 주소로 바뀐 '뒤에' 할 일(저장·삭제 뒤 router.refresh).
//   뒤로 가기는 그 기록이 들고 있던 화면을 되살리므로, 새로 고침을 먼저 하면 저장 전 자료가 다시 보일 수 있습니다.
export function leaveProgramDetail(id: string, afterLeave?: () => void) {
  let fromList = false;
  try {
    fromList = sessionStorage.getItem(FROM_LIST_KEY) === id;
    sessionStorage.removeItem(FROM_LIST_KEY);
  } catch {
    fromList = false;
  }
  if (fromList && window.history.length > 1) {
    if (afterLeave) {
      const onPop = () => {
        window.removeEventListener("popstate", onPop);
        window.setTimeout(afterLeave, 0);
      };
      window.addEventListener("popstate", onPop);
    }
    window.history.back();
  } else {
    setQuery({ edit: null, dtab: null }, "replace");
    afterLeave?.();
  }
}

// ---------------------------------------------------------------------
// 저장 안 한 변경 경고
//   폼마다 useDirtyFlag(키, 바뀜 여부) 로 알리고, 화면 최상위(BusinessYearsClient)가
//   useLeaveGuard() 로 창 닫기·새로 고침(beforeunload) · 다른 화면 링크(사이드바 등)를,
//   아래 모듈 수준 popstate 감시가 뒤로/앞으로를 막습니다. 탭·연도 바꾸기는 confirmLeave() 를 직접 부릅니다.
// ---------------------------------------------------------------------
export const LEAVE_MESSAGE = "저장하지 않은 내용이 있습니다. 이동하면 입력한 내용이 사라질 수 있습니다. 이동할까요?";
const dirtyKeys = new Set<string>();

export function useDirtyFlag(key: string, dirty: boolean) {
  useEffect(() => {
    if (dirty) dirtyKeys.add(key);
    else dirtyKeys.delete(key);
    return () => {
      dirtyKeys.delete(key);
    };
  }, [key, dirty]);
}

export function hasUnsaved(): boolean {
  return dirtyKeys.size > 0;
}

// 저장·삭제가 끝나 일부러 떠날 때 — 경고 없이 이동하도록 표시를 지웁니다.
export function clearUnsaved(key?: string) {
  if (key) dirtyKeys.delete(key);
  else dirtyKeys.clear();
}

// 이동해도 되면 true. 바뀐 내용이 있으면 확인창을 띄우고, 동의하면 표시를 지웁니다.
export function confirmLeave(): boolean {
  if (!hasUnsaved()) return true;
  if (!window.confirm(LEAVE_MESSAGE)) return false;
  dirtyKeys.clear();
  return true;
}

// 뒤로/앞으로(popstate) 감시 — 이 모듈을 읽을 때 한 번 등록합니다.
//   왜 여기서: 주소 구독(useQueryParams 의 useSyncExternalStore)이 popstate 를 먼저 받으면 상세 화면이
//   곧바로 닫히면서 '바뀐 내용' 표시가 지워져(실측) 물어볼 틈이 없습니다. 구독보다 먼저 등록해야 합니다.
//   취소하면 이후 처리(구독·탭)를 막고 history.go(1) 로 원래 기록으로 되돌립니다(상세·입력값 유지).
//   대부분 '뒤로 가기' 라 go(1) 로 되돌립니다(앞으로 가기를 취소하는 경우는 go(-1) 이 맞지만 구분할 수 없어 드뭅니다).
let guardActive = false;
let skipNextPop = false;
if (typeof window !== "undefined") {
  window.addEventListener(
    "popstate",
    (e) => {
      if (!guardActive) return;
      if (skipNextPop) {
        skipNextPop = false;
        return;
      }
      if (!hasUnsaved()) return;
      if (window.confirm(LEAVE_MESSAGE)) {
        dirtyKeys.clear();
        return;
      }
      e.stopImmediatePropagation();
      skipNextPop = true;
      window.history.go(1);
    },
    true,
  );
}

// 화면 최상위에서 한 번 — 창 닫기·새로 고침(beforeunload), 다른 화면 링크(사이드바 등), 뒤로 가기 감시 켜기.
export function useLeaveGuard() {
  useEffect(() => {
    guardActive = true;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasUnsaved()) return;
      e.preventDefault();
      e.returnValue = "";
    };

    // 사이드바·헤더 등 다른 화면으로 가는 링크(Next Link 포함) — React 보다 먼저(document capture) 묻습니다.
    const onClick = (e: MouseEvent) => {
      if (!hasUnsaved() || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const href = a.getAttribute("href") ?? "";
      if (href.startsWith("#")) return;
      if (window.confirm(LEAVE_MESSAGE)) {
        dirtyKeys.clear();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      guardActive = false;
      skipNextPop = false;
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, []);
}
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
