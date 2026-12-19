"use client";

import { useCallback, useReducer, useState } from "react";
import type { SortingState } from "@tanstack/react-table";
import { useQueryClient } from "@tanstack/react-query";
import { ActiveFilterChips } from "@/components/ranges/ActiveFilterChips";
import { ExportProgressBanner } from "@/components/ranges/ExportProgressBanner";
import { ImportProgressCard } from "@/components/ranges/ImportProgressCard";
import { KpiSummaryBar } from "@/components/ranges/KpiSummaryBar";
import { RangesTable } from "@/components/ranges/RangesTable";
import { AppToast } from "@/components/ui/app-toast";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useFacetsQuery } from "@/hooks/useFacetsQuery";
import { useImportTracker } from "@/hooks/useImportTracker";
import { useRangesExport } from "@/hooks/useRangesExport";
import { useRangesInfiniteQuery } from "@/hooks/useRangesQuery";
import { useRangesUrlSync } from "@/hooks/useRangesUrlSync";
import { useGlobalSummaryQuery, useSummaryQuery } from "@/hooks/useSummaryQuery";
import { getErrorUserMessage } from "@/lib/api/apiClientError";
import { hasActiveFilters } from "@/lib/filters/hasActiveFilters";
import { mergeDebouncedTextFilters } from "@/lib/filters/mergeDebouncedTextFilters";
import { removeArrayFilterValue } from "@/lib/filters/removeArrayFilterValue";
import {
  normalizeRangesSort,
  sortFromSingleColumn,
} from "@/lib/sort/normalizeRangesSort";
import {
  canResetRangesTable,
  initialTableState,
  rangesTableReducer,
} from "@/lib/table/rangesTableState";
import {
  serializeDatasetParam,
  type DatasetRef,
} from "@/packages/shared/contracts/dataset.schema";
import {
  DEFAULT_SORT,
  FACET_COLUMNS,
  serializeSort,
  type FiltersDTO,
  type SortableColumn,
  type SummaryResponse,
} from "@/packages/shared/contracts/filters.schema";

const FACET_FILTER_FIELDS: ReadonlyArray<(typeof FACET_COLUMNS)[number]> =
  FACET_COLUMNS;

function clearFacetSearchField(
  prev: Record<string, string>,
  field: string
): Record<string, string> {
  if (!prev[field]) return prev;
  const next = { ...prev };
  delete next[field];
  return next;
}

export function RangesPageContent() {
  const [state, dispatch] = useReducer(rangesTableReducer, initialTableState);
  const [facetSearch, setFacetSearch] = useState<Record<string, string>>({});
  const [rangesResetKey, setRangesResetKey] = useState(0);
  const [selectedDataset, setSelectedDataset] = useState<DatasetRef>({
    kind: "current",
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastVariant, setToastVariant] = useState<"success" | "error">(
    "success"
  );
  const queryClient = useQueryClient();

  const showToast = useCallback(
    (message: string, variant: "success" | "error") => {
      setToastVariant(variant);
      setToastMessage(message);
    },
    []
  );

  const incrementResetKey = useCallback(() => {
    setRangesResetKey((key) => key + 1);
  }, []);

  const otherTextDebounced = useDebouncedValue(
    {
      rangeStart: state.filters.rangeStart,
      rangeEnd: state.filters.rangeEnd,
      capacity: state.filters.capacity,
    },
    300
  );
  const phoneDebounced = useDebouncedValue(state.filters.phoneNumber, 500);
  const debouncedFacetSearch = useDebouncedValue(facetSearch, 300);

  const debouncedFilters: FiltersDTO = mergeDebouncedTextFilters(
    state.filters,
    {
      ...otherTextDebounced,
      phoneNumber: phoneDebounced,
    }
  );

  const debouncedFiltersKey = JSON.stringify(debouncedFilters);
  const filtersActive = hasActiveFilters(debouncedFilters);

  const sortingForQuery = normalizeRangesSort(
    state.sorting.map((s) => ({
      id: s.id as SortableColumn,
      desc: s.desc ?? false,
    }))
  );

  const rangesQuery = useRangesInfiniteQuery({
    filters: debouncedFilters,
    sorting: sortingForQuery,
    pageSize: state.pageSize,
    dataset: selectedDataset,
  });

  const isDiffView = selectedDataset.kind === "diff";
  const datasetParam = serializeDatasetParam(selectedDataset);

  const rangesData =
    rangesQuery.data?.pages.flatMap((page) => page.data) ?? [];
  const totalRows = rangesQuery.data?.pages[0]?.meta.totalRows ?? 0;
  const rangesListKey = `${datasetParam}:${debouncedFiltersKey}:${serializeSort(sortingForQuery)}:${rangesResetKey}`;

  const globalSummaryQuery = useGlobalSummaryQuery(selectedDataset);
  const rangesReadyForSecondaryQueries =
    !filtersActive || rangesQuery.isFetched || rangesQuery.isSuccess;
  const filteredSummaryQuery = useSummaryQuery(debouncedFilters, {
    enabled: filtersActive && rangesReadyForSecondaryQueries,
    dataset: selectedDataset,
  });
  const facetsQuery = useFacetsQuery(debouncedFilters, debouncedFacetSearch, {
    enabled: rangesReadyForSecondaryQueries,
    dataset: selectedDataset,
  });

  const mergedSummary: SummaryResponse | undefined =
    globalSummaryQuery.data?.global
      ? {
          loadedAt: globalSummaryQuery.data.loadedAt ?? null,
          global: globalSummaryQuery.data.global,
          filtered:
            filtersActive && filteredSummaryQuery.data
              ? filteredSummaryQuery.data.filtered
              : globalSummaryQuery.data.global,
          uvrBinding:
            globalSummaryQuery.data.uvrBinding ??
            filteredSummaryQuery.data?.uvrBinding ?? {
              registryOperators: 0,
              matchedDistinctInns: 0,
            },
        }
      : filteredSummaryQuery.data;

  const summaryLoading =
    (globalSummaryQuery.isLoading && !globalSummaryQuery.data) ||
    (filtersActive &&
      rangesReadyForSecondaryQueries &&
      filteredSummaryQuery.isLoading &&
      !filteredSummaryQuery.data);

  const summaryError =
    filtersActive && filteredSummaryQuery.isError
      ? getErrorUserMessage(
          filteredSummaryQuery.error,
          "Ошибка загрузки KPI"
        )
      : globalSummaryQuery.isError
        ? getErrorUserMessage(globalSummaryQuery.error, "Ошибка загрузки KPI")
        : undefined;

  const datasetError =
    rangesQuery.error ??
    globalSummaryQuery.error ??
    (filtersActive ? filteredSummaryQuery.error : undefined);

  useRangesUrlSync({
    debouncedFilters,
    sortingForQuery,
    selectedDataset,
    setSelectedDataset,
    dispatch,
    onResetRangesCache: incrementResetKey,
    datasetError,
    onToast: showToast,
  });

  const {
    trackedImport,
    isImporting,
    showImportProgress,
    importStatusError,
    handleLoadData,
    handleDismissImportProgress,
  } = useImportTracker({ onToast: showToast });

  const exportCount = filtersActive
    ? mergedSummary?.filtered.rangeCount
    : mergedSummary?.global.rangeCount;

  const {
    isExporting,
    exportProgress,
    handleExport,
    handleCancelExport,
    dismissExportProgress,
  } = useRangesExport({
    debouncedFilters,
    datasetParam,
    exportCount,
    onToast: showToast,
  });

  const handleFilterChange = (
    field: keyof FiltersDTO,
    value: FiltersDTO[keyof FiltersDTO]
  ) => {
    dispatch({ type: "SET_FILTER", field, value });
    if (
      FACET_FILTER_FIELDS.includes(
        field as (typeof FACET_FILTER_FIELDS)[number]
      ) &&
      Array.isArray(value) &&
      value.length === 0
    ) {
      setFacetSearch((prev) => clearFacetSearchField(prev, field));
    }
  };

  const handleRemoveFilter = (field: keyof FiltersDTO, value?: string) => {
    const current = state.filters[field];
    if (Array.isArray(current)) {
      const next =
        value !== undefined ? removeArrayFilterValue(current, value) : [];
      handleFilterChange(field, next as FiltersDTO[keyof FiltersDTO]);
    } else if (!Array.isArray(current)) {
      handleFilterChange(field, "" as FiltersDTO[keyof FiltersDTO]);
    }
  };

  const handleSortingChange = (sorting: SortingState) => {
    const primary =
      sorting.length > 0
        ? {
            id: sorting[0].id as SortableColumn,
            desc: sorting[0].desc ?? false,
          }
        : DEFAULT_SORT[0];

    dispatch({
      type: "SET_SORTING",
      sorting: sortFromSingleColumn(primary.id, primary.desc),
    });
  };

  const handleResetAll = () => {
    dispatch({ type: "RESET_ALL" });
    setFacetSearch({});
    setSelectedDataset({ kind: "current" });
    incrementResetKey();
    queryClient.removeQueries({ queryKey: ["ranges"] });
    window.history.replaceState(null, "", window.location.pathname);
  };

  const handleDatasetChange = (dataset: DatasetRef) => {
    setSelectedDataset(dataset);
    incrementResetKey();
    queryClient.removeQueries({ queryKey: ["ranges"] });
  };

  const handleFacetSearchChange = useCallback(
    (column: string, search: string) => {
      setFacetSearch((prev) => {
        if (!search.trim()) {
          return clearFacetSearchField(prev, column);
        }
        if (prev[column] === search) return prev;
        return { ...prev, [column]: search };
      });
    },
    []
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-4 py-3">
      <KpiSummaryBar
        summary={mergedSummary}
        isLoading={summaryLoading}
        summaryError={summaryError}
        isImporting={isImporting}
        isExporting={isExporting}
        phoneNumber={state.filters.phoneNumber}
        onPhoneNumberChange={(value) =>
          handleFilterChange("phoneNumber", value)
        }
        onLoadData={handleLoadData}
        onExport={handleExport}
        onResetFilters={handleResetAll}
        hasActiveFilters={
          canResetRangesTable(
            debouncedFilters,
            rangesQuery.data?.pages.length ?? 0,
            state.sorting
          ) || selectedDataset.kind !== "current"
        }
        selectedDataset={selectedDataset}
        onDatasetChange={handleDatasetChange}
      />

      {importStatusError && (
        <div
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900"
          role="alert"
        >
          Не удалось получить статус загрузки.{" "}
          {getErrorUserMessage(
            importStatusError,
            "Проверьте соединение и обновите страницу."
          )}
        </div>
      )}

      {showImportProgress && trackedImport && (
        <ImportProgressCard
          status={trackedImport}
          onDismiss={handleDismissImportProgress}
          onRetry={handleLoadData}
        />
      )}

      {exportProgress && (
        <ExportProgressBanner
          status={exportProgress.status}
          rowsWritten={exportProgress.rowsWritten}
          totalRows={exportProgress.totalRows}
          onCancel={
            isExporting &&
            (exportProgress.status === "pending" ||
              exportProgress.status === "running")
              ? handleCancelExport
              : undefined
          }
          onDismiss={dismissExportProgress}
        />
      )}

      <ActiveFilterChips
        filters={state.filters}
        onRemove={handleRemoveFilter}
      />

      <RangesTable
        listKey={rangesListKey}
        data={rangesData}
        totalRows={totalRows}
        sorting={state.sorting}
        filters={state.filters}
        facets={facetsQuery.data}
        facetsLoading={facetsQuery.isLoading}
        facetSearch={facetSearch}
        onFacetSearchChange={handleFacetSearchChange}
        onSortingChange={handleSortingChange}
        onFilterChange={handleFilterChange}
        hasMore={rangesQuery.hasNextPage ?? false}
        onLoadMore={() => rangesQuery.fetchNextPage()}
        isLoading={rangesQuery.isLoading}
        isFetching={rangesQuery.isFetching && !rangesQuery.isFetchingNextPage}
        isFetchingNextPage={rangesQuery.isFetchingNextPage}
        errorMessage={
          rangesQuery.isError && rangesData.length === 0
            ? getErrorUserMessage(
                rangesQuery.error,
                "Не удалось загрузить данные"
              )
            : undefined
        }
        loadMoreError={
          rangesQuery.isFetchNextPageError
            ? getErrorUserMessage(
                rangesQuery.error,
                "Не удалось загрузить следующую страницу"
              )
            : undefined
        }
        facetsError={
          facetsQuery.isError
            ? getErrorUserMessage(
                facetsQuery.error,
                "Не удалось загрузить фильтры"
              )
            : undefined
        }
        isDiffView={isDiffView}
      />

      <AppToast
        message={toastMessage}
        variant={toastVariant}
        onDismiss={() => setToastMessage(null)}
      />
    </div>
  );
}
