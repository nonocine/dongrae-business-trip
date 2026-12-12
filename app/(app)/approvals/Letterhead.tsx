"use client";

// 시행문 레터헤드(세 그림 모두 높이 4rem로 맞춤, 가로는 그림 비율대로) — 왼쪽 동래 아이콘 · 가운데 'On 동래, In 청소년 동래구청소년센터' 워드마크 · 오른쪽 onnainna 캐릭터.
//   파일(관장이 넣음):  public/brand/letterhead-icon.png      (없으면 public/images/logo3.png)
//                      public/brand/letterhead-wordmark.png  (없으면 글자로 그림)
//                      public/brand/letterhead-character.png (없으면 비워 둠)
import { useState } from "react";

function Img({ src, fallback, alt, className }: { src: string; fallback: React.ReactNode; alt: string; className: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element -- 인쇄 양식(원본 크기 그대로)
  return <img src={src} alt={alt} className={className} onError={() => setBroken(true)} />;
}

export default function Letterhead() {
  return (
    <div className="grid grid-cols-[5rem_1fr_5rem] items-center gap-2" aria-label="동래구청소년센터 레터헤드">
      <Img
        src="/brand/letterhead-icon.png"
        alt="동래구청소년센터 아이콘"
        className="h-16 w-auto justify-self-start object-contain"
        fallback={
          // eslint-disable-next-line @next/next/no-img-element -- 저장소 기본 아이콘
          <img src="/images/logo3.png" alt="동래구청소년센터 아이콘" className="h-16 w-auto max-w-full justify-self-start object-contain" />
        }
      />
      <div className="flex justify-center">
        <Img
          src="/brand/letterhead-wordmark.png"
          alt="On 동래, In 청소년 동래구청소년센터"
          className="h-16 w-auto max-w-full object-contain"
          fallback={
            <div className="text-center leading-tight">
              <p className="text-xs font-semibold text-ink-body">
                <span className="text-stamp">O</span>n 동래, <span className="text-stamp">I</span>n 청소년
              </p>
              <p className="text-3xl font-black tracking-tight text-ink">동래구청소년센터</p>
            </div>
          }
        />
      </div>
      <Img src="/brand/letterhead-character.png" alt="onnainna 캐릭터" className="h-16 w-auto justify-self-end object-contain" fallback={<span />} />
    </div>
  );
}
