import OrbitPayApp from "@/components/OrbitPayApp";
import { listTools, getStats, getAgentPolicy } from "@/lib/soroban";
import { ORBITPAY, stroopsToXlm } from "@/lib/config";

export const dynamic = "force-dynamic";

export default async function Home() {
  let initialTools: Awaited<ReturnType<typeof listTools>> = [];
  let initialStats = null as null | {
    stats: {
      total_tools: number;
      total_calls: number;
      total_volume: string;
      totalVolumeXlm: string;
    };
    agentPolicy: null | Record<string, unknown>;
    contractId: string;
  };

  try {
    const [tools, stats, policy] = await Promise.all([
      listTools(),
      getStats(),
      getAgentPolicy(ORBITPAY.agentAddress).catch(() => null),
    ]);
    initialTools = tools.map((t) => ({
      ...t,
      priceXlm: stroopsToXlm(t.price_per_call),
    })) as typeof initialTools & { priceXlm: string }[];
    initialStats = {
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
    };
  } catch (e) {
    console.error("SSR load failed", e);
  }

  return (
    <OrbitPayApp
      initialTools={initialTools as never}
      initialStats={initialStats as never}
    />
  );
}
