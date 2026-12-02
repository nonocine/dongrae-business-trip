"use client";

import { useEffect, useState } from "react";
import { Icon } from "./ApplicantUi";

// "저장돼 있어요" 토스트 — 지원서 화면에서 뒤로·[저장하고 나가기]로 나오면(?saved=1) 잠깐 보입니다.
//   보조 안내일 뿐이라 주소의 saved 표시는 바로 지웁니다(새로 고침해도 다시 안 뜸).
export default function SavedToast() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("saved") !== "1") return;
    url.searchParams.delete("saved");
    window.history.replaceState(window.history.state, "", url.toString());
    const t0 = setTimeout(() => setShow(true), 0);
    const t1 = setTimeout(() => setShow(false), 2600);
    return () => {
      clearTimeout(t0);
      clearTimeout(t1);
    };
  }, []);
  if (!show) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-6" role="status">
      <span className="flex items-center gap-2 rounded-2xl bg-[#191F28] px-4 py-3 text-[15px] font-medium text-white shadow-lg">
        <Icon name="check" size={16} strokeWidth={2.5} className="text-[#5CD08C]" />
        저장돼 있어요 · 같은 카카오 계정으로 이어서 쓸 수 있어요
      </span>
    </div>
  );
}
