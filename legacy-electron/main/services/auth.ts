import { safeStorage } from 'electron'
import crypto from 'node:crypto'
import { store } from '../core/store'
import type { Account } from '../../shared/types'
import type { DeviceCodeChallenge } from '../../shared/ipc'

/**
 * Microsoft / Xbox Live / Minecraft authentication.
 *
 * This performs the *official* Microsoft OAuth device-code flow and the
 * standard Xbox Live -> XSTS -> Minecraft chain. It never fabricates
 * accounts or bypasses Mojang's authentication. Offline profiles are
 * clearly separated and only usable where a server allows them.
 */

// Public client id (no secret). Users may override it in settings if desired.
const DEFAULT_CLIENT_ID = '00000000402b5328'
const SCOPE = 'XboxLive.signin offline_access'

const MS_DEVICE = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode'
const MS_TOKEN = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token'
const XBL_AUTH = 'https://user.auth.xboxlive.com/user/authenticate'
const XSTS_AUTH = 'https://xsts.auth.xboxlive.com/xsts/authorize'
const MC_LOGIN = 'https://api.minecraftservices.com/authentication/login_with_xbox'
const MC_PROFILE = 'https://api.minecraftservices.com/minecraft/profile'

interface PendingFlow {
  flowId: string
  deviceCode: string
  interval: number
  expiresAt: number
  cancelled: boolean
  clientId: string
}

const pendingFlows = new Map<string, PendingFlow>()

interface TokenBundle {
  msRefreshToken?: string
  mcAccessToken: string
  mcExpiresAt: number
}

interface StoredAccount extends Account {
  tokensEncrypted?: string
}

function encrypt(plain: string): string | undefined {
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.encryptString(plain).toString('base64')
    }
  } catch {
    /* fall through */
  }
  return undefined
}

function decrypt(payload?: string): string | undefined {
  if (!payload) return undefined
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(payload, 'base64'))
    }
  } catch {
    /* ignore */
  }
  return undefined
}

async function postJson<T>(url: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify(body)
  })
  const text = await res.text()
  let json: any = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {
    json = { raw: text }
  }
  if (!res.ok) {
    const err: any = new Error(json?.error_description || json?.error || json?.Message || `HTTP ${res.status}`)
    err.status = res.status
    err.body = json
    err.xerr = json?.XErr
    throw err
  }
  return json as T
}

/** Deterministic offline UUID matching vanilla offline-mode servers. */
export function offlineUuid(name: string): string {
  const md5 = crypto.createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest()
  md5[6] = (md5[6] & 0x0f) | 0x30 // version 3
  md5[8] = (md5[8] & 0x3f) | 0x80 // variant
  return md5.toString('hex')
}

function stripTokens(a: Account): Account {
  return { ...a }
}

export const authService = {
  list(): Account[] {
    return store.data.accounts.map(stripTokens)
  },

  getDefault(): Account | null {
    const id = store.data.defaultAccountId
    const acc = store.data.accounts.find((a) => a.id === id) ?? store.data.accounts[0]
    return acc ? stripTokens(acc) : null
  },

  privateAccount(id: string): StoredAccount | undefined {
    return store.data.accounts.find((a) => a.id === id) as StoredAccount | undefined
  },

  remove(id: string): void {
    const accounts = store.data.accounts.filter((a) => a.id !== id)
    let defaultAccountId = store.data.defaultAccountId
    if (defaultAccountId === id) defaultAccountId = accounts[0]?.id ?? null
    store.set({ accounts, defaultAccountId })
  },

  setDefault(id: string): void {
    if (store.data.accounts.some((a) => a.id === id)) {
      store.set({ defaultAccountId: id })
    }
  },

  addOffline(username: string): Account {
    const name = username.trim().slice(0, 16)
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
      throw new Error('Ник должен быть 3–16 символов: латиница, цифры и «_»')
    }
    const uuid = offlineUuid(name)
    const account: Account = {
      id: `offline:${uuid}`,
      kind: 'offline',
      username: name,
      uuid,
      hasTokens: false,
      addedAt: Date.now()
    }
    const accounts = [account, ...store.data.accounts.filter((a) => a.id !== account.id)]
    store.set({ accounts, defaultAccountId: account.id })
    return stripTokens(account)
  },

  /** Begin the Microsoft device-code flow. */
  async msStart(): Promise<DeviceCodeChallenge> {
    const clientId = DEFAULT_CLIENT_ID
    const body = new URLSearchParams({ client_id: clientId, scope: SCOPE })
    const res = await fetch(MS_DEVICE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    })
    const data: any = await res.json()
    if (!res.ok) throw new Error(data?.error_description || 'Не удалось начать вход Microsoft')
    const flowId = crypto.randomUUID()
    pendingFlows.set(flowId, {
      flowId,
      deviceCode: data.device_code,
      interval: (data.interval ?? 5) * 1000,
      expiresAt: Date.now() + (data.expires_in ?? 900) * 1000,
      cancelled: false,
      clientId
    })
    return {
      flowId,
      userCode: data.user_code,
      verificationUri: data.verification_uri,
      message: data.message,
      expiresIn: data.expires_in,
      interval: data.interval
    }
  },

  async msCancel(flowId: string): Promise<void> {
    const flow = pendingFlows.get(flowId)
    if (flow) flow.cancelled = true
    pendingFlows.delete(flowId)
  },

  /** Poll once for the token. Returns the account when complete, else null. */
  async msPoll(flowId: string): Promise<Account | null> {
    const flow = pendingFlows.get(flowId)
    if (!flow) throw new Error('Сессия входа истекла')
    if (flow.cancelled) throw new Error('Вход отменён')
    if (Date.now() > flow.expiresAt) {
      pendingFlows.delete(flowId)
      throw new Error('Код входа истёк, начните заново')
    }
    const body = new URLSearchParams({
      client_id: flow.clientId,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: flow.deviceCode
    })
    const res = await fetch(MS_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    })
    const data: any = await res.json()
    if (!res.ok) {
      if (data?.error === 'authorization_pending') return null
      if (data?.error === 'slow_down') return null
      pendingFlows.delete(flowId)
      throw new Error(data?.error_description || data?.error || 'Ошибка авторизации')
    }
    // Got MS tokens -> continue chain
    const account = await this.completeMicrosoftLogin(data.access_token, data.refresh_token)
    pendingFlows.delete(flowId)
    return account
  },

  async completeMicrosoftLogin(msAccessToken: string, msRefreshToken?: string): Promise<Account> {
    // 1) Xbox Live
    const xbl = await postJson<{ Token: string; DisplayClaims: { xui: { uhs: string }[] } }>(
      XBL_AUTH,
      {
        Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${msAccessToken}` },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT'
      }
    )
    const uhs = xbl.DisplayClaims.xui[0].uhs

    // 2) XSTS
    let xsts: { Token: string; DisplayClaims: { xui: { uhs: string }[] } }
    try {
      xsts = await postJson(XSTS_AUTH, {
        Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
        RelyingParty: 'rp://api.minecraftservices.com/',
        TokenType: 'JWT'
      })
    } catch (err: any) {
      const xerr = err?.xerr
      const messages: Record<number, string> = {
        2148916233: 'У этой учётной записи Microsoft нет профиля Xbox. Создайте его на xbox.com.',
        2148916235: 'Xbox Live недоступен в вашем регионе.',
        2148916238: 'Учётная запись ребёнка должна быть добавлена в семейную группу.'
      }
      throw new Error(messages[xerr] || 'Ошибка входа Xbox Live (XSTS)')
    }

    // 3) Minecraft
    const mc = await postJson<{ access_token: string; expires_in: number }>(MC_LOGIN, {
      identityToken: `XBL3.0 x=${uhs};${xsts.Token}`
    })

    // 4) Profile / entitlements
    const profRes = await fetch(MC_PROFILE, {
      headers: { Authorization: `Bearer ${mc.access_token}` }
    })
    if (profRes.status === 404) {
      throw new Error('Этот аккаунт Microsoft не владеет Minecraft (нет профиля игры).')
    }
    if (!profRes.ok) throw new Error(`Не удалось получить профиль Minecraft (HTTP ${profRes.status})`)
    const profile: any = await profRes.json()

    const tokens: TokenBundle = {
      msRefreshToken,
      mcAccessToken: mc.access_token,
      mcExpiresAt: Date.now() + mc.expires_in * 1000
    }

    const account: StoredAccount = {
      id: `ms:${profile.id}`,
      kind: 'microsoft',
      username: profile.name,
      uuid: profile.id,
      hasTokens: true,
      expiresAt: tokens.mcExpiresAt,
      addedAt: Date.now(),
      lastUsed: Date.now(),
      skinUrl: profile.skins?.[0]?.url,
      tokensEncrypted: encrypt(JSON.stringify(tokens))
    }

    const accounts = [account, ...store.data.accounts.filter((a) => a.id !== account.id)]
    store.set({ accounts, defaultAccountId: account.id })
    return stripTokens(account)
  },

  /** Ensure a valid Minecraft access token, refreshing as needed. */
  async getValidAccessToken(id: string): Promise<{ token: string; account: Account }> {
    const acc = this.privateAccount(id)
    if (!acc) throw new Error('Аккаунт не найден')
    if (acc.kind === 'offline') throw new Error('Оффлайн-профиль не имеет токена')
    const bundled = decrypt(acc.tokensEncrypted)
    if (!bundled) throw new Error('Токены отсутствуют, войдите заново')
    const tokens: TokenBundle = JSON.parse(bundled)
    const skew = 5 * 60 * 1000
    if (tokens.mcAccessToken && tokens.mcExpiresAt - skew > Date.now()) {
      return { token: tokens.mcAccessToken, account: stripTokens(acc) }
    }
    if (!tokens.msRefreshToken) throw new Error('Сессия истекла, войдите заново')
    const refreshed = await this.refreshMicrosoft(tokens.msRefreshToken)
    const updated: StoredAccount = {
      ...acc,
      username: refreshed.username,
      uuid: refreshed.uuid,
      hasTokens: true,
      expiresAt: refreshed.expiresAt,
      skinUrl: refreshed.skinUrl ?? acc.skinUrl,
      tokensEncrypted: encrypt(JSON.stringify(refreshed.tokens))
    }
    const accounts = store.data.accounts.map((a) => (a.id === id ? updated : a))
    store.set({ accounts })
    return { token: refreshed.tokens.mcAccessToken, account: stripTokens(updated) }
  },

  async refresh(id: string): Promise<Account> {
    const acc = this.privateAccount(id)
    if (!acc || acc.kind !== 'microsoft') throw new Error('Можно обновить только Microsoft-аккаунт')
    const bundled = decrypt(acc.tokensEncrypted)
    const tokens: TokenBundle | null = bundled ? JSON.parse(bundled) : null
    if (!tokens?.msRefreshToken) throw new Error('Нет refresh-токена')
    const refreshed = await this.refreshMicrosoft(tokens.msRefreshToken)
    const updated: StoredAccount = {
      ...acc,
      username: refreshed.username,
      uuid: refreshed.uuid,
      hasTokens: true,
      expiresAt: refreshed.expiresAt,
      skinUrl: refreshed.skinUrl ?? acc.skinUrl,
      tokensEncrypted: encrypt(JSON.stringify(refreshed.tokens))
    }
    const accounts = store.data.accounts.map((a) => (a.id === id ? updated : a))
    store.set({ accounts })
    return stripTokens(updated)
  },

  async refreshMicrosoft(msRefreshToken: string): Promise<{
    username: string
    uuid: string
    skinUrl?: string
    expiresAt: number
    tokens: TokenBundle
  }> {
    const body = new URLSearchParams({
      client_id: DEFAULT_CLIENT_ID,
      grant_type: 'refresh_token',
      refresh_token: msRefreshToken,
      scope: SCOPE
    })
    const res = await fetch(MS_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    })
    const data: any = await res.json()
    if (!res.ok) throw new Error(data?.error_description || 'Не удалось обновить сессию Microsoft')
    const account = await (async () => {
      const xbl = await postJson<{ Token: string; DisplayClaims: { xui: { uhs: string }[] } }>(XBL_AUTH, {
        Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `d=${data.access_token}` },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT'
      })
      const uhs = xbl.DisplayClaims.xui[0].uhs
      const xsts = await postJson<{ Token: string }>(XSTS_AUTH, {
        Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
        RelyingParty: 'rp://api.minecraftservices.com/',
        TokenType: 'JWT'
      })
      const mc = await postJson<{ access_token: string; expires_in: number }>(MC_LOGIN, {
        identityToken: `XBL3.0 x=${uhs};${xsts.Token}`
      })
      const prof = await fetch(MC_PROFILE, { headers: { Authorization: `Bearer ${mc.access_token}` } })
      const profile: any = await prof.json()
      return {
        username: profile.name,
        uuid: profile.id,
        skinUrl: profile.skins?.[0]?.url,
        expiresAt: Date.now() + mc.expires_in * 1000,
        tokens: {
          msRefreshToken: data.refresh_token ?? msRefreshToken,
          mcAccessToken: mc.access_token,
          mcExpiresAt: Date.now() + mc.expires_in * 1000
        } as TokenBundle
      }
    })()
    return account
  }
}
