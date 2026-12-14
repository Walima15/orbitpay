#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, String,
};

fn create_token_contract<'a>(
    env: &Env,
    admin: &Address,
) -> (Address, TokenClient<'a>, StellarAssetClient<'a>) {
    let stellar_asset = env.register_stellar_asset_contract_v2(admin.clone());
    let contract_id = stellar_asset.address();
    let token = TokenClient::new(env, &contract_id);
    let stellar_asset_client = StellarAssetClient::new(env, &contract_id);
    (contract_id, token, stellar_asset_client)
}

fn setup() -> (
    Env,
    Address,
    Address,
    Address,
    Address,
    Address,
    OrbitPayRegistryClient<'static>,
    TokenClient<'static>,
) {
    let env = Env::default();
    env.mock_all_auths();

    let admin = Address::generate(&env);
    let provider = Address::generate(&env);
    let payer = Address::generate(&env);
    let agent = Address::generate(&env);

    let (token_id, token, asset) = create_token_contract(&env, &admin);
    asset.mint(&payer, &1_000_000_000);
    asset.mint(&agent, &1_000_000_000);

    let contract_id = env.register(OrbitPayRegistry, ());
    let client = OrbitPayRegistryClient::new(&env, &contract_id);
    client.init(&admin, &token_id);

    (env, admin, provider, payer, agent, token_id, client, token)
}

#[test]
fn test_full_lifecycle_pay_for_call() {
    let (env, _admin, provider, payer, _agent, _token_id, client, token) = setup();

    let tool_id = client.register_tool(
        &provider,
        &String::from_str(&env, "weather-api"),
        &String::from_str(&env, "Weather API"),
        &String::from_str(&env, "Live weather for any city"),
        &5_000_000, // 0.5 units (7 decimals typical) — keep simple: 5_000_000 stroops-like
        &String::from_str(&env, "https://api.example.com/weather"),
    );
    assert_eq!(tool_id, 1);

    let tool = client.get_tool(&tool_id);
    assert_eq!(tool.provider, provider);
    assert_eq!(tool.price_per_call, 5_000_000);
    assert!(tool.active);
    assert_eq!(tool.total_calls, 0);

    let payer_before = token.balance(&payer);
    let provider_before = token.balance(&provider);

    let request_hash = BytesN::from_array(&env, &[7u8; 32]);
    let call_id = client.pay_for_call(&payer, &tool_id, &request_hash);
    assert_eq!(call_id, 1);

    assert_eq!(token.balance(&payer), payer_before - 5_000_000);
    assert_eq!(token.balance(&provider), provider_before + 5_000_000);

    let receipt = client.get_receipt(&call_id);
    assert_eq!(receipt.tool_id, tool_id);
    assert_eq!(receipt.payer, payer);
    assert_eq!(receipt.provider, provider);
    assert_eq!(receipt.amount, 5_000_000);
    assert_eq!(receipt.request_hash, request_hash);

    let tool_after = client.get_tool(&tool_id);
    assert_eq!(tool_after.total_calls, 1);
    assert_eq!(tool_after.total_earned, 5_000_000);

    let stats = client.get_stats();
    assert_eq!(stats.total_tools, 1);
    assert_eq!(stats.total_calls, 1);
    assert_eq!(stats.total_volume, 5_000_000);

    let tools = client.list_tools();
    assert_eq!(tools.len(), 1);
}

#[test]
fn test_agent_policy_within_limit_succeeds() {
    let (env, _admin, provider, _payer, agent, _token_id, client, token) = setup();

    client.register_tool(
        &provider,
        &String::from_str(&env, "search"),
        &String::from_str(&env, "Search"),
        &String::from_str(&env, "Web search"),
        &1_000_000,
        &String::from_str(&env, "https://api.example.com/search"),
    );

    // Owner of agent is agent itself for test simplicity (payer = agent with policy)
    let owner = agent.clone();
    client.set_agent_policy(&owner, &agent, &2_000_000, &10_000_000);

    let before = token.balance(&agent);
    let call_id = client.pay_for_call(&agent, &1, &BytesN::from_array(&env, &[1u8; 32]));
    assert_eq!(call_id, 1);
    assert_eq!(token.balance(&agent), before - 1_000_000);

    let policy = client.get_agent_policy(&agent);
    assert_eq!(policy.spent_today, 1_000_000);
    assert!(!policy.revoked);
}

#[test]
fn test_agent_policy_over_max_per_call_fails() {
    let (env, _admin, provider, _payer, agent, _token_id, client, _token) = setup();

    client.register_tool(
        &provider,
        &String::from_str(&env, "expensive"),
        &String::from_str(&env, "Expensive"),
        &String::from_str(&env, "Costly tool"),
        &5_000_000,
        &String::from_str(&env, "https://api.example.com/x"),
    );
    client.set_agent_policy(&agent, &agent, &2_000_000, &100_000_000);

    let result = client.try_pay_for_call(&agent, &1, &BytesN::from_array(&env, &[2u8; 32]));
    assert_eq!(result, Err(Ok(Error::OverMaxPerCall)));
}

#[test]
fn test_agent_policy_over_daily_cap_fails() {
    let (env, _admin, provider, _payer, agent, _token_id, client, _token) = setup();

    client.register_tool(
        &provider,
        &String::from_str(&env, "cheap"),
        &String::from_str(&env, "Cheap"),
        &String::from_str(&env, "Cheap tool"),
        &3_000_000,
        &String::from_str(&env, "https://api.example.com/y"),
    );
    client.set_agent_policy(&agent, &agent, &5_000_000, &5_000_000);

    // First call ok (3M of 5M daily)
    client.pay_for_call(&agent, &1, &BytesN::from_array(&env, &[3u8; 32]));
    // Second call would be 6M > 5M daily
    let result = client.try_pay_for_call(&agent, &1, &BytesN::from_array(&env, &[4u8; 32]));
    assert_eq!(result, Err(Ok(Error::OverDailyCap)));
}

#[test]
fn test_agent_revoked_fails() {
    let (env, _admin, provider, _payer, agent, _token_id, client, _token) = setup();

    client.register_tool(
        &provider,
        &String::from_str(&env, "tool"),
        &String::from_str(&env, "Tool"),
        &String::from_str(&env, "A tool"),
        &1_000_000,
        &String::from_str(&env, "https://api.example.com/z"),
    );
    client.set_agent_policy(&agent, &agent, &10_000_000, &100_000_000);
    client.revoke_agent(&agent, &agent);

    let result = client.try_pay_for_call(&agent, &1, &BytesN::from_array(&env, &[5u8; 32]));
    assert_eq!(result, Err(Ok(Error::AgentRevoked)));
}

#[test]
fn test_daily_cap_resets_next_day() {
    let (env, _admin, provider, _payer, agent, _token_id, client, token) = setup();

    client.register_tool(
        &provider,
        &String::from_str(&env, "daily"),
        &String::from_str(&env, "Daily"),
        &String::from_str(&env, "Daily tool"),
        &4_000_000,
        &String::from_str(&env, "https://api.example.com/d"),
    );
    client.set_agent_policy(&agent, &agent, &10_000_000, &5_000_000);

    client.pay_for_call(&agent, &1, &BytesN::from_array(&env, &[6u8; 32]));
    let blocked = client.try_pay_for_call(&agent, &1, &BytesN::from_array(&env, &[7u8; 32]));
    assert_eq!(blocked, Err(Ok(Error::OverDailyCap)));

    // Advance ledger by > 24h
    let mut info = env.ledger().get();
    info.timestamp += 86_400 + 1;
    env.ledger().set(info);

    let before = token.balance(&agent);
    let call_id = client.pay_for_call(&agent, &1, &BytesN::from_array(&env, &[8u8; 32]));
    assert_eq!(call_id, 2);
    assert_eq!(token.balance(&agent), before - 4_000_000);

    let policy = client.get_agent_policy(&agent);
    assert_eq!(policy.spent_today, 4_000_000);
}

#[test]
fn test_inactive_tool_rejected() {
    let (env, _admin, provider, payer, _agent, _token_id, client, _token) = setup();

    let tool_id = client.register_tool(
        &provider,
        &String::from_str(&env, "off"),
        &String::from_str(&env, "Off"),
        &String::from_str(&env, "Inactive soon"),
        &1_000_000,
        &String::from_str(&env, "https://api.example.com/off"),
    );
    client.update_tool(&provider, &tool_id, &1_000_000, &false);

    let result = client.try_pay_for_call(&payer, &tool_id, &BytesN::from_array(&env, &[9u8; 32]));
    assert_eq!(result, Err(Ok(Error::ToolInactive)));
}

#[test]
fn test_unauthorized_update_tool_rejected() {
    let (env, _admin, provider, payer, _agent, _token_id, client, _token) = setup();

    let tool_id = client.register_tool(
        &provider,
        &String::from_str(&env, "mine"),
        &String::from_str(&env, "Mine"),
        &String::from_str(&env, "Provider owned"),
        &1_000_000,
        &String::from_str(&env, "https://api.example.com/mine"),
    );

    // Payer is not the provider
    let result = client.try_update_tool(&payer, &tool_id, &2_000_000, &true);
    assert_eq!(result, Err(Ok(Error::Unauthorized)));
}

#[test]
fn test_invalid_price_rejected() {
    let (env, _admin, provider, _payer, _agent, _token_id, client, _token) = setup();
    let result = client.try_register_tool(
        &provider,
        &String::from_str(&env, "free"),
        &String::from_str(&env, "Free"),
        &String::from_str(&env, "Zero price"),
        &0,
        &String::from_str(&env, "https://api.example.com/free"),
    );
    assert_eq!(result, Err(Ok(Error::InvalidPrice)));
}
