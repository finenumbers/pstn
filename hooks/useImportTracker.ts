"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useImportStart, useImportStatus } from "@/hooks/useImportStatus";
import { getErrorUserMessage } from "@/lib/api/apiClientError";
import { queryKeys } from "@/lib/query/queryKeys";

interface UseImportTrackerParams {
  onToast: (message: string, variant: "success" | "error") => void;
}

export function useImportTracker({ onToast }: UseImportTrackerParams) {
  const [trackedJobId, setTrackedJobId] = useState<string | null>(null);
  const [dismissedJobId, setDismissedJobId] = useState<string | null>(null);
  const prevImportStatus = useRef<string | undefined>(undefined);
  const queryClient = useQueryClient();

  const importStart = useImportStart();
  const importStatus = useImportStatus(trackedJobId);

  const trackedImport =
    importStatus.data?.jobId === trackedJobId ? importStatus.data : undefined;

  const importJobActive =
    Boolean(trackedImport?.jobId) &&
    (trackedImport?.status === "running" ||
      trackedImport?.status === "pending");

  const isImporting = importJobActive || importStart.isPending;

  const showImportProgress =
    Boolean(trackedJobId) &&
    Boolean(trackedImport?.progress) &&
    dismissedJobId !== trackedJobId &&
    (trackedImport?.status === "pending" ||
      trackedImport?.status === "running" ||
      trackedImport?.status === "completed" ||
      trackedImport?.status === "failed" ||
      trackedImport?.status === "skipped");

  useEffect(() => {
    const data = importStatus.data;
    if (!data?.jobId || trackedJobId) return;
    if (data.status === "pending" || data.status === "running") {
      setTrackedJobId(data.jobId);
    }
  }, [importStatus.data, trackedJobId]);

  useEffect(() => {
    const data = trackedImport;
    if (!data?.jobId || data.jobId !== trackedJobId) return;

    const status = data.status;
    if (
      status &&
      status !== prevImportStatus.current &&
      (status === "completed" || status === "skipped")
    ) {
      queryClient.invalidateQueries({ queryKey: ["ranges"] });
      queryClient.invalidateQueries({ queryKey: ["facets"] });
      queryClient.invalidateQueries({ queryKey: ["summary"] });
      queryClient.invalidateQueries({ queryKey: ["datasets"] });
      queryClient.invalidateQueries({ queryKey: queryKeys.storage() });
    }

    prevImportStatus.current = status;
  }, [trackedImport, trackedJobId, queryClient]);

  useEffect(() => {
    if (
      trackedImport?.status !== "completed" &&
      trackedImport?.status !== "skipped"
    ) {
      return;
    }
    if (trackedImport.jobId !== trackedJobId) return;

    const timer = window.setTimeout(() => {
      setDismissedJobId(trackedJobId);
    }, 8000);

    return () => window.clearTimeout(timer);
  }, [trackedImport?.status, trackedImport?.jobId, trackedJobId]);

  const handleLoadData = async () => {
    try {
      const result = await importStart.mutateAsync();
      setDismissedJobId(null);
      setTrackedJobId(result.jobId);
    } catch (error) {
      onToast(
        getErrorUserMessage(error, "Не удалось запустить загрузку данных."),
        "error"
      );
    }
  };

  const handleDismissImportProgress = () => {
    if (trackedJobId) {
      setDismissedJobId(trackedJobId);
    }
  };

  return {
    trackedJobId,
    trackedImport,
    isImporting,
    showImportProgress,
    importStatusError:
      importStatus.isError && trackedJobId ? importStatus.error : null,
    handleLoadData,
    handleDismissImportProgress,
  };
}
