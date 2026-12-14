import { NextResponse } from "next/server";
import { getAgentPolicy, getStats } from "@/lib/soroban";
import { ORBITPAY, stroopsToXlm } from "@/lib/config";


export async function GET() {
  try {
    const [stats, policy] = await Promise.all([
      getStats(),
      getAgentPolicy(ORBITPAY.agentAddress).catch(() => null),
    ]);
    return NextResponse.json({
      network: ORBITPAY.network,
      contractId: ORBITPAY.contractId,
      stats: {
        ...stats,
        totalVolumeXlm: stroopsToXlm(stats.total_volume),
      },
      agentPolicy: policy
        ? {
            ...policy,
            maxPerCallXlm: stroopsToXlm(policy.max_per_call),
            dailyCapXlm: stroopsToXlm(policy.daily_cap),
            spentTodayXlm: stroopsToXlm(policy.spent_today),
          }
        : null,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to load stats" },
      { status: 500 },
    );
  }
}
