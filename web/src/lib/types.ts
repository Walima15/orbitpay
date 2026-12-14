export type Tool = {
  id: number;
  provider: string;
  slug: string;
  name: string;
  description: string;
  price_per_call: string;
  endpoint_hint: string;
  active: boolean;
  total_calls: number;
  total_earned: string;
};

export type CallReceipt = {
  call_id: number;
  tool_id: number;
  payer: string;
  provider: string;
  amount: string;
  request_hash: string;
  timestamp: number;
};

export type AgentPolicy = {
  owner: string;
  agent: string;
  max_per_call: string;
  daily_cap: string;
  day_bucket: number;
  spent_today: string;
  revoked: boolean;
};

export type Stats = {
  total_tools: number;
  total_calls: number;
  total_volume: string;
};

export type PaymentRequired = {
  error: "payment_required";
  status: 402;
  message: string;
  contractId: string;
  toolId: number;
  slug: string;
  priceStroops: string;
  priceXlm: string;
  asset: string;
  network: string;
  howToPay: string;
};
