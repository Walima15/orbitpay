import { ORBITPAY, stroopsToXlm } from "./config";
import type { PaymentRequired, Tool } from "./types";
import { verifyCallReceipt } from "./soroban";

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
  | { authorized: false; status: 402 | 403; body: PaymentRequired | { error: string; reason: string } }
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

  return {
    authorized: true,
    receipt: verified as Extract<typeof verified, { ok: true }>,
  };
}
