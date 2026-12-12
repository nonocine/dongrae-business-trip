"use client";

// 종이 위 본문 에디터 — 테두리 없이 시행문 본문 자리에 그대로 씀. 도구 막대는 종이 위쪽에 붙어 따라옴.
//   resetKey 가 바뀌면 initialHtml 로 다시 채움(양식·이전 문서·관련근거·자리표시 채우기).
import { useEffect } from "react";
import { BodyToolbar, EditorContent, replaceBody, useApprovalEditor } from "../RichEditor";

export default function PaperEditor({ initialHtml, resetKey, onChange }: { initialHtml: string; resetKey: number; onChange: (html: string) => void }) {
  const editor = useApprovalEditor({ initialHtml, onChange, minHeight: "min-h-[18rem]" });
  useEffect(() => {
    if (editor && resetKey > 0) replaceBody(editor, initialHtml);
    // initialHtml 은 resetKey 와 함께 바뀜
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, resetKey]);
  return (
    <div>
      {editor && (
        <div className="sticky top-0 z-10 -mx-2 mb-2 rounded-md border border-line bg-white/95 shadow-sm backdrop-blur print:hidden">
          <BodyToolbar editor={editor} />
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
