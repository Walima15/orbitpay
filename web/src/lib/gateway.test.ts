import { describe, expect, it, vi, beforeEach } from "vitest";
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
});
