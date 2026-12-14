import { NextRequest, NextResponse } from "next/server";
import { existsSync, readFileSync } from "fs";
import {
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { ORBITPAY, stroopsToXlm } from "@/lib/config";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const slug = String(body.slug || "").trim();
    const name = String(body.name || "").trim();
    const description = String(body.description || "").trim();
    const priceXlm = Number(body.priceXlm);
    const endpoint_hint = String(body.endpoint_hint || `https://orbitpay.local/api/gateway/${slug}`);

    if (!slug || !name || !description || !(priceXlm > 0)) {
      return NextResponse.json({ error: "invalid_input" }, { status: 400 });
    }

    const secret =
      process.env.ORBITPAY_PROVIDER_SECRET ||
      (() => {
        const p = "/home/box/.secrets/orbitpay-testnet.env";
        if (!existsSync(p)) return null;
        const line = readFileSync(p, "utf8")
          .split("\n")
          .find((l) => l.startsWith("ORBITPAY_PROVIDER_SECRET="));
        return line ? line.slice("ORBITPAY_PROVIDER_SECRET=".length).trim() : null;
      })();

    if (!secret) {
      return NextResponse.json(
        {
          error: "provider_secret_missing",
          message:
            "Set ORBITPAY_PROVIDER_SECRET for demo registration (Freighter wallet signing can replace this).",
        },
        { status: 503 },
      );
    }

    const price = BigInt(Math.round(priceXlm * 10_000_000));
    const s = new rpc.Server(ORBITPAY.rpcUrl);
    const kp = Keypair.fromSecret(secret);
    const account = await s.getAccount(kp.publicKey());
    const contract = new Contract(ORBITPAY.contractId);

    let tx = new TransactionBuilder(account, {
      fee: "200000",
      networkPassphrase: ORBITPAY.networkPassphrase,
    })
      .addOperation(
        contract.call(
          "register_tool",
          nativeToScVal(kp.publicKey(), { type: "address" }),
          nativeToScVal(slug),
          nativeToScVal(name),
          nativeToScVal(description),
          nativeToScVal(price, { type: "i128" }),
          nativeToScVal(endpoint_hint),
        ),
      )
      .setTimeout(180)
      .build();

    const sim = await s.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new Error(sim.error);
    }
    tx = rpc.assembleTransaction(tx, sim).build();
    tx.sign(kp);
    const sent = await s.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error(JSON.stringify(sent));

    let toolId = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const res = await s.getTransaction(sent.hash);
      if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        if (res.returnValue) toolId = Number(scValToNative(res.returnValue));
        break;
      }
      if (res.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`tx failed ${sent.hash}`);
      }
    }

    return NextResponse.json({
      ok: true,
      toolId,
      txHash: sent.hash,
      explorer: `https://stellar.expert/explorer/testnet/tx/${sent.hash}`,
      priceXlm: stroopsToXlm(price),
      note: "Demo uses server-side provider key. Production: sign register_tool with Freighter/Varial.",
    });
  } catch (e) {
    return NextResponse.json(
      { error: "register_failed", message: e instanceof Error ? e.message : String(e) },
      { status: 500 },
    );
  }
}
