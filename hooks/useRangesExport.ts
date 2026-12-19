"use client";

import { useRef, useState } from "react";
import { getErrorUserMessage } from "@/lib/api/apiClientError";
import { buildFilterParams, mapFetchResponseError } from "@/lib/api/client";
import {
  EXPORT_ASYNC_THRESHOLD,
  EXPORT_ROW_WARN_THRESHOLD,
} from "@/lib/export/exportLimits";
import type { FiltersDTO } from "@/packages/shared/contracts/filters.schema";

export interface ExportProgressState {
  status: string;
  rowsWritten: number;
  totalRows: number;
}

interface UseRangesExportParams {
  debouncedFilters: FiltersDTO;
  datasetParam: string;
  exportCount: number | undefined;
  onToast: (message: string, variant: "success" | "error") => void;
}

function downloadExportFile(href: string) {
  const link = document.createElement("a");
  link.href = href;
  link.download = "ranges-export.xlsx";
  link.click();
}

export function useRangesExport({
  debouncedFilters,
  datasetParam,
  exportCount,
  onToast,
}: UseRangesExportParams) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportJobId, setExportJobId] = useState<string | null>(null);
  const [exportProgress, setExportProgress] =
    useState<ExportProgressState | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const pollExportJob = async (jobId: string, totalRows: number) => {
    setExportJobId(jobId);
    setExportProgress({
      status: "pending",
      rowsWritten: 0,
      totalRows,
    });

    while (true) {
      await new Promise((resolve) => window.setTimeout(resolve, 1000));
      const statusRes = await fetch(`/api/export/jobs/${jobId}`);
      if (!statusRes.ok) {
        const mapped = await mapFetchResponseError(statusRes);
        throw new Error(mapped.userMessage);
      }
      const statusJson = (await statusRes.json()) as {
        status: string;
        rowsWritten: number;
        totalRows: number;
        errorMessage?: string | null;
      };
      setExportProgress({
        status: statusJson.status,
        rowsWritten: statusJson.rowsWritten,
        totalRows: statusJson.totalRows || totalRows,
      });

      if (statusJson.status === "completed") {
        downloadExportFile(`/api/export/jobs/${jobId}/download`);
        onToast("Экспорт XLSX завершён", "success");
        return;
      }
      if (statusJson.status === "failed") {
        throw new Error(
          statusJson.errorMessage || "Не удалось сформировать XLSX"
        );
      }
      if (statusJson.status === "cancelled") {
        onToast("Экспорт отменён", "error");
        return;
      }
    }
  };

  const handleCancelExport = async () => {
    exportAbortRef.current?.abort();
    if (exportJobId) {
      await fetch(`/api/export/jobs/${exportJobId}/cancel`, { method: "POST" });
      setExportProgress((prev) =>
        prev ? { ...prev, status: "cancelled" } : prev
      );
    }
    setIsExporting(false);
  };

  const handleExport = async () => {
    if (
      exportCount != null &&
      exportCount > EXPORT_ROW_WARN_THRESHOLD &&
      !window.confirm(
        `Будет выгружено ${exportCount.toLocaleString("ru-RU")} строк (полный набор по фильтрам). Подготовка может занять некоторое время. Продолжить?`
      )
    ) {
      return;
    }

    setIsExporting(true);
    setExportProgress(null);
    setExportJobId(null);

    const params = buildFilterParams(debouncedFilters);
    params.set("dataset", datasetParam);
    const qs = params.toString();

    try {
      const useAsync =
        exportCount == null || exportCount > EXPORT_ASYNC_THRESHOLD;

      if (useAsync) {
        const startRes = await fetch(`/api/export/jobs?${qs}`, {
          method: "POST",
        });
        if (!startRes.ok) {
          const mapped = await mapFetchResponseError(startRes);
          throw new Error(mapped.userMessage);
        }
        const startJson = (await startRes.json()) as {
          jobId: string;
          totalRows: number;
        };
        await pollExportJob(startJson.jobId, startJson.totalRows);
      } else {
        const controller = new AbortController();
        exportAbortRef.current = controller;
        setExportProgress({
          status: "running",
          rowsWritten: 0,
          totalRows: exportCount ?? 0,
        });
        const response = await fetch(`/api/export/ranges?${qs}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          const mapped = await mapFetchResponseError(response);
          throw new Error(mapped.userMessage);
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        downloadExportFile(url);
        URL.revokeObjectURL(url);
        setExportProgress({
          status: "completed",
          rowsWritten: exportCount ?? 0,
          totalRows: exportCount ?? 0,
        });
        onToast("Экспорт XLSX завершён", "success");
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        onToast("Экспорт отменён", "error");
      } else {
        onToast(getErrorUserMessage(error, "Ошибка экспорта XLSX"), "error");
        setExportProgress((prev) =>
          prev ? { ...prev, status: "failed" } : prev
        );
      }
    } finally {
      exportAbortRef.current = null;
      setIsExporting(false);
    }
  };

  const dismissExportProgress = () => {
    setExportProgress(null);
    setExportJobId(null);
  };

  return {
    isExporting,
    exportProgress,
    handleExport,
    handleCancelExport,
    dismissExportProgress,
  };
}
