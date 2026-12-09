export type AiSsrfErrorCode =
  | 'invalid_url'
  | 'insecure_protocol'
  | 'invalid_port'
  | 'forbidden_host'
  | 'forbidden_ip'
  | 'dns_failed'
  | 'redirect_forbidden'

export class AiSsrfError extends Error {
  code: AiSsrfErrorCode

  constructor(code: AiSsrfErrorCode, message: string) {
    super(message)
    this.name = 'AiSsrfError'
    this.code = code
  }
}

export type AiHostResolver = (hostname: string) => Promise<string[]>

export interface AiSsrfOptions {
  allowedPorts?: number[]
  resolver?: AiHostResolver
  fetcher?: typeof fetch
  dnsFetcher?: typeof fetch
  dnsResolverUrl?: string
  signal?: AbortSignal
}

export interface AiResolvedAddress {
  address: string
  family: 4 | 6
}

const DEFAULT_ALLOWED_PORTS = [443]
const DEFAULT_DOH_URL = 'https://cloudflare-dns.com/dns-query'
const MAX_URL_LENGTH = 2048
const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'instance-data',
  'instance-data.ec2.internal',
])
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan']

function normalizedHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
}

function parseIpv4(value: string): number[] | null {
  const parts = value.split('.')
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part))) return null
  const octets = parts.map(Number)
  return octets.every(octet => octet >= 0 && octet <= 255) ? octets : null
}

function isPublicIpv4(octets: number[]): boolean {
  const [a, b, c] = octets
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 192 && b === 88 && c === 99) return false
  if (a === 192 && b === 168) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  if (a >= 224) return false
  return true
}

function parseIpv6(value: string): number[] | null {
  let input = value.toLowerCase()
  if (!input || input.includes('%') || input.includes(':::') || input.split('::').length > 2) return null
  if (input.startsWith('::') && input.length > 2) input = `0${input}`
  if (input.endsWith('::') && input.length > 2) input = `${input}0`

  const halves = input.split('::')
  const parseHalf = (half: string): number[] | null => {
    if (!half) return []
    const groups: number[] = []
    const parts = half.split(':')
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]
      if (part.includes('.')) {
        if (index !== parts.length - 1) return null
        const ipv4 = parseIpv4(part)
        if (!ipv4) return null
        groups.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(part)) return null
        groups.push(Number.parseInt(part, 16))
      }
    }
    return groups
  }

  const head = parseHalf(halves[0])
  const tail = halves.length === 2 ? parseHalf(halves[1]) : []
  if (!head || !tail) return null
  if (halves.length === 1 && head.length !== 8) return null
  if (halves.length === 2 && head.length + tail.length >= 8) return null
  const zeros = halves.length === 2 ? 8 - head.length - tail.length : 0
  return [...head, ...Array.from({ length: zeros }, () => 0), ...tail]
}

function isPublicIpv6(groups: number[]): boolean {
  if (groups.length !== 8) return false
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups

  // IPv4-mapped IPv6: validate the embedded IPv4 address.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPublicIpv4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff])
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return false
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return false
  if ((g0 & 0xfe00) === 0xfc00) return false // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return false // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return false // fec0::/10 deprecated site-local
  if ((g0 & 0xff00) === 0xff00) return false // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return false // documentation
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x0010) return false // ORCHID
  if (g0 === 0x2001 && (g1 & 0xfff0) === 0x0020) return false // ORCHIDv2
  if (g0 === 0x2001 && g1 === 0) return false // Teredo
  if (g0 === 0x2002) return false // 6to4 can encode private IPv4
  if (g0 === 0x0064 && g1 === 0xff9b) return false // NAT64
  return true
}

function parseIp(value: string): { octets: number[]; family: 4 | 6 } | null {
  const host = normalizedHost(value)
  const ipv4 = parseIpv4(host)
  if (ipv4) return { octets: ipv4, family: 4 }
  const ipv6 = parseIpv6(host)
  if (ipv6) return { octets: ipv6, family: 6 }
  return null
}

function isIpLiteral(hostname: string): boolean {
  const host = normalizedHost(hostname)
  return host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)
}

function assertPublicIpLiteral(hostname: string): void {
  const parsed = parseIp(hostname)
  if (!parsed) throw new AiSsrfError('forbidden_ip', 'Base URL 包含无效的 IP 地址')
  if (parsed.family === 4 ? !isPublicIpv4(parsed.octets) : !isPublicIpv6(parsed.octets)) {
    throw new AiSsrfError('forbidden_ip', 'Base URL 不允许使用内网或保留 IP')
  }
}

function validateHostname(hostname: string): void {
  const host = normalizedHost(hostname)
  if (!host || host.length > 253) throw new AiSsrfError('forbidden_host', 'Base URL 主机名无效')
  if (BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIXES.some(suffix => host.endsWith(suffix))) {
    throw new AiSsrfError('forbidden_host', 'Base URL 不允许访问本地或内网主机')
  }
  if (isIpLiteral(host)) {
    assertPublicIpLiteral(host)
    return
  }
  const labels = host.split('.')
  if (labels.some(label => !label || label.length > 63 || !/^[a-z0-9-]+$/i.test(label) || label.startsWith('-') || label.endsWith('-'))) {
    throw new AiSsrfError('forbidden_host', 'Base URL 主机名格式无效')
  }
}

/** Synchronous URL checks; DNS checks happen in validateAiRequestUrl(). */
export function validateAiBaseUrl(raw: string, options: Pick<AiSsrfOptions, 'allowedPorts'> = {}): URL {
  const value = raw.trim()
  if (!value || value.length > MAX_URL_LENGTH) throw new AiSsrfError('invalid_url', 'Base URL 为空或过长')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new AiSsrfError('invalid_url', 'Base URL 不是有效 URL')
  }
  if (url.protocol !== 'https:') throw new AiSsrfError('insecure_protocol', 'Base URL 必须使用 HTTPS')
  if (url.username || url.password) throw new AiSsrfError('invalid_url', 'Base URL 不允许包含用户名或密码')
  if (url.search || url.hash) throw new AiSsrfError('invalid_url', 'Base URL 不允许包含查询参数或锚点')
  const allowedPorts = options.allowedPorts?.length ? options.allowedPorts : DEFAULT_ALLOWED_PORTS
  const port = url.port ? Number(url.port) : 443
  if (!Number.isInteger(port) || !allowedPorts.includes(port)) {
    throw new AiSsrfError('invalid_port', 'Base URL 端口不在允许范围内')
  }
  validateHostname(url.hostname)
  return url
}

async function queryDoh(
  hostname: string,
  type: 'A' | 'AAAA',
  fetcher: typeof fetch,
  resolverUrl: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const target = new URL(resolverUrl)
  target.searchParams.set('name', hostname)
  target.searchParams.set('type', type)
  const response = await fetcher(target.toString(), {
    headers: { Accept: 'application/dns-json' },
    signal,
  })
  if (!response.ok) throw new AiSsrfError('dns_failed', 'DNS 解析失败')
  const data = await response.json() as { Status?: unknown; Answer?: unknown }
  if (typeof data.Status === 'number' && data.Status !== 0) throw new AiSsrfError('dns_failed', 'DNS 解析失败')
  if (!Array.isArray(data.Answer)) return []
  return data.Answer
    .filter((item): item is { type?: unknown; data?: unknown } => Boolean(item) && typeof item === 'object')
    .filter(item => Number(item.type) === (type === 'A' ? 1 : 28) && typeof item.data === 'string')
    .map(item => String(item.data).trim())
    .filter(Boolean)
}

/** Resolve A and AAAA records through DNS-over-HTTPS. */
export async function resolveAiHost(
  hostname: string,
  fetcher: typeof fetch = fetch,
  resolverUrl = DEFAULT_DOH_URL,
  signal?: AbortSignal,
): Promise<string[]> {
  const settled = await Promise.allSettled([
    queryDoh(hostname, 'A', fetcher, resolverUrl, signal),
    queryDoh(hostname, 'AAAA', fetcher, resolverUrl, signal),
  ])
  const addresses = settled.flatMap(result => result.status === 'fulfilled' ? result.value : [])
  return [...new Set(addresses)]
}

export function assertPublicAddresses(addresses: string[]): void {
  if (addresses.length === 0) throw new AiSsrfError('dns_failed', 'Base URL 主机没有公网地址')
  for (const address of addresses) {
    const parsed = parseIp(address)
    if (!parsed) throw new AiSsrfError('dns_failed', 'DNS 返回了无效地址')
    if (parsed.family === 4 ? !isPublicIpv4(parsed.octets) : !isPublicIpv6(parsed.octets)) {
      throw new AiSsrfError('forbidden_ip', 'Base URL 解析到内网或保留 IP')
    }
  }
}

/**
 * Validate URL syntax, hostname, DNS results and IP ranges before outbound
 * fetch. DNS is resolved immediately before the request and redirects are
 * disabled, but DNS rebinding remains a residual risk because Workers fetch
 * performs its own resolution. Production should prefer public HTTPS gateways.
 */
export async function validateAiRequestUrl(raw: string, options: AiSsrfOptions = {}): Promise<URL> {
  const url = validateAiBaseUrl(raw, options)
  const host = normalizedHost(url.hostname)
  if (!isIpLiteral(host)) {
    const resolver = options.resolver ?? ((hostname: string) => resolveAiHost(
      hostname,
      options.dnsFetcher ?? fetch,
      options.dnsResolverUrl ?? DEFAULT_DOH_URL,
      options.signal,
    ))
    let addresses: string[]
    try {
      addresses = await resolver(host)
    } catch (error) {
      if (error instanceof AiSsrfError) throw error
      throw new AiSsrfError('dns_failed', 'Base URL 主机解析失败')
    }
    assertPublicAddresses(addresses)
  }
  return url
}

/** Fetch an AI endpoint with manual redirect handling and preflight SSRF checks. */
export async function safeAiFetch(
  input: string | URL,
  init: RequestInit = {},
  options: AiSsrfOptions = {},
): Promise<Response> {
  const url = await validateAiRequestUrl(String(input), options)
  const response = await (options.fetcher ?? fetch)(url.toString(), {
    ...init,
    redirect: 'manual',
  })
  if (response.status >= 300 && response.status < 400) {
    throw new AiSsrfError('redirect_forbidden', 'AI 服务不允许重定向')
  }
  return response
}

/** Exported for tests and for future diagnostics; does not perform network access. */
export function classifyAiHost(hostname: string): 'ipv4' | 'ipv6' | 'hostname' {
  const host = normalizedHost(hostname)
  const parsed = parseIp(host)
  if (parsed?.family === 4) return 'ipv4'
  if (parsed?.family === 6) return 'ipv6'
  return 'hostname'
}
