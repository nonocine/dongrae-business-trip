"use client";

// 내부기안 본문 — 서식 있는 에디터(tiptap). 굵게·기울임·밑줄·제목·목록·정렬·표.
//   저장은 HTML(서버가 sanitize-html 로 허용 태그만 남김).
import { useEffect } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { TableKit } from "@tiptap/extension-table";

// prependTop: 본문 맨 위에 넣을 문단(관련근거). key 가 바뀔 때마다 한 번 넣고,
//   맨 위 문단이 이미 같은 머리말(prefix)로 시작하면 그 문단을 바꿉니다.
export type PrependTop = { key: number; html: string; prefix: string };

export default function RichEditor({
  initialHtml,
  onChange,
  prependTop,
}: {
  initialHtml: string;
  onChange: (html: string) => void;
  prependTop?: PrependTop | null;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: false, codeBlock: false, code: false, heading: { levels: [2, 3, 4] } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { resizable: false } }),
    ],
    content: initialHtml || "<p></p>",
    immediatelyRender: false,
    shouldRerenderOnTransaction: true, // 도구 막대의 켜짐 표시를 커서 위치에 맞춤
    editorProps: {
      attributes: {
        class: "approval-body min-h-72 px-4 py-3 focus:outline-none",
        "aria-label": "본문",
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  });

  useEffect(() => {
    if (!editor || !prependTop) return;
    const first = editor.state.doc.firstChild;
    const chain = editor.chain();
    if (first && first.textContent.startsWith(prependTop.prefix)) chain.deleteRange({ from: 0, to: first.nodeSize });
    chain.insertContentAt(0, prependTop.html).run();
  }, [editor, prependTop]);

  return (
    <div className="rounded-lg border border-line bg-card">
      {editor && <Toolbar editor={editor} />}
      <EditorContent editor={editor} />
    </div>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const b = (label: string, title: string, run: () => void, active = false, disabled = false) => (
    <button
      key={title}
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={run}
      className={`min-w-8 rounded px-2 py-1 text-sm ${active ? "bg-navy text-white" : "text-ink-body hover:bg-surface"} disabled:opacity-40`}
    >
      {label}
    </button>
  );
  const c = () => editor.chain().focus();
  const inTable = editor.isActive("table");
  return (
    <div role="toolbar" aria-label="본문 서식" className="flex flex-wrap items-center gap-0.5 border-b border-rule px-2 py-1">
      {b("B", "굵게", () => c().toggleBold().run(), editor.isActive("bold"))}
      {b("I", "기울임", () => c().toggleItalic().run(), editor.isActive("italic"))}
      {b("U", "밑줄", () => c().toggleUnderline().run(), editor.isActive("underline"))}
      {b("S", "취소선", () => c().toggleStrike().run(), editor.isActive("strike"))}
      <span className="mx-1 h-5 w-px bg-rule" aria-hidden />
      {b("제목", "제목", () => c().toggleHeading({ level: 3 }).run(), editor.isActive("heading", { level: 3 }))}
      {b("• 목록", "글머리 목록", () => c().toggleBulletList().run(), editor.isActive("bulletList"))}
      {b("1. 목록", "번호 목록", () => c().toggleOrderedList().run(), editor.isActive("orderedList"))}
      <span className="mx-1 h-5 w-px bg-rule" aria-hidden />
      {b("왼쪽", "왼쪽 정렬", () => c().setTextAlign("left").run(), editor.isActive({ textAlign: "left" }))}
      {b("가운데", "가운데 정렬", () => c().setTextAlign("center").run(), editor.isActive({ textAlign: "center" }))}
      {b("오른쪽", "오른쪽 정렬", () => c().setTextAlign("right").run(), editor.isActive({ textAlign: "right" }))}
      <span className="mx-1 h-5 w-px bg-rule" aria-hidden />
      {b("표", "표 넣기(3×3)", () => c().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), false, inTable)}
      {inTable && (
        <>
          {b("+행", "아래에 행 추가", () => c().addRowAfter().run())}
          {b("+열", "오른쪽에 열 추가", () => c().addColumnAfter().run())}
          {b("−행", "행 지우기", () => c().deleteRow().run())}
          {b("−열", "열 지우기", () => c().deleteColumn().run())}
          {b("표 삭제", "표 지우기", () => c().deleteTable().run())}
        </>
      )}
      <span className="mx-1 h-5 w-px bg-rule" aria-hidden />
      {b("되돌리기", "되돌리기", () => c().undo().run(), false, !editor.can().undo())}
    </div>
  );
}
