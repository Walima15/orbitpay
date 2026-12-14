import { ORBITPAY, stroopsToXlm } from "./config";
import type { PaymentRequired, Tool } from "./types";
import { verifyCallReceipt } from "./soroban";
import { claimReceipt } from "./consumed";

export function buildPaymentRequired(tool: Tool): PaymentRequired {
  return {
    error: "payment_required",
    status: 402,
    message:
      "Payment required. Submit an on-chain OrbitPay pay_for_call, then retry with x-orbitpay-call-id and x-orbitpay-tx-hash headers.",
    contractId: ORBITPAY.contractId,
    toolId: tool.id,
    slug: tool.slug,
    priceStroops: String(tool.price_per_call),
    priceXlm: stroopsToXlm(tool.price_per_call),
    asset: ORBITPAY.asset,
    network: ORBITPAY.network,
    howToPay:
      "Invoke orbitpay_registry.pay_for_call(payer, tool_id, request_hash) on Stellar Testnet, then set headers x-orbitpay-call-id and x-orbitpay-tx-hash.",
  };
}

export function extractPaymentHeaders(headers: Headers): {
  callId: number | null;
  txHash: string | null;
} {
  const callRaw =
    headers.get("x-orbitpay-call-id") || headers.get("X-OrbitPay-Call-Id");
  const txHash =
    headers.get("x-orbitpay-tx-hash") || headers.get("X-OrbitPay-Tx-Hash");
  const callId = callRaw && /^\d+$/.test(callRaw) ? Number(callRaw) : null;
  return {
    callId,
    txHash: txHash && /^[a-fA-F0-9]{64}$/.test(txHash) ? txHash : null,
  };
}

export async function authorizeGatewayAccess(opts: {
  tool: Tool;
  callId: number | null;
  txHash: string | null;
}): Promise<
  | { authorized: true; receipt: Awaited<ReturnType<typeof verifyCallReceipt>> & { ok: true } }
  | {
      authorized: false;
      status: 402 | 403 | 409 | 503;
      body: PaymentRequired | { error: string; reason: string };
    }
> {
  if (opts.callId == null || !opts.txHash) {
    return {
      authorized: false,
      status: 402,
      body: buildPaymentRequired(opts.tool),
    };
  }

  const verified = await verifyCallReceipt({
    callId: opts.callId,
    toolId: opts.tool.id,
    minAmount: String(opts.tool.price_per_call),
  });

  if (!verified.ok) {
    return {
      authorized: false,
      status: 403,
      body: {
        error: "invalid_payment",
        reason: verified.reason,
      },
    };
  }

  // Single use: the first gateway call with this receipt claims it; any later
  // use of the same call id is rejected.
  const claim = await claimReceipt(opts.callId);
  if (claim === "already_used") {
    return {
      authorized: false,
      status: 409,
      body: {
        error: "receipt_already_used",
        reason: `receipt already used: call id ${opts.callId} has already unlocked a gateway call. Make a new pay_for_call payment for another call.`,
      },
    };
  }
  if (claim === "unavailable") {
    return {
      authorized: false,
      status: 503,
      body: {
        error: "receipt_store_unavailable",
        reason: "Could not confirm receipt usage. Please retry shortly; your receipt has not been consumed.",
      },
    };
  }

  return {
    authorized: true,
    receipt: verified as Extract<typeof verified, { ok: true }>,
  };
}
