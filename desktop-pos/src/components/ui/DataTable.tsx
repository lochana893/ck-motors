import { useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { EmptyState, ErrorBanner, Spinner } from "./Display";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "left" | "right" | "center";
  width?: string;
  className?: string;
}

export function DataTable<T>({ rows, columns, rowKey, loading, error, onRetry, onRowClick, empty, pageSize = 50, selectedKey, footer, dense }: {
  rows: T[] | undefined;
  columns: Column<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  pageSize?: number;
  selectedKey?: string | null;
  footer?: ReactNode;
  dense?: boolean;
}) {
  const [page, setPage] = useState(0);
  const list = rows ?? [];
  const pages = Math.max(1, Math.ceil(list.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const visible = useMemo(() => list.slice(safePage * pageSize, safePage * pageSize + pageSize), [list, safePage, pageSize]);

  if (error) return <div className="p-4"><ErrorBanner message={error} onRetry={onRetry} /></div>;

  return (
    <div className="flex flex-col">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line bg-card-2">
              {columns.map((c) => (
                <th
                  key={c.key}
                  style={{ width: c.width }}
                  className={clsx(
                    "px-4 py-2.5 text-[11px] font-semibold tracking-wide whitespace-nowrap text-muted uppercase",
                    c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left",
                    c.className,
                  )}
                >
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!loading &&
              visible.map((row) => {
                const key = rowKey(row);
                return (
                  <tr
                    key={key}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={clsx(
                      "border-b border-line last:border-b-0",
                      onRowClick && "cursor-pointer hover:bg-card-2",
                      selectedKey === key && "bg-brand-50/60 dark:bg-brand/10",
                    )}
                  >
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        className={clsx(
                          "px-4 text-ink",
                          dense ? "py-1.5" : "py-2.5",
                          c.align === "right" && "tabular text-right",
                          c.align === "center" && "text-center",
                          c.className,
                        )}
                      >
                        {c.cell(row)}
                      </td>
                    ))}
                  </tr>
                );
              })}
          </tbody>
          {footer && !loading && list.length > 0 && <tfoot className="border-t-2 border-line bg-card-2 font-semibold">{footer}</tfoot>}
        </table>
      </div>
      {loading && <Spinner />}
      {!loading && list.length === 0 && (empty ?? <EmptyState title="Nothing here yet" message="No records match the current filters." />)}
      {!loading && pages > 1 && (
        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-muted">
          <span>
            {safePage * pageSize + 1}–{Math.min(list.length, (safePage + 1) * pageSize)} of {list.length}
          </span>
          <div className="flex items-center gap-1">
            <button className="rounded p-1 hover:bg-card-2 disabled:opacity-40" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} aria-label="Previous page">
              <ChevronLeft className="size-4" />
            </button>
            <span className="px-2">Page {safePage + 1} / {pages}</span>
            <button className="rounded p-1 hover:bg-card-2 disabled:opacity-40" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)} aria-label="Next page">
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
