import { NextRequest, NextResponse } from "next/server";
import { getToolBySlug } from "@/lib/soroban";
import {
  authorizeGatewayAccess,
  extractPaymentHeaders,
} from "@/lib/gateway";
import { executeTool } from "@/lib/tools/executors";
import { stellarExpertTx } from "@/lib/config";


export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) {
  return handle(req, ctx);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) {
  return handle(req, ctx);
}

async function handle(
  req: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) {
  const { slug } = await ctx.params;
  const tool = await getToolBySlug(slug);
  if (!tool || !tool.active) {
    return NextResponse.json({ error: "tool_not_found", slug }, { status: 404 });
  }

  const { callId, txHash } = extractPaymentHeaders(req.headers);
  const auth = await authorizeGatewayAccess({ tool, callId, txHash });
  if (!auth.authorized) {
    return NextResponse.json(auth.body, { status: auth.status });
  }

  const params: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((v, k) => {
    params[k] = v;
  });
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (body && typeof body === "object") {
        for (const [k, v] of Object.entries(body)) {
          if (typeof v === "string") params[k] = v;
        }
      }
    } catch {
      // ignore empty body
    }
  }

  try {
    const result = await executeTool(slug, params);
    return NextResponse.json({
      paid: true,
      callId: auth.receipt.receipt.call_id,
      txHash,
      explorer: txHash ? stellarExpertTx(txHash) : null,
      receipt: auth.receipt.receipt,
      result,
    });
  } catch (e) {
    return NextResponse.json(
      {
        error: "tool_execution_failed",
        message: e instanceof Error ? e.message : "Unknown error",
      },
      { status: 502 },
    );
  }
}
