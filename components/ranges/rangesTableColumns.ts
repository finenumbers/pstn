import {
  DIFF_CHANGE_STATUS_LABELS,
  DIFF_CHANGED_FIELD_LABELS,
} from "@/lib/diff/diffChangedFields";
import type {
  FiltersDTO,
  SortableColumn,
} from "@/packages/shared/contracts/filters.schema";

export const COLUMN_ORDER = [
  "abc",
  "rangeStart",
  "rangeEnd",
  "capacity",
  "operator",
  "garTerritory",
  "legalAddress",
  "inn",
  "uvrAntifraud",
] as const;

export const DIFF_COLUMN_ORDER = [
  ...COLUMN_ORDER,
  "changeStatus",
  "changedFields",
] as const;

export type TableColumnId = (typeof COLUMN_ORDER)[number];
export type DiffTableColumnId = (typeof DIFF_COLUMN_ORDER)[number];
export type FacetTableColumnId =
  | "abc"
  | "operator"
  | "garTerritory"
  | "inn"
  | "uvrAntifraud"
  | "changeStatus"
  | "changedFields";

export const COLUMN_LABELS: Record<TableColumnId, string> = {
  abc: "ABC",
  rangeStart: "Начало",
  rangeEnd: "Конец",
  capacity: "Емкость",
  operator: "Оператор связи",
  garTerritory: "Территория ГАР",
  legalAddress: "Юридический адрес",
  inn: "ИНН",
  uvrAntifraud: "УВр Антифрод",
};

export const DIFF_COLUMN_LABELS: Record<DiffTableColumnId, string> = {
  ...COLUMN_LABELS,
  changeStatus: "Статус",
  changedFields: "Изменения",
};

export const BOLD_COLUMNS = new Set<string>(["rangeStart", "rangeEnd"]);
export const RIGHT_ALIGN_COLUMNS = new Set<string>([
  "capacity",
  "inn",
  "uvrAntifraud",
]);
export const SORT_COLUMNS = new Set<SortableColumn>([
  "rangeStart",
  "rangeEnd",
  "capacity",
]);

/** py-0.5 + text-xs line + border, before measureElement corrects it. */
export const ESTIMATED_ROW_HEIGHT = 21;

export const HEAD_CLASS =
  "sticky top-0 z-20 h-7 bg-background px-2 text-left align-middle text-xs font-medium whitespace-nowrap text-foreground shadow-[inset_-1px_-1px_0_0_var(--color-border)] last:shadow-[inset_0_-1px_0_0_var(--color-border)]";

export const CELL_CLASS =
  "border-b border-r px-2 py-0.5 align-middle text-xs whitespace-nowrap last:border-r-0";

export function facetValues(filters: FiltersDTO, columnId: string): string[] {
  switch (columnId) {
    case "abc":
      return filters.abc;
    case "operator":
      return filters.operator;
    case "garTerritory":
      return filters.garTerritory;
    case "inn":
      return filters.inn;
    case "uvrAntifraud":
      return filters.uvrAntifraud;
    case "changeStatus":
      return filters.changeStatus;
    case "changedFields":
      return filters.changedFields;
    default:
      return [];
  }
}

export function isFacetColumn(columnId: string): columnId is FacetTableColumnId {
  return (
    columnId === "abc" ||
    columnId === "operator" ||
    columnId === "garTerritory" ||
    columnId === "inn" ||
    columnId === "uvrAntifraud" ||
    columnId === "changeStatus" ||
    columnId === "changedFields"
  );
}

export function getFacetOptionFormatter(
  columnId: FacetTableColumnId
): ((value: string) => string) | undefined {
  if (columnId === "changeStatus") {
    return (value: string) =>
      DIFF_CHANGE_STATUS_LABELS[
        value as keyof typeof DIFF_CHANGE_STATUS_LABELS
      ] ?? value;
  }
  if (columnId === "changedFields") {
    return (value: string) =>
      DIFF_CHANGED_FIELD_LABELS[
        value as keyof typeof DIFF_CHANGED_FIELD_LABELS
      ] ?? value;
  }
  return undefined;
}
