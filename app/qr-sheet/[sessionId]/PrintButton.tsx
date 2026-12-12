"use client";

export default function PrintButton() {
  return (
    <button
      type="button"
      className="mt-2 rounded-lg border border-line px-4 py-2 text-sm text-ink-body hover:bg-surface print:hidden"
      onClick={() => window.print()}
    >
      인쇄
    </button>
  );
}
