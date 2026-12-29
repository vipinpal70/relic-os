"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

export const PAGE_SIZE = 10;

// First, last and the pages around the current one; "…" marks a gap
function getPageItems(current: number, total: number): (number | "…")[] {
  const items: (number | "…")[] = [];
  for (let p = 1; p <= total; p++) {
    if (p === 1 || p === total || Math.abs(p - current) <= 1) items.push(p);
    else if (items[items.length - 1] !== "…") items.push("…");
  }
  return items;
}

interface TablePaginationProps {
  page: number;
  totalPages: number;
  /** Index of the first row on this page */
  start: number;
  /** Rows on this page */
  count: number;
  total: number;
  onPageChange: (page: number) => void;
}

export function TablePagination({ page, totalPages, start, count, total, onPageChange }: TablePaginationProps) {
  return (
    <div className="px-4 py-3 border-t border-[#F3F4F6] flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-[#6B7280]">
        {total === 0
          ? "Showing 0 results"
          : `Showing ${start + 1}–${start + count} of ${total} results`}
      </p>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page === 1}
          aria-label="Previous page"
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft size={14} />
        </button>
        {getPageItems(page, totalPages).map((p, i) =>
          p === "…" ? (
            <span key={`gap-${i}`} className="px-1 text-xs text-[#9CA3AF]">…</span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              aria-current={p === page ? "page" : undefined}
              className={`min-w-7 h-7 px-1 rounded-md text-xs font-medium transition-colors ${p === page ? "bg-[#2563EB] text-white" : "text-[#6B7280] hover:bg-[#F3F4F6]"
                }`}
            >
              {p}
            </button>
          )
        )}
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page === totalPages}
          aria-label="Next page"
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#6B7280] hover:bg-[#F3F4F6] disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
