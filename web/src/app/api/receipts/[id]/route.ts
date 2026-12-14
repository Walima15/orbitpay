import { NextResponse } from "next/server";
import { getReceipt } from "@/lib/soroban";
import { stroopsToXlm } from "@/lib/config";


export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  if (!/^\d+$/.test(id)) {
    return NextResponse.json({ error: "invalid id" }, { status: 400 });
  }
  try {
    const receipt = await getReceipt(Number(id));
    return NextResponse.json({
      receipt: { ...receipt, amountXlm: stroopsToXlm(receipt.amount) },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "not found" },
      { status: 404 },
    );
  }
}
