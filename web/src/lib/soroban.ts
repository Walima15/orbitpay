import {
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { ORBITPAY } from "./config";
import type { AgentPolicy, CallReceipt, Stats, Tool } from "./types";

function server() {
  return new rpc.Server(ORBITPAY.rpcUrl, { allowHttp: false });
}

function contract() {
  return new Contract(ORBITPAY.contractId);
}

async function simulateCall(fnName: string, ...args: xdr.ScVal[]) {
  const s = server();
  // Use a throwaway account for simulation source
  const kp = Keypair.random();
  const account = await s
    .getAccount(ORBITPAY.agentAddress)
    .catch(async () => {
      // fallback: fabricate a sequence for read-only sim via getAccount of admin
      return s.getAccount(ORBITPAY.adminAddress);
    });

  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: ORBITPAY.networkPassphrase,
  })
    .addOperation(contract().call(fnName, ...args))
    .setTimeout(60)
    .build();

  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Soroban simulate error on ${fnName}: ${sim.error}`);
  }
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`Soroban simulate failed for ${fnName}`);
  }
  return scValToNative(sim.result.retval);
}

export async function listTools(): Promise<Tool[]> {
  const raw = await simulateCall("list_tools");
  return (raw as Tool[]).map(normalizeTool);
}

export async function getTool(toolId: number): Promise<Tool> {
  return normalizeTool(
    await simulateCall("get_tool", nativeToScVal(toolId, { type: "u64" })),
  );
}

export async function getToolBySlug(slug: string): Promise<Tool | null> {
  const tools = await listTools();
  return tools.find((t) => t.slug === slug) ?? null;
}

export async function getStats(): Promise<Stats> {
  const raw = await simulateCall("get_stats");
  return {
    total_tools: Number(raw.total_tools),
    total_calls: Number(raw.total_calls),
    total_volume: String(raw.total_volume),
  };
}

export async function getReceipt(callId: number): Promise<CallReceipt> {
  const raw = await simulateCall(
    "get_receipt",
    nativeToScVal(callId, { type: "u64" }),
  );
  return {
    call_id: Number(raw.call_id),
    tool_id: Number(raw.tool_id),
    payer: String(raw.payer),
    provider: String(raw.provider),
    amount: String(raw.amount),
    request_hash: bytesToHex(raw.request_hash),
    timestamp: Number(raw.timestamp),
  };
}

export async function getAgentPolicy(agent: string): Promise<AgentPolicy> {
  const raw = await simulateCall(
    "get_agent_policy",
    nativeToScVal(agent, { type: "address" }),
  );
  return {
    owner: String(raw.owner),
    agent: String(raw.agent),
    max_per_call: String(raw.max_per_call),
    daily_cap: String(raw.daily_cap),
    day_bucket: Number(raw.day_bucket),
    spent_today: String(raw.spent_today),
    revoked: Boolean(raw.revoked),
  };
}

function normalizeTool(raw: Record<string, unknown>): Tool {
  return {
    id: Number(raw.id),
    provider: String(raw.provider),
    slug: String(raw.slug),
    name: String(raw.name),
    description: String(raw.description),
    price_per_call: String(raw.price_per_call),
    endpoint_hint: String(raw.endpoint_hint),
    active: Boolean(raw.active),
    total_calls: Number(raw.total_calls),
    total_earned: String(raw.total_earned),
  };
}

function bytesToHex(v: unknown): string {
  if (typeof v === "string") return v.replace(/^0x/, "");
  if (v instanceof Uint8Array || Buffer.isBuffer(v)) {
    return Buffer.from(v).toString("hex");
  }
  if (Array.isArray(v)) {
    return Buffer.from(v as number[]).toString("hex");
  }
  return String(v);
}

/** Verify a call receipt exists on-chain for the given tool and (optionally) amount. */
export async function verifyCallReceipt(opts: {
  callId: number;
  toolId: number;
  minAmount?: string;
}): Promise<{ ok: true; receipt: CallReceipt } | { ok: false; reason: string }> {
  try {
    const receipt = await getReceipt(opts.callId);
    if (receipt.tool_id !== opts.toolId) {
      return {
        ok: false,
        reason: `Receipt tool_id ${receipt.tool_id} != expected ${opts.toolId}`,
      };
    }
    if (opts.minAmount && BigInt(receipt.amount) < BigInt(opts.minAmount)) {
      return {
        ok: false,
        reason: `Receipt amount ${receipt.amount} < expected ${opts.minAmount}`,
      };
    }
    return { ok: true, receipt };
  } catch (e) {
    return {
      ok: false,
      reason: e instanceof Error ? e.message : "Receipt not found",
    };
  }
}

/** Server-side demo: sign & submit pay_for_call with the funded testnet agent key. */
export async function payForCallWithSecret(opts: {
  secret: string;
  toolId: number;
  requestHashHex?: string;
}): Promise<{ callId: number; txHash: string }> {
  const s = server();
  const kp = Keypair.fromSecret(opts.secret);
  const account = await s.getAccount(kp.publicKey());
  const hashBytes = Buffer.from(
    (opts.requestHashHex ?? randomHex32()).padStart(64, "0").slice(0, 64),
    "hex",
  );

  let tx = new TransactionBuilder(account, {
    fee: "200000",
    networkPassphrase: ORBITPAY.networkPassphrase,
  })
    .addOperation(
      contract().call(
        "pay_for_call",
        nativeToScVal(kp.publicKey(), { type: "address" }),
        nativeToScVal(opts.toolId, { type: "u64" }),
        nativeToScVal(Buffer.from(hashBytes), { type: "bytes" }),
      ),
    )
    .setTimeout(180)
    .build();

  const sim = await s.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`pay_for_call simulate failed: ${sim.error}`);
  }
  tx = rpc.assembleTransaction(tx, sim).build();
  tx.sign(kp);

  const sent = await s.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error(`sendTransaction error: ${JSON.stringify(sent)}`);
  }

  // Poll until confirmed
  let hash = sent.hash;
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const res = await s.getTransaction(hash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      // Extract call_id from return value if present
      let callId = 0;
      try {
        if (res.returnValue) {
          callId = Number(scValToNative(res.returnValue));
        }
      } catch {
        // fallback: read next by polling get_stats
      }
      if (!callId) {
        const stats = await getStats();
        callId = stats.total_calls;
      }
      return { callId, txHash: hash };
    }
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed: ${hash}`);
    }
  }
  throw new Error(`Timed out waiting for tx ${hash}`);
}

function randomHex32(): string {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return Buffer.from(a).toString("hex");
}

export { Networks };
