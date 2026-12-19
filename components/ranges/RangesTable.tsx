"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SortingState } from "@tanstack/react-table";
import { ColumnHeaderFilter } from "@/components/ranges/ColumnHeaderFilter";
import { DiffChangeDetailDialog } from "@/components/ranges/DiffChangeDetailDialog";
import {
  ColumnWidthProbe,
  RangesTableLegend,
  renderRangeCell,
} from "@/components/ranges/rangesTableCells";
import {
  BOLD_COLUMNS,
  CELL_CLASS,
  COLUMN_LABELS,
  COLUMN_ORDER,
  DIFF_COLUMN_LABELS,
  DIFF_COLUMN_ORDER,
  ESTIMATED_ROW_HEIGHT,
  facetValues,
  getFacetOptionFormatter,
  HEAD_CLASS,
  isFacetColumn,
  RIGHT_ALIGN_COLUMNS,
  SORT_COLUMNS,
  type DiffTableColumnId,
} from "@/components/ranges/rangesTableColumns";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ibmPlexSans } from "@/lib/fonts/ibmPlexSans";
import {
  effectiveAbcRangeGapMarkers,
  numberingGapShadowClass,
} from "@/lib/table/abcRangeGapDisplay";
import { longestColumnTexts } from "@/lib/table/columnContentWidth";
import { getRangeRowHighlightClass } from "@/lib/table/rangeRowHighlight";
import {
  isGapCompatibleSort,
  sortFromSingleColumn,
} from "@/lib/sort/normalizeRangesSort";
import { cn, formatNumber } from "@/lib/utils";
import type {
  FacetsResponse,
  FiltersDTO,
  NumberRangeRow,
  SortableColumn,
} from "@/packages/shared/contracts/filters.schema";

interface RangesTableProps {
  listKey: string;
  data: NumberRangeRow[];
  totalRows: number;
  sorting: SortingState;
  filters: FiltersDTO;
  facets?: FacetsResponse;
  facetsLoading?: boolean;
  facetSearch: Record<string, string>;
  onFacetSearchChange: (column: string, search: string) => void;
  onSortingChange: (sorting: SortingState) => void;
  onFilterChange: (
    field: keyof FiltersDTO,
    value: FiltersDTO[keyof FiltersDTO]
  ) => void;
  hasMore?: boolean;
  onLoadMore?: () => void;
  isLoading?: boolean;
  isFetching?: boolean;
  isFetchingNextPage?: boolean;
  errorMessage?: string;
  loadMoreError?: string;
  facetsError?: string;
  isDiffView?: boolean;
}

export function RangesTable({
  listKey,
  data,
  totalRows,
  sorting,
  filters,
  facets,
  facetsLoading,
  facetSearch,
  onFacetSearchChange,
  onSortingChange,
  onFilterChange,
  hasMore = false,
  onLoadMore,
  isLoading,
  isFetching,
  isFetchingNextPage,
  errorMessage,
  loadMoreError,
  facetsError,
  isDiffView = false,
}: RangesTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [detailRow, setDetailRow] = useState<NumberRangeRow | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [openColumn, setOpenColumn] = useState<string | null>(null);
  const [minWidths, setMinWidths] = useState<Record<string, number>>({});
  const openColumnRef = useRef<string | null>(null);
  const onFacetSearchChangeRef = useRef(onFacetSearchChange);
  openColumnRef.current = openColumn;
  onFacetSearchChangeRef.current = onFacetSearchChange;

  const columnOrder = isDiffView ? DIFF_COLUMN_ORDER : COLUMN_ORDER;
  const headers: Record<string, string> = isDiffView
    ? DIFF_COLUMN_LABELS
    : COLUMN_LABELS;

  const longestTexts = useMemo(
    () => longestColumnTexts(columnOrder, headers, data),
    [columnOrder, headers, data]
  );

  const onMeasure = useCallback((next: Record<string, number>) => {
    setMinWidths((prev) => {
      const keys = Object.keys(next);
      if (
        keys.length === Object.keys(prev).length &&
        keys.every((key) => prev[key] === next[key])
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const current = openColumnRef.current;
    openColumnRef.current = null;
    setOpenColumn(null);
    if (current) onFacetSearchChangeRef.current(current, "");
  }, [listKey]);

  const closeColumn = useCallback((column: string) => {
    onFacetSearchChangeRef.current(column, "");
    setOpenColumn((current) => (current === column ? null : current));
  }, []);

  const toggleColumn = useCallback((column: string) => {
    const current = openColumnRef.current;
    if (current === column) {
      onFacetSearchChangeRef.current(column, "");
      openColumnRef.current = null;
      setOpenColumn(null);
      return;
    }
    if (current) onFacetSearchChangeRef.current(current, "");
    openColumnRef.current = column;
    setOpenColumn(column);
  }, []);

  const clearColumn = useCallback(
    (column: string) => {
      if (!isFacetColumn(column)) return;
      onFilterChange(column, []);
      onFacetSearchChange(column, "");
    },
    [onFilterChange, onFacetSearchChange]
  );

  const openDiffDetail = useCallback((row: NumberRangeRow) => {
    setDetailRow(row);
    setDetailOpen(true);
  }, []);

  const showGapMarkers =
    !isDiffView &&
    isGapCompatibleSort(
      sorting.map((item) => ({
        id: item.id as SortableColumn,
        desc: item.desc ?? false,
      }))
    );

  const rowVirtualizer = useVirtualizer({
    count: isLoading || errorMessage || data.length === 0 ? 0 : data.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 12,
  });

  const virtualRows = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    virtualRows.length > 0
      ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end
      : 0;

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [listKey]);

  const lastVirtualIndex = virtualRows[virtualRows.length - 1]?.index;

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !onLoadMore || !hasMore || isFetchingNextPage) return;
    const items = rowVirtualizer.getVirtualItems();
    const last = items[items.length - 1];
    if (last && last.index >= data.length - 8) {
      onLoadMore();
    }
  }, [
    virtualRows.length,
    lastVirtualIndex,
    data.length,
    onLoadMore,
    hasMore,
    isFetchingNextPage,
    rowVirtualizer,
  ]);

  const toggleSort = (columnId: SortableColumn) => {
    const existing = sorting.find((item) => item.id === columnId);
    const isPrimary = sorting[0]?.id === columnId;

    if (!existing || !isPrimary) {
      onSortingChange(sortFromSingleColumn(columnId, false));
      return;
    }
    if (!existing.desc) {
      onSortingChange(sortFromSingleColumn(columnId, true));
      return;
    }
    onSortingChange(sortFromSingleColumn(columnId, false));
  };

  const renderSortHeader = (columnId: SortableColumn) => {
    const active = sorting.find((item) => item.id === columnId);
    const isPrimary = sorting[0]?.id === columnId;
    const icon =
      !active || !isPrimary ? (
        <ArrowUpDown className="h-3 w-3 opacity-40" />
      ) : active.desc ? (
        <ArrowDown className="h-3 w-3" />
      ) : (
        <ArrowUp className="h-3 w-3" />
      );
    return (
      <button
        type="button"
        className="col-filter-trigger"
        onClick={() => toggleSort(columnId)}
      >
        <span className="col-header-label">{COLUMN_LABELS[columnId]}</span>
        {icon}
      </button>
    );
  };

  const renderFilterHeader = (columnId: DiffTableColumnId) => {
    if (!isFacetColumn(columnId)) return null;
    const facet = facets?.facets[columnId];
    return (
      <ColumnHeaderFilter
        column={columnId}
        header={headers[columnId]}
        open={openColumn === columnId}
        selected={facetValues(filters, columnId)}
        options={facet?.options ?? []}
        totalDistinct={facet?.totalDistinct ?? 0}
        search={facetSearch[columnId] ?? ""}
        loading={facetsLoading}
        error={facetsError}
        formatOption={getFacetOptionFormatter(columnId)}
        fontClassName={ibmPlexSans.className}
        onToggle={() => toggleColumn(columnId)}
        onClose={() => closeColumn(columnId)}
        onChange={(values) => onFilterChange(columnId, values)}
        onSearchChange={(search) => onFacetSearchChange(columnId, search)}
        onClear={() => clearColumn(columnId)}
      />
    );
  };

  const renderHeaderCell = (columnId: DiffTableColumnId) => {
    if (SORT_COLUMNS.has(columnId as SortableColumn) && columnId !== "abc") {
      return renderSortHeader(columnId as SortableColumn);
    }
    if (columnId === "legalAddress") {
      return (
        <span className="col-header-label">{COLUMN_LABELS.legalAddress}</span>
      );
    }
    return renderFilterHeader(columnId);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      {facetsError ? (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Фильтры: {facetsError}
        </div>
      ) : null}
      <ColumnWidthProbe
        texts={longestTexts}
        fontClassName={ibmPlexSans.className}
        onMeasure={onMeasure}
      />
      <div
        ref={scrollRef}
        className={cn(
          ibmPlexSans.className,
          "min-h-0 min-w-0 flex-1 overflow-auto"
        )}
      >
        <Table
          containerClassName="w-max max-w-none"
          className="w-max border-separate border-spacing-0 text-xs"
        >
          <TableHeader className="[&_tr]:!border-b-0">
            <TableRow className="border-0 hover:bg-background">
              {columnOrder.map((columnId) => (
                <TableHead
                  key={columnId}
                  className={cn(
                    HEAD_CLASS,
                    RIGHT_ALIGN_COLUMNS.has(columnId) &&
                      "text-right [&_.col-header]:ml-auto [&_.col-header]:w-max"
                  )}
                  style={
                    minWidths[columnId] !== undefined
                      ? { minWidth: minWidths[columnId] }
                      : undefined
                  }
                >
                  {renderHeaderCell(columnId)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className={isFetching ? "opacity-60" : ""}>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, index) => (
                <TableRow key={index} className="border-0">
                  {columnOrder.map((columnId) => (
                    <TableCell
                      key={columnId}
                      className={cn(
                        CELL_CLASS,
                        RIGHT_ALIGN_COLUMNS.has(columnId) && "text-right"
                      )}
                    >
                      <Skeleton
                        className={cn(
                          "h-4 w-16",
                          RIGHT_ALIGN_COLUMNS.has(columnId) && "ml-auto"
                        )}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : errorMessage ? (
              <TableRow className="border-0">
                <TableCell
                  colSpan={columnOrder.length}
                  className="h-24 border-b text-center text-red-700"
                >
                  Ошибка загрузки таблицы: {errorMessage}
                </TableCell>
              </TableRow>
            ) : data.length === 0 ? (
              <TableRow className="border-0">
                <TableCell
                  colSpan={columnOrder.length}
                  className="h-24 border-b text-center text-muted-foreground"
                >
                  Нет данных. Нажмите «Загрузить данные» для загрузки.
                </TableCell>
              </TableRow>
            ) : (
              <>
                {paddingTop > 0 ? (
                  <TableRow
                    aria-hidden
                    className="border-0 hover:bg-transparent"
                  >
                    <TableCell
                      colSpan={columnOrder.length}
                      className="border-0 p-0"
                      style={{ height: paddingTop }}
                    />
                  </TableRow>
                ) : null}
                {virtualRows.map((virtualRow) => {
                  const row = data[virtualRow.index];
                  const prev = data[virtualRow.index - 1];
                  const { gapBefore, gapAfter } = showGapMarkers
                    ? effectiveAbcRangeGapMarkers(row, prev)
                    : { gapBefore: false, gapAfter: false };
                  const gapClass = numberingGapShadowClass(gapBefore, gapAfter);
                  return (
                    <TableRow
                      key={`${row.id}-${virtualRow.index}`}
                      data-index={virtualRow.index}
                      ref={rowVirtualizer.measureElement}
                      className={cn(
                        "border-0",
                        getRangeRowHighlightClass(row, { isDiff: isDiffView })
                      )}
                    >
                      {columnOrder.map((columnId) => (
                        <TableCell
                          key={`${row.id}-${columnId}`}
                          className={cn(
                            CELL_CLASS,
                            BOLD_COLUMNS.has(columnId) && "font-bold",
                            RIGHT_ALIGN_COLUMNS.has(columnId) && "text-right",
                            gapClass
                          )}
                        >
                          {renderRangeCell({
                            row,
                            columnId,
                            isDiffView,
                            onOpenDiffDetail: openDiffDetail,
                          })}
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })}
                {paddingBottom > 0 ? (
                  <TableRow
                    aria-hidden
                    className="border-0 hover:bg-transparent"
                  >
                    <TableCell
                      colSpan={columnOrder.length}
                      className="border-0 p-0"
                      style={{ height: paddingBottom }}
                    />
                  </TableRow>
                ) : null}
              </>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">
          {totalRows < 0
            ? `Загружено ${formatNumber(data.length)}${hasMore ? "+" : ""}`
            : `Загружено ${formatNumber(data.length)} из ${formatNumber(totalRows)}`}
          {isFetchingNextPage ? " · загрузка…" : ""}
        </span>
        {hasMore && !isFetchingNextPage && onLoadMore ? (
          <button
            type="button"
            className="text-sm text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => onLoadMore()}
          >
            Загрузить ещё
          </button>
        ) : null}
      </div>

      {loadMoreError ? (
        <div
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          role="alert"
        >
          {loadMoreError}
          {hasMore && onLoadMore ? (
            <>
              {" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => onLoadMore()}
              >
                Повторить
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      <RangesTableLegend isDiffView={isDiffView} />

      {isDiffView ? (
        <DiffChangeDetailDialog
          row={detailRow}
          open={detailOpen}
          onOpenChange={(open) => {
            setDetailOpen(open);
            if (!open) setDetailRow(null);
          }}
        />
      ) : null}
    </div>
  );
}
