"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  BOLD_COLUMNS,
  type DiffTableColumnId,
} from "@/components/ranges/rangesTableColumns";
import { dadataPartyUrl } from "@/lib/dadata/partyUrl";
import { yandexMapsUrl } from "@/lib/dadata/yandexMapsUrl";
import {
  formatChangeStatusLabel,
  formatChangedFieldsLabel,
} from "@/lib/diff/diffChangedFields";
import { cn, formatNumber, formatRangeSegment } from "@/lib/utils";
import type { NumberRangeRow } from "@/packages/shared/contracts/filters.schema";

function linkClass(row: NumberRangeRow, isDiffView: boolean): string {
  if (
    isDiffView &&
    (row.changeType === "added" || row.changeType === "removed")
  ) {
    return "text-inherit underline-offset-2 hover:underline";
  }
  return "text-foreground underline-offset-2 hover:underline";
}

function renderLinkedText(
  text: string,
  href: string | null,
  className: string
): ReactNode {
  if (!href) return text;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
    >
      {text}
    </a>
  );
}

function renderLegalAddressCell(
  row: NumberRangeRow,
  isDiffView: boolean
): ReactNode {
  const display =
    row.legalAddress && row.legalAddress.length > 0 ? row.legalAddress : "—";
  if (display === "—") return display;
  return renderLinkedText(
    display,
    yandexMapsUrl(row.legalAddress),
    linkClass(row, isDiffView)
  );
}

function renderInnCell(row: NumberRangeRow, isDiffView: boolean): ReactNode {
  const display = row.inn && row.inn.length > 0 ? row.inn : "—";
  if (display === "—") return display;
  return renderLinkedText(
    display,
    dadataPartyUrl(row.inn),
    linkClass(row, isDiffView)
  );
}

function renderDiffDetailButton(
  label: string,
  row: NumberRangeRow,
  onOpenDiffDetail: (row: NumberRangeRow) => void
): ReactNode {
  if (label === "—") return label;
  return (
    <button
      type="button"
      className="text-left underline decoration-current underline-offset-2 hover:opacity-80"
      onClick={() => onOpenDiffDetail(row)}
    >
      {label}
    </button>
  );
}

export function renderRangeCell({
  row,
  columnId,
  isDiffView,
  onOpenDiffDetail,
}: {
  row: NumberRangeRow;
  columnId: DiffTableColumnId;
  isDiffView: boolean;
  onOpenDiffDetail: (row: NumberRangeRow) => void;
}): ReactNode {
  switch (columnId) {
    case "abc":
      return row.abc;
    case "rangeStart":
      return formatRangeSegment(row.rangeStart);
    case "rangeEnd":
      return formatRangeSegment(row.rangeEnd);
    case "capacity":
      return formatNumber(row.capacity);
    case "operator":
      return row.operator;
    case "garTerritory":
      return row.garTerritory;
    case "legalAddress":
      return renderLegalAddressCell(row, isDiffView);
    case "inn":
      return renderInnCell(row, isDiffView);
    case "uvrAntifraud":
      return row.uvrAntifraud != null ? String(row.uvrAntifraud) : "—";
    case "changeStatus":
      return renderDiffDetailButton(
        formatChangeStatusLabel(row),
        row,
        onOpenDiffDetail
      );
    case "changedFields":
      return renderDiffDetailButton(
        formatChangedFieldsLabel(row),
        row,
        onOpenDiffDetail
      );
    default:
      return null;
  }
}

export function ColumnWidthProbe({
  texts,
  fontClassName,
  onMeasure,
}: {
  texts: Record<string, string>;
  fontClassName: string;
  onMeasure: (widths: Record<string, number>) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onMeasureRef = useRef(onMeasure);
  onMeasureRef.current = onMeasure;
  const signature = JSON.stringify(texts);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled || !hostRef.current) return;
      const next: Record<string, number> = {};
      hostRef.current
        .querySelectorAll<HTMLElement>("[data-col]")
        .forEach((el) => {
          const id = el.dataset.col;
          if (!id) return;
          next[id] = Math.ceil(el.getBoundingClientRect().width) + 1;
        });
      onMeasureRef.current(next);
    };
    measure();
    const ready = document.fonts?.ready;
    if (ready) void ready.then(measure);
    return () => {
      cancelled = true;
    };
  }, [signature, fontClassName]);

  return (
    <div
      ref={hostRef}
      aria-hidden
      className={cn(
        fontClassName,
        "pointer-events-none fixed top-0 left-0 -z-10 opacity-0"
      )}
    >
      {Object.entries(texts).map(([id, text]) => (
        <span
          key={id}
          data-col={id}
          className={cn(
            "inline-block px-2 text-xs whitespace-nowrap",
            BOLD_COLUMNS.has(id) && "font-bold"
          )}
        >
          {text || " "}
        </span>
      ))}
    </div>
  );
}

export function RangesTableLegend({ isDiffView }: { isDiffView: boolean }) {
  if (isDiffView) {
    return (
      <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
        Режим просмотра расхождений: зелёный — добавлено, жёлтый — изменено,
        красный — удалено. Колонка «Статус» — тип события; «Изменения» —
        какие поля отличаются. Нажмите на «Статус» или «Изменения», чтобы
        открыть детализацию «предыдущая / новая версия».
      </div>
    );
  }
  return (
    <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">
      Подсветка строк: ярко-жёлтый — Фронтир Нетворк; синий — ABC 80x;
      светло-зелёный — ABC 9xx. Красные линии — разрывы нумерации ABC.
    </div>
  );
}
