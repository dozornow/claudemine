use crate::model::{Account, StoredAccount, TokenBundle};
use crate::paths;
use crate::store::Store;
use md5::{Digest, Md5};
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

const CLIENT_ID: &str = "00000000402b5328";
const SCOPE: &str = "XboxLive.signin offline_access";
const MS_DEVICE: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode";
const MS_TOKEN: &str = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token";
const XBL_AUTH: &str = "https://user.auth.xboxlive.com/user/authenticate";
const XSTS_AUTH: &str = "https://xsts.auth.xboxlive.com/xsts/authorize";
const MC_LOGIN: &str = "https://api.minecraftservices.com/authentication/login_with_xbox";
const MC_PROFILE: &str = "https://api.minecraftservices.com/minecraft/profile";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeChallenge {
    pub flow_id: String,
    pub user_code: String,
    pub verification_uri: String,
    pub message: String,
    pub expires_in: u64,
    pub interval: u64,
}

struct PendingFlow {
    device_code: String,
    expires_at: i64,
    cancelled: bool,
}

static PENDING: LazyLock<Mutex<HashMap<String, PendingFlow>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn client() -> reqwest::Client {
    crate::versions::http()
}

pub fn offline_uuid(name: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(format!("OfflinePlayer:{name}").as_bytes());
    let mut digest = hasher.finalize();
    digest[6] = (digest[6] & 0x0f) | 0x30;
    digest[8] = (digest[8] & 0x3f) | 0x80;
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn public_account(a: &StoredAccount) -> Account {
    a.account.clone()
}

pub fn list(store: &Store) -> Vec<Account> {
    store.data.accounts.iter().map(public_account).collect()
}

pub fn get_default(store: &Store) -> Option<Account> {
    let id = store.data.default_account_id.clone();
    let acc = id
        .and_then(|i| store.data.accounts.iter().find(|a| a.account.id == i))
        .or_else(|| store.data.accounts.first());
    acc.map(public_account)
}

pub fn find(store: &Store, id: &str) -> Option<StoredAccount> {
    store.data.accounts.iter().find(|a| a.account.id == id).cloned()
}

pub fn add_offline(store: &mut Store, username: &str) -> Result<Account, String> {
    let name = username.trim();
    let valid = name.len() >= 3 && name.len() <= 16 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if !valid {
        return Err("Ник должен быть 3–16 символов: латиница, цифры и «_»".into());
    }
    let uuid = offline_uuid(name);
    let account = Account {
        id: format!("offline:{uuid}"),
        kind: "offline".into(),
        username: name.to_string(),
        uuid,
        display_name: None,
        skin_url: None,
        has_tokens: false,
        expires_at: None,
        added_at: paths::now_ms(),
        last_used: None,
    };
    store.data.accounts.retain(|a| a.account.id != account.id);
    store.data.accounts.insert(0, StoredAccount { account: account.clone(), tokens: None });
    store.data.default_account_id = Some(account.id.clone());
    store.save();
    Ok(account)
}

pub fn remove(store: &mut Store, id: &str) {
    store.data.accounts.retain(|a| a.account.id != id);
    if store.data.default_account_id.as_deref() == Some(id) {
        store.data.default_account_id = store.data.accounts.first().map(|a| a.account.id.clone());
    }
    store.save();
}

pub fn set_default(store: &mut Store, id: &str) {
    if store.data.accounts.iter().any(|a| a.account.id == id) {
        store.data.default_account_id = Some(id.to_string());
        store.save();
    }
}

pub async fn ms_start() -> Result<DeviceCodeChallenge, String> {
    let params = [("client_id", CLIENT_ID), ("scope", SCOPE)];
    let res = client()
        .post(MS_DEVICE)
        .form(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let data: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if data.get("error").is_some() {
        return Err(data
            .get("error_description")
            .and_then(|v| v.as_str())
            .unwrap_or("Не удалось начать вход Microsoft")
            .to_string());
    }
    let flow_id = uuid::Uuid::new_v4().to_string();
    let device_code = data.get("device_code").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let expires_in = data.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(900);
    let interval = data.get("interval").and_then(|v| v.as_u64()).unwrap_or(5);
    PENDING.lock().unwrap().insert(
        flow_id.clone(),
        PendingFlow { device_code, expires_at: paths::now_ms() + (expires_in as i64 * 1000), cancelled: false },
    );
    Ok(DeviceCodeChallenge {
        flow_id,
        user_code: data.get("user_code").and_then(|v| v.as_str()).unwrap_or("").into(),
        verification_uri: data.get("verification_uri").and_then(|v| v.as_str()).unwrap_or("").into(),
        message: data.get("message").and_then(|v| v.as_str()).unwrap_or("").into(),
        expires_in,
        interval,
    })
}

pub fn ms_cancel(flow_id: &str) {
    PENDING.lock().unwrap().remove(flow_id);
}

pub async fn ms_poll(flow_id: &str) -> Result<Option<(Account, TokenBundle)>, String> {
    let (device_code, expired) = {
        let guard = PENDING.lock().unwrap();
        let flow = guard.get(flow_id).ok_or("Сессия входа истекла")?;
        (flow.device_code.clone(), paths::now_ms() > flow.expires_at)
    };
    if expired {
        PENDING.lock().unwrap().remove(flow_id);
        return Err("Код входа истёк, начните заново".into());
    }
    let params = [
        ("client_id", CLIENT_ID),
        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ("device_code", device_code.as_str()),
    ];
    let res = client().post(MS_TOKEN).form(&params).send().await.map_err(|e| e.to_string())?;
    let data: serde_json::Value = res.json().await.map_err(|e| e.to_string())?;
    if let Some(err) = data.get("error").and_then(|v| v.as_str()) {
        if err == "authorization_pending" || err == "slow_down" {
            return Ok(None);
        }
        PENDING.lock().unwrap().remove(flow_id);
        return Err(data
            .get("error_description")
            .and_then(|v| v.as_str())
            .unwrap_or("Ошибка авторизации")
            .to_string());
    }
    let access = data.get("access_token").and_then(|v| v.as_str()).ok_or("Нет access_token")?.to_string();
    let refresh = data.get("refresh_token").and_then(|v| v.as_str()).map(|s| s.to_string());
    PENDING.lock().unwrap().remove(flow_id);
    let (account, tokens) = complete_login(&access, refresh).await?;
    Ok(Some((account, tokens)))
}

async fn xbox_chain(ms_access: &str) -> Result<(String, String), String> {
    // XBL
    let xbl: serde_json::Value = client()
        .post(XBL_AUTH)
        .json(&json!({
            "Properties": { "AuthMethod": "RPS", "SiteName": "user.auth.xboxlive.com", "RpsTicket": format!("d={ms_access}") },
            "RelyingParty": "http://auth.xboxlive.com",
            "TokenType": "JWT"
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let uhs = xbl
        .pointer("/DisplayClaims/xui/0/uhs")
        .and_then(|v| v.as_str())
        .ok_or("Xbox Live: не удалось получить UHS")?
        .to_string();
    let xbl_token = xbl.get("Token").and_then(|v| v.as_str()).ok_or("Xbox Live: нет токена")?.to_string();

    // XSTS
    let resp = client()
        .post(XSTS_AUTH)
        .json(&json!({
            "Properties": { "SandboxId": "RETAIL", "UserTokens": [xbl_token] },
            "RelyingParty": "rp://api.minecraftservices.com/",
            "TokenType": "JWT"
        }))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = resp.status();
    let xsts: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        let xerr = xsts.get("XErr").and_then(|v| v.as_u64()).unwrap_or(0);
        let msg = match xerr {
            2148916233 => "У этой учётной записи Microsoft нет профиля Xbox. Создайте его на xbox.com.",
            2148916235 => "Xbox Live недоступен в вашем регионе.",
            2148916238 => "Учётная запись ребёнка должна быть добавлена в семейную группу.",
            _ => "Ошибка входа Xbox Live (XSTS)",
        };
        return Err(msg.into());
    }
    let xsts_token = xsts.get("Token").and_then(|v| v.as_str()).ok_or("XSTS: нет токена")?.to_string();
    let uhs_final = xsts
        .pointer("/DisplayClaims/xui/0/uhs")
        .and_then(|v| v.as_str())
        .unwrap_or(&uhs)
        .to_string();
    Ok((xsts_token, uhs_final))
}

pub async fn complete_login(ms_access: &str, ms_refresh: Option<String>) -> Result<(Account, TokenBundle), String> {
    let (xsts_token, uhs) = xbox_chain(ms_access).await?;

    let mc: serde_json::Value = client()
        .post(MC_LOGIN)
        .json(&json!({ "identityToken": format!("XBL3.0 x={uhs};{xsts_token}") }))
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let mc_token = mc.get("access_token").and_then(|v| v.as_str()).ok_or("Minecraft: нет токена")?.to_string();
    let expires_in = mc.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(86400);

    let prof_resp = client()
        .get(MC_PROFILE)
        .bearer_auth(&mc_token)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if prof_resp.status().as_u16() == 404 {
        return Err("Этот аккаунт Microsoft не владеет Minecraft (нет профиля игры).".into());
    }
    if !prof_resp.status().is_success() {
        return Err(format!("Не удалось получить профиль Minecraft (HTTP {})", prof_resp.status()));
    }
    let profile: serde_json::Value = prof_resp.json().await.map_err(|e| e.to_string())?;
    let name = profile.get("name").and_then(|v| v.as_str()).unwrap_or("Player").to_string();
    let uuid_val = profile.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let skin = profile
        .pointer("/skins/0/url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let tokens = TokenBundle {
        ms_refresh_token: ms_refresh,
        mc_access_token: mc_token,
        mc_expires_at: paths::now_ms() + (expires_in as i64 * 1000),
    };
    let account = Account {
        id: format!("ms:{uuid_val}"),
        kind: "microsoft".into(),
        username: name,
        uuid: uuid_val,
        display_name: None,
        skin_url: skin,
        has_tokens: true,
        expires_at: Some(tokens.mc_expires_at),
        added_at: paths::now_ms(),
        last_used: Some(paths::now_ms()),
    };
    Ok((account, tokens))
}

/// Refresh Microsoft tokens and rebuild the Minecraft session (store-free).
pub async fn refresh_tokens(refresh_token: &str) -> Result<(Account, TokenBundle), String> {
    let params = [
        ("client_id", CLIENT_ID),
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh_token),
        ("scope", SCOPE),
    ];
    let data: serde_json::Value = client()
        .post(MS_TOKEN)
        .form(&params)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;
    let ms_access = data.get("access_token").and_then(|v| v.as_str()).ok_or("Не удалось обновить сессию Microsoft")?.to_string();
    let new_refresh = data
        .get("refresh_token")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .or_else(|| Some(refresh_token.to_string()));
    complete_login(&ms_access, new_refresh).await
}
