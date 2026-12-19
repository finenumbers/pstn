"use client";

import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isApiErrorCode } from "@/lib/api/apiClientError";
import type { RangesSortItem } from "@/lib/sort/normalizeRangesSort";
import type { RangesTableAction } from "@/lib/table/rangesTableState";
import {
  buildRangesPageSearchParams,
  parseDatasetFromSearchParams,
  parseRangesTableFromSearchParams,
} from "@/lib/url/rangesPageUrl";
import type { DatasetRef } from "@/packages/shared/contracts/dataset.schema";
import {
  serializeSort,
  type FiltersDTO,
} from "@/packages/shared/contracts/filters.schema";

interface UseRangesUrlSyncParams {
  debouncedFilters: FiltersDTO;
  sortingForQuery: RangesSortItem[];
  selectedDataset: DatasetRef;
  setSelectedDataset: Dispatch<SetStateAction<DatasetRef>>;
  dispatch: Dispatch<RangesTableAction>;
  onResetRangesCache: () => void;
  datasetError: unknown;
  onToast: (message: string, variant: "success" | "error") => void;
}

interface TextFiltersSnapshot {
  rangeStart: string;
  rangeEnd: string;
  capacity: string;
  phoneNumber: string;
}

export function useRangesUrlSync({
  debouncedFilters,
  sortingForQuery,
  selectedDataset,
  setSelectedDataset,
  dispatch,
  onResetRangesCache,
  datasetError,
  onToast,
}: UseRangesUrlSyncParams) {
  const queryClient = useQueryClient();
  const [urlHydrated, setUrlHydrated] = useState(false);
  const urlHistoryInitializedRef = useRef(false);
  const pendingHydratedTextRef = useRef<TextFiltersSnapshot | null>(null);
  const sortQueryKey = serializeSort(sortingForQuery);

  // Hydrate initial filters/sorting/dataset after mount so SSR and client initial HTML match
  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const parsed = parseRangesTableFromSearchParams(searchParams);
    const dataset = parseDatasetFromSearchParams(searchParams);

    if (parsed) {
      dispatch({ type: "SET_FILTERS", filters: parsed.filters });
      dispatch({ type: "SET_SORTING", sorting: parsed.sorting });
      pendingHydratedTextRef.current = {
        rangeStart: parsed.filters.rangeStart,
        rangeEnd: parsed.filters.rangeEnd,
        capacity: parsed.filters.capacity,
        phoneNumber: parsed.filters.phoneNumber,
      };
    }
    if (dataset.kind !== "current") {
      setSelectedDataset(dataset);
    }
    setUrlHydrated(true);
  }, [dispatch, setSelectedDataset]);

  useEffect(() => {
    if (!urlHydrated) return;

    const pendingText = pendingHydratedTextRef.current;
    if (pendingText) {
      const textCaughtUp =
        debouncedFilters.rangeStart === pendingText.rangeStart &&
        debouncedFilters.rangeEnd === pendingText.rangeEnd &&
        debouncedFilters.capacity === pendingText.capacity &&
        debouncedFilters.phoneNumber === pendingText.phoneNumber;
      if (!textCaughtUp) return;
      pendingHydratedTextRef.current = null;
    }

    const params = buildRangesPageSearchParams(
      debouncedFilters,
      sortingForQuery,
      selectedDataset
    );
    const qs = params.toString();
    const next = qs
      ? `${window.location.pathname}?${qs}`
      : window.location.pathname;
    const current = window.location.pathname + window.location.search;
    if (current !== next) {
      const hadAsOf = new URLSearchParams(window.location.search).has("asOf");
      if (urlHistoryInitializedRef.current && !hadAsOf) {
        window.history.pushState(null, "", next);
      } else {
        window.history.replaceState(null, "", next);
      }
    }
    urlHistoryInitializedRef.current = true;
  }, [
    urlHydrated,
    debouncedFilters,
    sortQueryKey,
    sortingForQuery,
    selectedDataset,
  ]);

  useEffect(() => {
    const handlePopState = () => {
      const searchParams = new URLSearchParams(window.location.search);
      const parsed = parseRangesTableFromSearchParams(searchParams);
      const dataset = parseDatasetFromSearchParams(searchParams);
      if (parsed) {
        dispatch({ type: "SET_FILTERS", filters: parsed.filters });
        dispatch({ type: "SET_SORTING", sorting: parsed.sorting });
      } else {
        dispatch({ type: "RESET_ALL" });
      }
      setSelectedDataset(dataset);
      onResetRangesCache();
      queryClient.removeQueries({ queryKey: ["ranges"] });

      if (!searchParams.has("asOf")) return;
      searchParams.delete("asOf");
      const qs = searchParams.toString();
      const next = qs
        ? `${window.location.pathname}?${qs}`
        : window.location.pathname;
      window.history.replaceState(null, "", next);
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [dispatch, setSelectedDataset, onResetRangesCache, queryClient]);

  useEffect(() => {
    if (selectedDataset.kind !== "diff") return;
    if (!datasetError) return;
    if (!isApiErrorCode(datasetError, "DATASET_NOT_FOUND")) return;

    setSelectedDataset({ kind: "current" });
    onResetRangesCache();
    onToast("Снимок расхождений не найден, показан текущий датасет", "success");
    queryClient.removeQueries({ queryKey: ["ranges"] });

    const params = buildRangesPageSearchParams(
      debouncedFilters,
      sortingForQuery,
      { kind: "current" }
    );
    const qs = params.toString();
    const next = qs
      ? `${window.location.pathname}?${qs}`
      : window.location.pathname;
    window.history.replaceState(null, "", next);
  }, [
    selectedDataset.kind,
    datasetError,
    debouncedFilters,
    sortingForQuery,
    setSelectedDataset,
    onResetRangesCache,
    onToast,
    queryClient,
  ]);
}
