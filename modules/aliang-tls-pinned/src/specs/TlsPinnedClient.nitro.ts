import type { HybridObject } from 'react-native-nitro-modules'

/**
 * NET-06 局域网直连 TLS 拨号腿(钉扎在原生,JS 拿不到绕过口)。
 *
 * 原生只做四件事,不含任何协议语义:
 *   connect(host, port, expectedFingerprint) → connectionId
 *     TCP + TLS 握手;握手完成后取 leaf 证书 DER 算 SHA256,与
 *     expectedFingerprint(64 hex)常量时间比对,不符立即关闭并抛
 *     `fingerprint_mismatch`。自签证书不走系统信任,钉扎是唯一判据。
 *   send(connectionId, base64) → void
 *   readAll(connectionId, maxBytes) → base64
 *     读到 EOF 为止(文件流场景一次性读完);超过 maxBytes 抛 `too_large`。
 *   close(connectionId) → void
 */
export interface TlsPinnedClient
  extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  connect(host: string, port: number, expectedFingerprint: string): string
  send(connectionId: string, base64: string): void
  readAll(connectionId: string, maxBytes: number): string
  close(connectionId: string): void
}
