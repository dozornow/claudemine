import dgram from 'node:dgram'
import http from 'node:http'
import os from 'node:os'
import { URL } from 'node:url'

/**
 * Minimal, dependency-free UPnP IGD client.
 *
 * Used to open the tunnel port automatically so the second player can connect
 * over the internet without the user configuring their router by hand. If the
 * router does not support UPnP (or it is disabled) this quietly reports
 * failure and the launcher falls back to a relay.
 */

export interface PortMapping {
  externalPort: number
  internalPort: number
  internalIp: string
  protocol: 'TCP' | 'UDP'
  description: string
}

function localIpv4(): string[] {
  const out: string[] = []
  const ifaces = os.networkInterfaces()
  for (const list of Object.values(ifaces)) {
    for (const i of list ?? []) {
      if (i.family === 'IPv4' && !i.internal) out.push(i.address)
    }
  }
  return out
}

interface Gateway {
  location: string
  controlUrl: string
  serviceType: string
  baseUrl: string
}

function ssdpDiscover(timeoutMs = 3000): Promise<string[]> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
    const locations = new Set<string>()
    const done = (): void => {
      try {
        socket.close()
      } catch {
        /* ignore */
      }
      resolve([...locations])
    }
    const timer = setTimeout(done, timeoutMs)
    socket.on('message', (msg) => {
      const text = msg.toString('utf-8')
      const loc = text.match(/LOCATION:\s*(\S+)/i)
      if (loc) locations.add(loc[1].trim())
    })
    socket.on('error', () => {
      clearTimeout(timer)
      done()
    })
    socket.on('listening', () => {
      const search = Buffer.from(
        'M-SEARCH * HTTP/1.1\r\n' +
          'HOST: 239.255.255.250:1900\r\n' +
          'MAN: "ssdp:discover"\r\n' +
          'MX: 2\r\n' +
          'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n' +
          '\r\n'
      )
      try {
        socket.send(search, 0, search.length, 1900, '239.255.255.250')
      } catch {
        clearTimeout(timer)
        done()
      }
    })
    socket.bind()
  })
}

function fetchText(url: string, timeoutMs = 4000): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c as Buffer))
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
  })
}

function findServices(xml: string, baseUrl: string): Gateway[] {
  const gateways: Gateway[] = []
  const services = xml.split(/<service>/i).slice(1)
  for (const svc of services) {
    const type = svc.match(/<serviceType>([^<]+)<\/serviceType>/i)?.[1] ?? ''
    const control = svc.match(/<controlURL>([^<]+)<\/controlURL>/i)?.[1] ?? ''
    if (!control) continue
    if (/WAN(IP|PPP)Connection:1/i.test(type)) {
      let url: string
      try {
        url = new URL(control, baseUrl).toString()
      } catch {
        continue
      }
      gateways.push({ location: '', controlUrl: url, serviceType: type, baseUrl })
    }
  }
  return gateways
}

async function discoverGateway(): Promise<Gateway | null> {
  const locations = await ssdpDiscover(3000)
  for (const loc of locations) {
    try {
      const xml = await fetchText(loc)
      const base = new URL(loc)
      const baseUrl = `${base.protocol}//${base.host}`
      const gateways = findServices(xml, baseUrl)
      if (gateways.length) {
        // Prefer WANIPConnection
        const ip = gateways.find((g) => /WANIPConnection/i.test(g.serviceType))
        return ip ?? gateways[0]
      }
    } catch {
      /* try next */
    }
  }
  return null
}

function soapEnvelope(serviceType: string, action: string, inner: string): string {
  return `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${serviceType}">
      ${inner}
    </u:${action}>
  </s:Body>
</s:Envelope>`
}

function soapRequest(url: string, serviceType: string, action: string, body: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const payload = Buffer.from(body, 'utf-8')
    const req = http.request(
      {
        host: u.hostname,
        port: u.port || 80,
        path: u.pathname + u.search,
        method: 'POST',
        timeout: 5000,
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          'Content-Length': payload.length,
          SOAPAction: `"${serviceType}#${action}"`,
          Connection: 'close',
          'User-Agent': 'CLAUDEMINE/0.1 UPnP/1.1'
        }
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c as Buffer))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf-8')
          if ((res.statusCode ?? 500) >= 400) reject(new Error(text.slice(0, 200)))
          else resolve(text)
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end(payload)
  })
}

export async function addPortMapping(m: PortMapping): Promise<{ ok: boolean; externalIp?: string; error?: string }> {
  try {
    const gw = await discoverGateway()
    if (!gw) return { ok: false, error: 'UPnP-шлюз не найден' }
    const inner =
      `<NewRemoteHost></NewRemoteHost>` +
      `<NewExternalPort>${m.externalPort}</NewExternalPort>` +
      `<NewProtocol>${m.protocol}</NewProtocol>` +
      `<NewInternalPort>${m.internalPort}</NewInternalPort>` +
      `<NewInternalClient>${m.internalIp}</NewInternalClient>` +
      `<NewEnabled>1</NewEnabled>` +
      `<NewPortMappingDescription>${m.description}</NewPortMappingDescription>` +
      `<NewLeaseDuration>0</NewLeaseDuration>`
    const body = soapEnvelope(gw.serviceType, 'AddPortMapping', inner)
    await soapRequest(gw.controlUrl, gw.serviceType, 'AddPortMapping', body)

    // Best-effort external IP lookup
    let externalIp: string | undefined
    try {
      const ipBody = soapEnvelope(gw.serviceType, 'GetExternalIPAddress', '')
      const res = await soapRequest(gw.controlUrl, gw.serviceType, 'GetExternalIPAddress', ipBody)
      externalIp = res.match(/<NewExternalIPAddress>([^<]+)<\/NewExternalIPAddress>/i)?.[1]
    } catch {
      /* ignore */
    }
    return { ok: true, externalIp }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export async function removePortMapping(externalPort: number, protocol: 'TCP' | 'UDP'): Promise<void> {
  try {
    const gw = await discoverGateway()
    if (!gw) return
    const inner =
      `<NewRemoteHost></NewRemoteHost><NewExternalPort>${externalPort}</NewExternalPort><NewProtocol>${protocol}</NewProtocol>`
    const body = soapEnvelope(gw.serviceType, 'DeletePortMapping', inner)
    await soapRequest(gw.controlUrl, gw.serviceType, 'DeletePortMapping', body)
  } catch {
    /* ignore */
  }
}

export { localIpv4 }
