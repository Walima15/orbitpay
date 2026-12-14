import { describe, expect, it, vi, beforeEach } from "vitest";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { buildPaymentRequired, extractPaymentHeaders } from "./gateway";
import type { Tool } from "./types";

const tool: Tool = {
  id: 1,
  provider: "GPROV",
  slug: "fx-live",
  name: "FX",
  description: "desc",
  price_per_call: "500000",
  endpoint_hint: "https://x",
  active: true,
  total_calls: 0,
  total_earned: "0",
};

describe("buildPaymentRequired", () => {
  it("returns HTTP 402 payload with contract + price", () => {
    const body = buildPaymentRequired(tool);
    expect(body.status).toBe(402);
    expect(body.error).toBe("payment_required");
    expect(body.toolId).toBe(1);
    expect(body.slug).toBe("fx-live");
    expect(body.priceStroops).toBe("500000");
    expect(body.network).toBe("testnet");
    expect(body.asset).toBe("native");
    expect(body.contractId).toMatch(/^C/);
  });
});

describe("extractPaymentHeaders", () => {
  it("returns nulls when headers missing", () => {
    const h = new Headers();
    expect(extractPaymentHeaders(h)).toEqual({ callId: null, txHash: null });
  });

  it("parses valid call id and tx hash", () => {
    const h = new Headers({
      "x-orbitpay-call-id": "12",
      "x-orbitpay-tx-hash": "a".repeat(64),
    });
    expect(extractPaymentHeaders(h)).toEqual({
      callId: 12,
      txHash: "a".repeat(64),
    });
  });

  it("rejects malformed values", () => {
    const h = new Headers({
      "x-orbitpay-call-id": "nope",
      "x-orbitpay-tx-hash": "short",
    });
    expect(extractPaymentHeaders(h)).toEqual({ callId: null, txHash: null });
  });
});

describe("authorizeGatewayAccess", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("returns 402 when payment headers absent", async () => {
    const { authorizeGatewayAccess } = await import("./gateway");
    const res = await authorizeGatewayAccess({
      tool,
      callId: null,
      txHash: null,
    });
    expect(res.authorized).toBe(false);
    if (!res.authorized) {
      expect(res.status).toBe(402);
      expect((res.body as { error: string }).error).toBe("payment_required");
    }
  });

  it("returns 403 when receipt verification fails", async () => {
    vi.doMock("./soroban", () => ({
      verifyCallReceipt: vi.fn(async () => ({
        ok: false,
        reason: "Receipt not found",
      })),
    }));
    const { authorizeGatewayAccess } = await import("./gateway");
    const res = await authorizeGatewayAccess({
      tool,
      callId: 99,
      txHash: "b".repeat(64),
    });
    expect(res.authorized).toBe(false);
    if (!res.authorized) {
      expect(res.status).toBe(403);
    }
  });

  it("rejects a second use of the same receipt with 409 receipt already used", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "orbitpay-consumed-test-"));
    process.env.ORBITPAY_CONSUMED_DIR = dir;
    process.env.ORBITPAY_FORCE_FS = "true";
    vi.doMock("./soroban", () => ({
      verifyCallReceipt: vi.fn(async () => ({
        ok: true,
        receipt: {
          call_id: 7,
          tool_id: 1,
          payer: "GPAYER",
          provider: "GPROV",
          amount: "500000",
          request_hash: "00",
          timestamp: 0,
        },
      })),
    }));
    const { authorizeGatewayAccess } = await import("./gateway");
    const first = await authorizeGatewayAccess({ tool, callId: 7, txHash: "c".repeat(64) });
    expect(first.authorized).toBe(true);

    const second = await authorizeGatewayAccess({ tool, callId: 7, txHash: "c".repeat(64) });
    expect(second.authorized).toBe(false);
    if (!second.authorized) {
      expect(second.status).toBe(409);
      expect((second.body as { error: string }).error).toBe("receipt_already_used");
      expect((second.body as { reason: string }).reason).toMatch(/receipt already used/);
    }

    // A different receipt is unaffected.
    const other = await authorizeGatewayAccess({ tool, callId: 8, txHash: "d".repeat(64) });
    expect(other.authorized).toBe(true);
    await rm(dir, { recursive: true, force: true });
  });
});
