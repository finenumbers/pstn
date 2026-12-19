import { test, expect } from "@playwright/test";

const MISSING_UUID = "00000000-0000-4000-8000-000000000000";

test.describe("External Lookup API (/api/v1/lookup*)", () => {
  test("rejects unauthenticated requests and serves authorized queries", async ({
    request,
  }) => {
    const configRes = await request.get("/api/v1/lookup/config");
    const apiKey = process.env.EXTERNAL_API_KEY?.trim();

    if (configRes.status() === 503) {
      for (const path of [
        "/api/v1/lookup?phone=9001234567",
        "/api/v1/lookup/search?phone=900123",
        "/api/v1/lookup/by-inn?inn=7707049388",
      ]) {
        const res = await request.get(path);
        expect(res.status()).toBe(503);
      }
      return;
    }

    expect(configRes.status()).toBe(200);

    // Without API key -> 401 on all 3 endpoints
    for (const path of [
      "/api/v1/lookup?phone=9001234567",
      "/api/v1/lookup/search?phone=900123",
      "/api/v1/lookup/by-inn?inn=7707049388",
    ]) {
      const noKeyRes = await request.get(path);
      expect(noKeyRes.status()).toBe(401);
      const body = (await noKeyRes.json()) as { error?: { code?: string } };
      expect(body.error?.code).toBe("UNAUTHORIZED");

      const wrongKeyRes = await request.get(path, {
        headers: { Authorization: "Bearer invalid-key" },
      });
      expect(wrongKeyRes.status()).toBe(401);
    }

    test.skip(!apiKey, "EXTERNAL_API_KEY env var is not set in Playwright runner");

    // Authorized /api/v1/lookup via Bearer header -> 200 or 404 depending on DB contents
    const lookupRes = await request.get("/api/v1/lookup?phone=9001234567", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect([200, 404]).toContain(lookupRes.status());
    const lookupBody = (await lookupRes.json()) as {
      found: boolean;
      phone: string;
    };
    expect(lookupBody.phone).toBe("9001234567");
    expect(lookupBody.found).toBe(lookupRes.status() === 200);

    // Authorized /api/v1/lookup/search via X-Api-Key -> 200
    const searchRes = await request.get("/api/v1/lookup/search?phone=900123", {
      headers: { "X-Api-Key": apiKey! },
    });
    expect(searchRes.status()).toBe(200);
    const searchBody = (await searchRes.json()) as {
      phone: string;
      data: unknown[];
      meta: { page: number; pageSize: number; totalRows: number; hasMore: boolean };
    };
    expect(Array.isArray(searchBody.data)).toBe(true);
    expect(searchBody.meta.page).toBe(1);

    // Authorized /api/v1/lookup/by-inn via X-Api-Key -> 200
    const byInnRes = await request.get("/api/v1/lookup/by-inn?inn=7707049388", {
      headers: { "X-Api-Key": apiKey! },
    });
    expect(byInnRes.status()).toBe(200);
    const byInnBody = (await byInnRes.json()) as {
      inn: string;
      data: unknown[];
      meta: { page: number; pageSize: number; totalRows: number; hasMore: boolean };
    };
    expect(byInnBody.inn).toBe("7707049388");
    expect(Array.isArray(byInnBody.data)).toBe(true);
  });
});

test.describe("Dataset fallback and async export", () => {
  test("falls back to current dataset with toast when diff snapshot UUID does not exist", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.goto(`/ranges?dataset=diff:${MISSING_UUID}`, {
      waitUntil: "networkidle",
    });

    await expect(
      page.getByText("Снимок расхождений не найден, показан текущий датасет")
    ).toBeVisible({ timeout: 10_000 });
    await expect(page).not.toHaveURL(/dataset=diff/);
    await expect(
      page.getByRole("heading", { name: /Телефонная нумерация России/i })
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("creates async export job, polls to completion, and downloads XLSX", async ({
    request,
  }) => {
    const missingStatus = await request.get(`/api/export/jobs/${MISSING_UUID}`);
    expect(missingStatus.status()).toBe(404);

    // Filter by an impossible INN so the async export finishes immediately even on populated DBs
    const startRes = await request.post(
      "/api/export/jobs?filters.inn=0000000000"
    );
    expect(startRes.status()).toBe(202);
    const started = (await startRes.json()) as {
      jobId: string;
      status: string;
      totalRows: number;
    };
    expect(started.jobId).toBeTruthy();
    expect(started.status).toBe("pending");

    let finalStatus = started.status;
    for (let attempt = 0; attempt < 20; attempt++) {
      const statusRes = await request.get(`/api/export/jobs/${started.jobId}`);
      expect(statusRes.status()).toBe(200);
      const statusBody = (await statusRes.json()) as {
        jobId: string;
        status: string;
        rowsWritten: number;
        totalRows: number;
      };
      finalStatus = statusBody.status;
      if (finalStatus === "completed" || finalStatus === "failed") {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    expect(finalStatus).toBe("completed");

    const downloadRes = await request.get(
      `/api/export/jobs/${started.jobId}/download`
    );
    expect(downloadRes.status()).toBe(200);
    expect(downloadRes.headers()["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    const buffer = await downloadRes.body();
    expect(buffer.byteLength).toBeGreaterThan(0);
    // XLSX is a ZIP archive starting with 'PK'
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);
  });
});
