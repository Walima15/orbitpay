#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, Env,
    String, Vec,
};

#[contract]
pub struct OrbitPayRegistry;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tool {
    pub id: u64,
    pub provider: Address,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub price_per_call: i128,
    pub endpoint_hint: String,
    pub active: bool,
    pub total_calls: u64,
    pub total_earned: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CallReceipt {
    pub call_id: u64,
    pub tool_id: u64,
    pub payer: Address,
    pub provider: Address,
    pub amount: i128,
    pub request_hash: BytesN<32>,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPolicy {
    pub owner: Address,
    pub agent: Address,
    pub max_per_call: i128,
    pub daily_cap: i128,
    pub day_bucket: u64,
    pub spent_today: i128,
    pub revoked: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stats {
    pub total_tools: u64,
    pub total_calls: u64,
    pub total_volume: i128,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    PaymentToken,
    NextToolId,
    NextCallId,
    Tool(u64),
    ToolIds,
    Receipt(u64),
    AgentPolicy(Address),
    Stats,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    Unauthorized = 3,
    InvalidPrice = 4,
    ToolNotFound = 5,
    ToolInactive = 6,
    PolicyNotFound = 7,
    OverMaxPerCall = 8,
    OverDailyCap = 9,
    AgentRevoked = 10,
    InvalidAmount = 11,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CallPaid {
    #[topic]
    pub call_id: u64,
    #[topic]
    pub tool_id: u64,
    pub payer: Address,
    pub provider: Address,
    pub amount: i128,
    pub request_hash: BytesN<32>,
}

const SECONDS_PER_DAY: u64 = 86_400;

fn require_init(env: &Env) -> Result<(), Error> {
    if !env.storage().instance().has(&DataKey::Admin) {
        return Err(Error::NotInitialized);
    }
    Ok(())
}

fn day_bucket(env: &Env) -> u64 {
    env.ledger().timestamp() / SECONDS_PER_DAY
}

fn get_stats(env: &Env) -> Stats {
    env.storage()
        .instance()
        .get(&DataKey::Stats)
        .unwrap_or(Stats {
            total_tools: 0,
            total_calls: 0,
            total_volume: 0,
        })
}

fn set_stats(env: &Env, stats: &Stats) {
    env.storage().instance().set(&DataKey::Stats, stats);
}

fn tool_ids(env: &Env) -> Vec<u64> {
    env.storage()
        .instance()
        .get(&DataKey::ToolIds)
        .unwrap_or(Vec::new(env))
}

fn set_tool_ids(env: &Env, ids: &Vec<u64>) {
    env.storage().instance().set(&DataKey::ToolIds, ids);
}

#[contractimpl]
impl OrbitPayRegistry {
    /// Initialize the registry with an admin and payment token (e.g. native XLM SAC or Testnet USDC).
    pub fn init(env: Env, admin: Address, payment_token: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::PaymentToken, &payment_token);
        env.storage().instance().set(&DataKey::NextToolId, &1u64);
        env.storage().instance().set(&DataKey::NextCallId, &1u64);
        set_stats(
            &env,
            &Stats {
                total_tools: 0,
                total_calls: 0,
                total_volume: 0,
            },
        );
        set_tool_ids(&env, &Vec::new(&env));
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    /// Provider registers a paid API/tool. Returns tool_id.
    pub fn register_tool(
        env: Env,
        provider: Address,
        slug: String,
        name: String,
        description: String,
        price_per_call: i128,
        endpoint_hint: String,
    ) -> Result<u64, Error> {
        require_init(&env)?;
        provider.require_auth();
        if price_per_call <= 0 {
            return Err(Error::InvalidPrice);
        }

        let tool_id: u64 = env.storage().instance().get(&DataKey::NextToolId).unwrap();
        let tool = Tool {
            id: tool_id,
            provider: provider.clone(),
            slug,
            name,
            description,
            price_per_call,
            endpoint_hint,
            active: true,
            total_calls: 0,
            total_earned: 0,
        };
        env.storage().persistent().set(&DataKey::Tool(tool_id), &tool);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Tool(tool_id), 100_000, 100_000);

        let mut ids = tool_ids(&env);
        ids.push_back(tool_id);
        set_tool_ids(&env, &ids);

        env.storage()
            .instance()
            .set(&DataKey::NextToolId, &(tool_id + 1));

        let mut stats = get_stats(&env);
        stats.total_tools += 1;
        set_stats(&env, &stats);

        Ok(tool_id)
    }

    /// Provider updates price or active flag.
    pub fn update_tool(
        env: Env,
        provider: Address,
        tool_id: u64,
        price_per_call: i128,
        active: bool,
    ) -> Result<(), Error> {
        require_init(&env)?;
        provider.require_auth();
        if price_per_call <= 0 {
            return Err(Error::InvalidPrice);
        }

        let mut tool: Tool = env
            .storage()
            .persistent()
            .get(&DataKey::Tool(tool_id))
            .ok_or(Error::ToolNotFound)?;
        if tool.provider != provider {
            return Err(Error::Unauthorized);
        }
        tool.price_per_call = price_per_call;
        tool.active = active;
        env.storage().persistent().set(&DataKey::Tool(tool_id), &tool);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Tool(tool_id), 100_000, 100_000);
        Ok(())
    }

    /// Owner sets spending guardrails for an AI agent address.
    pub fn set_agent_policy(
        env: Env,
        owner: Address,
        agent: Address,
        max_per_call: i128,
        daily_cap: i128,
    ) -> Result<(), Error> {
        require_init(&env)?;
        owner.require_auth();
        if max_per_call <= 0 || daily_cap <= 0 {
            return Err(Error::InvalidAmount);
        }
        let policy = AgentPolicy {
            owner,
            agent: agent.clone(),
            max_per_call,
            daily_cap,
            day_bucket: day_bucket(&env),
            spent_today: 0,
            revoked: false,
        };
        env.storage()
            .persistent()
            .set(&DataKey::AgentPolicy(agent.clone()), &policy);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::AgentPolicy(agent), 100_000, 100_000);
        Ok(())
    }

    /// Freeze an agent so it can no longer pay for calls under this policy.
    pub fn revoke_agent(env: Env, owner: Address, agent: Address) -> Result<(), Error> {
        require_init(&env)?;
        owner.require_auth();
        let mut policy: AgentPolicy = env
            .storage()
            .persistent()
            .get(&DataKey::AgentPolicy(agent.clone()))
            .ok_or(Error::PolicyNotFound)?;
        if policy.owner != owner {
            return Err(Error::Unauthorized);
        }
        policy.revoked = true;
        env.storage()
            .persistent()
            .set(&DataKey::AgentPolicy(agent.clone()), &policy);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::AgentPolicy(agent), 100_000, 100_000);
        Ok(())
    }

    /// Atomically pay for one tool call, enforce agent policy if present, record receipt.
    pub fn pay_for_call(
        env: Env,
        payer: Address,
        tool_id: u64,
        request_hash: BytesN<32>,
    ) -> Result<u64, Error> {
        require_init(&env)?;
        payer.require_auth();

        let mut tool: Tool = env
            .storage()
            .persistent()
            .get(&DataKey::Tool(tool_id))
            .ok_or(Error::ToolNotFound)?;
        if !tool.active {
            return Err(Error::ToolInactive);
        }
        let amount = tool.price_per_call;

        // Enforce optional agent policy keyed by payer address.
        if env
            .storage()
            .persistent()
            .has(&DataKey::AgentPolicy(payer.clone()))
        {
            let mut policy: AgentPolicy = env
                .storage()
                .persistent()
                .get(&DataKey::AgentPolicy(payer.clone()))
                .unwrap();
            if policy.revoked {
                return Err(Error::AgentRevoked);
            }
            if amount > policy.max_per_call {
                return Err(Error::OverMaxPerCall);
            }
            let today = day_bucket(&env);
            if policy.day_bucket != today {
                policy.day_bucket = today;
                policy.spent_today = 0;
            }
            if policy.spent_today + amount > policy.daily_cap {
                return Err(Error::OverDailyCap);
            }
            policy.spent_today += amount;
            env.storage()
                .persistent()
                .set(&DataKey::AgentPolicy(payer.clone()), &policy);
            env.storage()
                .persistent()
                .extend_ttl(&DataKey::AgentPolicy(payer.clone()), 100_000, 100_000);
        }

        let payment_token: Address = env.storage().instance().get(&DataKey::PaymentToken).unwrap();
        let token_client = token::Client::new(&env, &payment_token);
        token_client.transfer(&payer, &tool.provider, &amount);

        let call_id: u64 = env.storage().instance().get(&DataKey::NextCallId).unwrap();
        let receipt = CallReceipt {
            call_id,
            tool_id,
            payer: payer.clone(),
            provider: tool.provider.clone(),
            amount,
            request_hash: request_hash.clone(),
            timestamp: env.ledger().timestamp(),
        };
        env.storage()
            .persistent()
            .set(&DataKey::Receipt(call_id), &receipt);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Receipt(call_id), 100_000, 100_000);
        env.storage()
            .instance()
            .set(&DataKey::NextCallId, &(call_id + 1));

        tool.total_calls += 1;
        tool.total_earned += amount;
        env.storage().persistent().set(&DataKey::Tool(tool_id), &tool);
        env.storage()
            .persistent()
            .extend_ttl(&DataKey::Tool(tool_id), 100_000, 100_000);

        let mut stats = get_stats(&env);
        stats.total_calls += 1;
        stats.total_volume += amount;
        set_stats(&env, &stats);

        CallPaid {
            call_id,
            tool_id,
            payer,
            provider: receipt.provider,
            amount,
            request_hash,
        }
        .publish(&env);

        Ok(call_id)
    }

    pub fn get_tool(env: Env, tool_id: u64) -> Result<Tool, Error> {
        require_init(&env)?;
        env.storage()
            .persistent()
            .get(&DataKey::Tool(tool_id))
            .ok_or(Error::ToolNotFound)
    }

    pub fn list_tools(env: Env) -> Result<Vec<Tool>, Error> {
        require_init(&env)?;
        let ids = tool_ids(&env);
        let mut out: Vec<Tool> = Vec::new(&env);
        for id in ids.iter() {
            if let Some(tool) = env.storage().persistent().get::<_, Tool>(&DataKey::Tool(id)) {
                out.push_back(tool);
            }
        }
        Ok(out)
    }

    pub fn get_receipt(env: Env, call_id: u64) -> Result<CallReceipt, Error> {
        require_init(&env)?;
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(call_id))
            .ok_or(Error::ToolNotFound)
    }

    pub fn get_agent_policy(env: Env, agent: Address) -> Result<AgentPolicy, Error> {
        require_init(&env)?;
        env.storage()
            .persistent()
            .get(&DataKey::AgentPolicy(agent))
            .ok_or(Error::PolicyNotFound)
    }

    pub fn get_stats(env: Env) -> Result<Stats, Error> {
        require_init(&env)?;
        Ok(get_stats(&env))
    }

    pub fn get_payment_token(env: Env) -> Result<Address, Error> {
        require_init(&env)?;
        Ok(env.storage().instance().get(&DataKey::PaymentToken).unwrap())
    }
}

mod test;
