import { describe, expect, it, vi } from "vitest";
import { getTestHandler } from "../src/__tests__/helpers/convexHandler";
import {
  getPrePublicationQueueHealthInternal,
  logPrePublicationQueueHealthInternal,
} from "./prepublicationObservability";

const getQueueHealthHandler = getTestHandler<unknown>(getPrePublicationQueueHealthInternal);
const logQueueHealthHandler = getTestHandler<unknown>(logPrePublicationQueueHealthInternal);

function makeQueueHealthCtx(attempts: Array<Record<string, unknown>>) {
  return {
    db: {
      query: vi.fn((table: string) => {
        expect(table).toBe("publishAttempts");
        return {
          withIndex: vi.fn(
            (
              indexName: string,
              buildRange: (q: { eq: (field: string, value: unknown) => unknown }) => unknown,
            ) => {
              expect(indexName).toBe("by_status_and_created");
              const equals = new Map<string, unknown>();
              const range = {
                eq(field: string, value: unknown) {
                  equals.set(field, value);
                  return range;
                },
              };
              buildRange(range);
              const matched = attempts
                .filter((attempt) =>
                  Array.from(equals.entries()).every(([field, value]) => attempt[field] === value),
                )
                .sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
              return {
                order: vi.fn((direction: string) => {
                  expect(direction).toBe("asc");
                  return {
                    take: vi.fn(async (limit: number) => matched.slice(0, limit)),
                  };
                }),
              };
            },
          ),
        };
      }),
    },
  };
}

describe("prepublication observability", () => {
  it("reports timeout accumulation, active claims, and oldest ready age", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const ctx = makeQueueHealthCtx([
      {
        status: "pending_checks",
        createdAt: 100_000,
        checkClaimExpiresAt: 0,
        checks: { clawscan: { status: "failed", summary: "clawscan timed out" } },
      },
      {
        status: "pending_checks",
        createdAt: 200_000,
        checkClaimId: "live-worker",
        checkClaimExpiresAt: 1_100_000,
        checks: { clawscan: { status: "pending" } },
      },
      {
        status: "finalized",
        createdAt: 50_000,
        checks: { clawscan: { status: "clean" } },
      },
    ]);

    await expect(getQueueHealthHandler(ctx, {})).resolves.toEqual({
      snapshotAt: 1_000_000,
      pendingChecks: 2,
      pendingChecksIsEstimate: false,
      readyChecks: 1,
      activeClaims: 1,
      retryBackoffChecks: 0,
      timeoutPending: 1,
      scannerFailurePending: 1,
      oldestPendingAgeSeconds: 900,
      oldestReadyAgeSeconds: 900,
      oldestReadyWaitAgeSeconds: 900,
    });
  });

  it("separates retry backoff from worker ownership and measures time ready independently of upload age", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const ctx = makeQueueHealthCtx(
      [
        { createdAt: 100_000, checkClaimExpiresAt: 990_000 },
        { createdAt: 600_000, checkClaimExpiresAt: 800_000 },
        { createdAt: 300_000, checkClaimExpiresAt: 1_100_000 },
        { createdAt: 200_000, checkClaimId: "live", checkClaimExpiresAt: 1_100_000 },
        { createdAt: 400_000, checkClaimId: "expired", checkClaimExpiresAt: 1_000_000 },
        { createdAt: 900_000 },
      ].map((attempt) => ({
        ...attempt,
        status: "pending_checks",
        checks: { clawscan: { status: "pending" } },
      })),
    );

    await expect(getQueueHealthHandler(ctx, {})).resolves.toMatchObject({
      pendingChecks: 6,
      readyChecks: 4,
      activeClaims: 1,
      retryBackoffChecks: 1,
      oldestPendingAgeSeconds: 900,
      oldestReadyAgeSeconds: 900,
      oldestReadyWaitAgeSeconds: 200,
    });
  });

  it("logs a structured event for Axiom monitors", async () => {
    const snapshot = {
      snapshotAt: 1_000_000,
      pendingChecks: 4,
      pendingChecksIsEstimate: false,
      readyChecks: 3,
      activeClaims: 1,
      timeoutPending: 2,
      scannerFailurePending: 2,
      oldestPendingAgeSeconds: 901,
      oldestReadyAgeSeconds: 901,
    };
    const terminalOutcomes = {
      windowHours: 24,
      isEstimate: false,
      lastHour: { finalized: 40, blocked: 1, failed: 4, repeatOutcomes: 0 },
      last24Hours: { finalized: 900, blocked: 9, failed: 60, repeatOutcomes: 1 },
    };
    const alert = {
      rule: "burst",
      outcomeClass: "skillspector_provenance",
      windowStart: 900_000,
      windowEnd: 4_500_000,
      attempts: 4,
      distinctPublishers: 4,
      finalizedInWindow: 40,
      outcomesInWindow: 45,
      failureRate: 0.0889,
    };
    const runQuery = vi.fn(async () => snapshot);
    const runMutation = vi.fn(async () => ({ terminalOutcomes, alerts: [alert] }));
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await expect(logQueueHealthHandler({ runQuery, runMutation }, {})).resolves.toEqual(snapshot);
    expect(log.mock.calls).toEqual([
      [JSON.stringify({ event: "prepublication_queue.snapshot", ...snapshot, terminalOutcomes })],
      [JSON.stringify({ event: "publication_outcome.alert", ...alert, alertedAt: 1_000_000 })],
    ]);
    log.mockRestore();
  });

  it("keeps the queue snapshot when the terminal-outcome evaluation fails", async () => {
    const snapshot = { snapshotAt: 1_000_000, pendingChecks: 1 };
    const runQuery = vi.fn(async () => snapshot);
    const runMutation = vi.fn(async () => {
      throw new Error("raw detail that must not be logged");
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(logQueueHealthHandler({ runQuery, runMutation }, {})).resolves.toEqual(snapshot);
    expect(log.mock.calls).toEqual([
      [JSON.stringify({ event: "prepublication_queue.snapshot", ...snapshot })],
    ]);
    expect(error.mock.calls).toEqual([
      [JSON.stringify({ event: "publication_outcome.evaluation_failed", errorName: "Error" })],
    ]);
    log.mockRestore();
    error.mockRestore();
  });
});
