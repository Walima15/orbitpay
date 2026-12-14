export const ORBITPAY = {
  contractId:
    process.env.NEXT_PUBLIC_ORBITPAY_CONTRACT_ID ??
    "CCIMBYWJ3LXZBICYDWLMXF4SQAGDWMRAPU6FCFEEGP7FQTQKA7PSPT3M",
  network: process.env.NEXT_PUBLIC_ORBITPAY_NETWORK ?? "testnet",
  rpcUrl:
    process.env.NEXT_PUBLIC_ORBITPAY_RPC_URL ??
    "https://soroban-testnet.stellar.org",
  horizonUrl:
    process.env.NEXT_PUBLIC_ORBITPAY_HORIZON_URL ??
    "https://horizon-testnet.stellar.org",
  nativeSac:
    process.env.NEXT_PUBLIC_ORBITPAY_NATIVE_SAC ??
    "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  networkPassphrase:
    process.env.NEXT_PUBLIC_ORBITPAY_NETWORK_PASSPHRASE ??
    "Test SDF Network ; September 2015",
  agentAddress:
    process.env.NEXT_PUBLIC_ORBITPAY_AGENT_ADDRESS ??
    "GCIJ3VFB3ZHZ6GEQ22TWXRGXOPCIODWLNQG7PE454EUM24CRBR2HYQ2M",
  providerAddress:
    process.env.NEXT_PUBLIC_ORBITPAY_PROVIDER_ADDRESS ??
    "GDUI564KZH2RYUN7OAL3WUVNXHRDMXXMOKZXIKT4BFLYDMQ6KOGJRYD3",
  adminAddress:
    process.env.NEXT_PUBLIC_ORBITPAY_ADMIN_ADDRESS ??
    "GBIQU2FDEOKF6KAX3SYGF7XHKC567CNLTZX6GJ3WYAD2LPUBOLJZVELN",
  asset: "native",
} as const;

export function stroopsToXlm(stroops: number | string | bigint): string {
  const n = typeof stroops === "bigint" ? Number(stroops) : Number(stroops);
  if (!Number.isFinite(n)) return "0";
  return (n / 10_000_000).toFixed(7).replace(/0+$/, "").replace(/\.$/, "");
}

export function xlmToStroops(xlm: number): bigint {
  return BigInt(Math.round(xlm * 10_000_000));
}

export function stellarExpertTx(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function stellarExpertContract(id: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${id}`;
}
