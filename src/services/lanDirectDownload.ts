// LAN 直连下载(P1-3②手机半)——候选解析 + 能力闸。
//
// 服务端契约(AliangPhoneServer feat/phone-lan-candidates,fileDownload
// status GET):download+ready 时响应携带 direct_candidates[0],形状与
// transfer.receive 的 lan_direct 同构并多一个 transfer_id(手机拨号 hello
// 需要——transfer 帧族里 agent 从 receive 帧拿到该 id,手机面没有这个
// 上下文,必须随候选显式下发):
//   { type:'lan_direct', addr:'192.168.1.10:45678', token, transfer_id,
//     expires_at, fingerprint }
// 安全面与 transfer 腿完全同构:token 是服务端签发的单用途短时凭据
// (≤30s,只经 status GET 拉取态下发,绝不进 WS 事件与缓存),fingerprint
// 是源设备 ssh_ingress…… 不——是源设备协商现签证书的 sha256;拨号侧必须
// 指纹钉扎(InsecureSkipVerify+手动比对),宁拒不同。
//
// 拨号腿 = 路线 b(自写 Nitro TLS 模块 modules/aliang-tls-pinned),钉扎在原生:
// connect(host, port, fingerprint) 握手后取 leaf 证书 DER 算 SHA256 比对,
// 不符立即关闭并抛 fingerprint_mismatch,JS 拿不到绕过口。协议(hello 行
// {token, transfer_id}\n → 首行元数据 JSON → 文件流)在本文件 dialAndFetch 拼。
// 任一步失败(含钉扎不符)一律回落 COS(blob-util 既有路径)。

import { getTlsPinnedClient } from 'aliang-tls-pinned';

export interface LanDirectCandidate {
  type: string;
  addr: string;
  token: string;
  transfer_id: string;
  expires_at: string;
  fingerprint: string;
}

/** status 响应里的候选面(服务端 download+ready 才携带,其余缺省)。 */
export interface FileDownloadLanStatus {
  state?: string;
  mode?: string;
  direct_candidates?: unknown;
}

const FINGERPRINT_HEX = /^[0-9a-f]{64}$/;

/** 从 status 响应提取第一个合法 lan_direct 候选;无/畸形 → null(纯 COS)。
 * 校验面与 Go 侧 parseAgentLanDirectCandidates 对齐:addr 限 IPv4 字面量
 * +端口、token 非空 ≤128、指纹恒 64 hex、transfer_id 非空。 */
export function parseLanCandidate(status: FileDownloadLanStatus | null | undefined): LanDirectCandidate | null {
  const raw = status?.direct_candidates;
  if (!Array.isArray(raw)) return null;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (entry.type !== 'lan_direct') continue;
    const addr = typeof entry.addr === 'string' ? entry.addr : '';
    const token = typeof entry.token === 'string' ? entry.token : '';
    const transferId = typeof entry.transfer_id === 'string' ? entry.transfer_id : '';
    const fingerprint = typeof entry.fingerprint === 'string' ? entry.fingerprint : '';
    const expiresAt = typeof entry.expires_at === 'string' ? entry.expires_at : '';
    if (!addr || !token || token.length > 128 || !transferId) continue;
    const colon = addr.lastIndexOf(':');
    if (colon <= 0) continue;
    const host = addr.slice(0, colon);
    const port = addr.slice(colon + 1);
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || !/^\d{1,5}$/.test(port)) continue;
    if (!FINGERPRINT_HEX.test(fingerprint.toLowerCase())) continue;
    return {
      type: 'lan_direct',
      addr,
      token,
      transfer_id: transferId,
      expires_at: expiresAt,
      fingerprint: fingerprint.toLowerCase(),
    };
  }
  return null;
}

/** 放行判定:ready 态 + 候选合法 + 拨号腿可用。任一不满足 = 走 COS
 * (blob-util 既有路径,零改动)。 */
export function shouldAttemptLanDirect(status: FileDownloadLanStatus | null | undefined): boolean {
  if (!status || status.state !== 'ready') return false;
  if (!lanDirectDialAvailable()) return false;
  return parseLanCandidate(status) !== null;
}

// ---------------------------------------------------------------------------
// 拨号腿(NET-06 分片 2):原生 Nitro TLS 模块 connect → hello → readAll,
// 协议在 JS 拼。失败(含钉扎不符)一律抛,调用方回落 COS。
// ---------------------------------------------------------------------------

/** 拨号腿能力闸:原生 HybridObject 存在即可用(Jest/未编译进 app 时为 false)。 */
export function lanDirectDialAvailable(): boolean {
  return getTlsPinnedClient() !== null;
}

/** 一次 LAN 直连拉流的结果。 */
export interface LanDirectFetchResult {
  /** 文件内容(元数据行之后)的 base64——直接透传原生 readAll,落盘不再转码。 */
  base64: string;
  /** agent 首行元数据里的 size(缺省 0)。 */
  declaredSize: number;
}

/** hello 行 ≤30s TTL 的短票 + transfer_id,换 agent 侧一次性 listener。 */
function buildHelloLine(candidate: LanDirectCandidate): string {
  return `${JSON.stringify({ token: candidate.token, transfer_id: candidate.transfer_id })}\n`;
}

/** 首行 JSON 元数据,剩余即文件内容。元数据畸形 → 抛(回落 COS)。 */
function splitMetadataAndBody(raw: Uint8Array): LanDirectFetchResult {
  let newline = -1;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === 0x0a) {
      newline = i;
      break;
    }
  }
  if (newline < 0) throw new Error('lan_direct: metadata line missing');
  const metaLine = new TextDecoder().decode(raw.slice(0, newline));
  let meta: Record<string, unknown>;
  try {
    meta = JSON.parse(metaLine) as Record<string, unknown>;
  } catch {
    throw new Error('lan_direct: metadata line not JSON');
  }
  const size = typeof meta.size === 'number' && Number.isFinite(meta.size) && meta.size >= 0
    ? meta.size
    : 0;
  // 元数据行之后的字节原样切片;base64 由原始 readAll 输出按字节边界重切
  // (atob→bytes 的往返在元数据行已做过一次,这里直接复用切片结果重新编码)。
  const body = raw.slice(newline + 1);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < body.length; i += CHUNK) {
    binary += String.fromCharCode(...body.subarray(i, i + CHUNK));
  }
  return { base64: btoa(binary), declaredSize: size };
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * LAN 直连拉流:connect(钉扎)→ send hello → readAll → 拆元数据行。
 * 任何一步失败都抛;调用方负责回落 COS。maxBytes 兜底 readAll 内存上限
 * (元数据行 + 文件;取声明 size 的上浮或服务端 capability 的硬上限)。
 */
export async function dialAndFetch(
  candidate: LanDirectCandidate,
  maxBytes: number,
): Promise<LanDirectFetchResult> {
  const client = getTlsPinnedClient();
  if (!client) throw new Error('lan_direct: native module unavailable');
  if (maxBytes <= 0) throw new Error('lan_direct: maxBytes must be positive');

  const colon = candidate.addr.lastIndexOf(':');
  const host = candidate.addr.slice(0, colon);
  const port = Number(candidate.addr.slice(colon + 1));

  let connectionId: string | null = null;
  try {
    connectionId = client.connect(host, port, candidate.fingerprint);
    client.send(connectionId, btoa(buildHelloLine(candidate)));
    const raw = base64ToBytes(client.readAll(connectionId, maxBytes));
    return splitMetadataAndBody(raw);
  } finally {
    if (connectionId !== null) {
      try {
        client.close(connectionId);
      } catch {
        // close 失败不影响结果;连接会被 agent 侧 TTL 收摊。
      }
    }
  }
}
