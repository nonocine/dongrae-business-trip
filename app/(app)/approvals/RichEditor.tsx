"use client";

// 결재 문서 본문 에디터(tiptap) — 작성 화면(종이 위 편집)과 문서 양식 편집이 함께 씁니다.
//   · 도구: 굵게 · 밑줄 · 공문 번호(1. → 가. → 1) → 가)) · 들여쓰기 · 정렬 · 표 · 되돌리기
//   · 들여쓰기는 문단의 data-indent(0~4) — 시행문·인쇄도 같은 칸만큼 들여 씀(globals.css .approval-body)
//   · 노란 강조 <mark data-kind="ph|flash"> — 채우지 않은 자리표시({{사업명}} 등)·방금 바뀐 곳. 저장 때 서버가 mark 를 지움.
//   저장은 HTML(서버가 sanitize-html 로 허용 태그만 남김).
import { useEffect } from "react";
import { EditorContent, Extension, Mark, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { TableKit } from "@tiptap/extension-table";
import { MARKER_LEVELS, markerOf, nextMarker } from "@/lib/approvalTemplate";

const MAX_INDENT = 4;

const Highlight = Mark.create({
  name: "hl",
  inclusive: false,
  addAttributes() {
    return {
      kind: {
        default: "ph",
        parseHTML: (el) => (el.getAttribute("data-kind") === "flash" ? "flash" : "ph"),
        renderHTML: (a) => ({ "data-kind": a.kind }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "mark" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["mark", HTMLAttributes, 0];
  },
});

function stepIndent(editor: Editor, d: 1 | -1): boolean {
  if (!editor.isActive("paragraph")) return false;
  const cur = Number(editor.getAttributes("paragraph").indent) || 0;
  const next = Math.max(0, Math.min(MAX_INDENT, cur + d));
  return editor.chain().focus().updateAttributes("paragraph", { indent: next }).run();
}

const Indent = Extension.create({
  name: "indent",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph"],
        attributes: {
          indent: {
            default: 0,
            parseHTML: (el) => Math.max(0, Math.min(MAX_INDENT, Number(el.getAttribute("data-indent")) || 0)),
            renderHTML: (a) => (a.indent ? { "data-indent": String(a.indent) } : {}),
          },
        },
      },
    ];
  },
  addKeyboardShortcuts() {
    return {
      "Mod-]": () => stepIndent(this.editor, 1),
      "Mod-[": () => stepIndent(this.editor, -1),
    };
  },
});

// 지금 문단 머리에 공문 번호를 넣거나(있으면 바꿈) — 같은 단계 앞 번호의 다음 값. 단계만큼 들여쓰기도 맞춤.
export function applyMarker(editor: Editor, level: number) {
  const { state } = editor;
  const $from = state.selection.$from;
  const para = $from.parent;
  if (para.type.name !== "paragraph") return;
  const container = $from.node($from.depth - 1);
  const idx = $from.index($from.depth - 1);
  const prev: string[] = [];
  for (let i = 0; i < idx; i++) prev.push(container.child(i).textContent);
  const marker = `${nextMarker(prev, level)} `;
  const start = $from.start();
  const text = para.textContent;
  const cur = markerOf(text);
  const lead = text.match(/^[\s 　]*/)?.[0].length ?? 0;
  const tr = state.tr;
  if (cur) tr.insertText(marker, start + cur.start, start + cur.end);
  else tr.insertText(marker, start + lead);
  tr.setNodeMarkup(start - 1, undefined, { ...para.attrs, indent: level });
  editor.view.dispatch(tr);
  editor.commands.focus();
}

export function useApprovalEditor({ initialHtml, onChange, minHeight = "min-h-72" }: { initialHtml: string; onChange: (html: string) => void; minHeight?: string }) {
  return useEditor({
    extensions: [
      StarterKit.configure({ link: false, codeBlock: false, code: false, heading: { levels: [2, 3, 4] } }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TableKit.configure({ table: { resizable: false } }),
      Highlight,
      Indent,
    ],
    content: initialHtml || "<p></p>",
    immediatelyRender: false,
    shouldRerenderOnTransaction: true, // 도구 막대의 켜짐 표시를 커서 위치에 맞춤
    editorProps: {
      attributes: {
        class: `approval-body ${minHeight} focus:outline-none`,
        "aria-label": "본문",
        role: "textbox",
        "aria-multiline": "true",
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  });
}

// 밖에서 본문을 통째로 바꿀 때(양식·이전 문서·자리표시 채우기·관련근거).
export function replaceBody(editor: Editor | null, html: string) {
  if (!editor) return;
  editor.commands.setContent(html || "<p></p>", { emitUpdate: true });
}

export function BodyToolbar({ editor, className = "" }: { editor: Editor; className?: string }) {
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
      className={`min-w-8 rounded-md px-2 py-1 text-sm ${active ? "bg-navy text-white" : "text-ink-body hover:bg-surface"} disabled:opacity-40`}
    >
      {label}
    </button>
  );
  const c = () => editor.chain().focus();
  const inTable = editor.isActive("table");
  const inPara = editor.isActive("paragraph");
  const indent = Number(editor.getAttributes("paragraph").indent) || 0;
  const sep = (k: string) => <span key={k} className="mx-1 h-5 w-px bg-rule" aria-hidden />;
  const LEVEL_LABEL = ["1.", "가.", "1)", "가)"];
  return (
    <div role="toolbar" aria-label="본문 서식" className={`flex flex-wrap items-center gap-0.5 px-2 py-1 ${className}`}>
      {b("B", "굵게", () => c().toggleBold().run(), editor.isActive("bold"))}
      {b("U", "밑줄", () => c().toggleUnderline().run(), editor.isActive("underline"))}
      {sep("s1")}
      {Array.from({ length: MARKER_LEVELS }, (_, lv) =>
        b(LEVEL_LABEL[lv], `번호 ${LEVEL_LABEL[lv]} — 같은 단계 다음 번호를 문단 앞에(${lv}단 들여쓰기)`, () => applyMarker(editor, lv), false, !inPara),
      )}
      {b("⇤", "내어쓰기(Ctrl+[)", () => stepIndent(editor, -1), false, !inPara || indent === 0)}
      {b("⇥", "들여쓰기(Ctrl+])", () => stepIndent(editor, 1), false, !inPara || indent >= MAX_INDENT)}
      {sep("s2")}
      {b("왼쪽", "왼쪽 정렬", () => c().setTextAlign("left").run(), editor.isActive({ textAlign: "left" }))}
      {b("가운데", "가운데 정렬", () => c().setTextAlign("center").run(), editor.isActive({ textAlign: "center" }))}
      {b("오른쪽", "오른쪽 정렬", () => c().setTextAlign("right").run(), editor.isActive({ textAlign: "right" }))}
      {sep("s3")}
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
      {sep("s4")}
      {b("되돌리기", "되돌리기", () => c().undo().run(), false, !editor.can().undo())}
    </div>
  );
}

export { EditorContent };

// 테두리 있는 단독 에디터(문서 양식 편집 화면).
export default function RichEditor({
  initialHtml,
  onChange,
  resetKey,
}: {
  initialHtml: string;
  onChange: (html: string) => void;
  resetKey?: string | number; // 바뀌면 initialHtml 로 다시 채움
}) {
  const editor = useApprovalEditor({ initialHtml, onChange });
  useEffect(() => {
    if (editor && resetKey !== undefined) replaceBody(editor, initialHtml);
    // initialHtml 은 resetKey 와 함께 바뀜
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, resetKey]);
  return (
    <div className="rounded-lg border border-line bg-card">
      {editor && <BodyToolbar editor={editor} className="border-b border-rule" />}
      <div className="px-4 py-3">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
