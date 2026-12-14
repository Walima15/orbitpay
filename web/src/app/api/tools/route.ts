import { NextResponse } from "next/server";
import { listTools } from "@/lib/soroban";
import { ORBITPAY, stellarExpertContract, stroopsToXlm } from "@/lib/config";


export async function GET() {
  try {
    const tools = await listTools();
    return NextResponse.json({
      network: ORBITPAY.network,
      contractId: ORBITPAY.contractId,
      explorer: stellarExpertContract(ORBITPAY.contractId),
      tools: tools.map((t) => ({
        ...t,
        priceXlm: stroopsToXlm(t.price_per_call),
      })),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to load tools" },
      { status: 500 },
    );
  }
}
