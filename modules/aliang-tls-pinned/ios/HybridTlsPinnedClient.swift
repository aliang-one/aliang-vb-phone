//
//  HybridTlsPinnedClient.swift
//  AliangTlsPinned
//
//  NET-06 局域网直连 TLS 拨号腿。钉扎在原生:握手完成后取 leaf 证书 DER 算
//  SHA256,与 expectedFingerprint 常量时间比对,不符立即关闭并抛
//  fingerprint_mismatch。自签证书不走系统信任——钉扎是唯一判据。
//

import CommonCrypto
import Foundation
import Network
import NitroModules
import Security

final class PinnedConnection {
  let connection: NWConnection
  var buffer = Data()
  var readError: Error?

  init(connection: NWConnection) {
    self.connection = connection
  }
}

/// 钉扎结果由 verifyBlock 写入、connect 读取——两者跨队列,用锁保护。
private final class PinVerdict: @unchecked Sendable {
  private let lock = NSLock()
  private var rejected = false

  func reject() {
    lock.lock(); defer { lock.unlock() }
    rejected = true
  }

  var isRejected: Bool {
    lock.lock(); defer { lock.unlock() }
    return rejected
  }
}

class HybridTlsPinnedClient: HybridTlsPinnedClientSpec {
  private var connections: [String: PinnedConnection] = [:]
  private let lock = NSLock()
  private let queue = DispatchQueue(label: "com.aliang.tls.pinned")

  private func withConnection<T>(_ id: String, _ body: (PinnedConnection) throws -> T) throws -> T {
    lock.lock(); defer { lock.unlock() }
    guard let pinned = connections[id] else {
      throw RuntimeError.error(withMessage: "unknown_connection")
    }
    return try body(pinned)
  }

  func connect(host: String, port: Double, expectedFingerprint: String) throws -> String {
    let expected = expectedFingerprint.lowercased()
    guard expected.count == 64, expected.allSatisfy({ $0.isHexDigit }) else {
      throw RuntimeError.error(withMessage: "invalid_fingerprint")
    }
    guard port > 0, port < 65536, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
      throw RuntimeError.error(withMessage: "invalid_port")
    }

    let verdict = PinVerdict()
    let tlsOptions = NWProtocolTLS.Options()
    // 自签证书:不走系统信任,verify_block 只做钉扎。verifyBlock 可能在一次
    // 握手里被调多次(证书链每一级),任一级不符即拒。
    sec_protocol_options_set_verify_block(tlsOptions.securityProtocolOptions, { _, secTrust, complete in
      let trust = sec_trust_copy_ref(secTrust).takeRetainedValue()
      let derData: Data
      if #available(iOS 15.0, *) {
        guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate],
              let leaf = chain.first else {
          verdict.reject()
          complete(false)
          return
        }
        derData = SecCertificateCopyData(leaf) as Data
      } else {
        guard let leaf = SecTrustGetCertificateAtIndex(trust, 0) else {
          verdict.reject()
          complete(false)
          return
        }
        derData = SecCertificateCopyData(leaf) as Data
      }
      var hash = [UInt8](repeating: 0, count: Int(CC_SHA256_DIGEST_LENGTH))
      derData.withUnsafeBytes { ptr in
        _ = CC_SHA256(ptr.baseAddress, CC_LONG(derData.count), &hash)
      }
      let actual = hash.map { String(format: "%02x", $0) }.joined()
      // 常量时间比对:长度不同直接判否,否则逐字节 OR 累积差。
      let expectedBytes = Array(expected.utf8)
      let actualBytes = Array(actual.utf8)
      var diff: UInt8 = expectedBytes.count == actualBytes.count ? 0 : 1
      if diff == 0 {
        for i in 0..<expectedBytes.count {
          diff |= expectedBytes[i] ^ actualBytes[i]
        }
      }
      if diff != 0 {
        verdict.reject()
      }
      complete(diff == 0)
    }, queue)

    let parameters = NWParameters(tls: tlsOptions)
    let connection = NWConnection(
      host: NWEndpoint.Host(host),
      port: nwPort,
      using: parameters
    )
    let id = UUID().uuidString
    let pinned = PinnedConnection(connection: connection)
    lock.lock()
    connections[id] = pinned
    lock.unlock()

    let ready = DispatchSemaphore(value: 0)
    var stateError: Error?
    let stateLock = NSLock()

    connection.stateUpdateHandler = { state in
      switch state {
      case .ready:
        ready.signal()
      case .failed(let error):
        stateLock.lock(); stateError = error; stateLock.unlock()
        ready.signal()
      case .waiting(let error):
        stateLock.lock(); stateError = error; stateLock.unlock()
        ready.signal()
      case .cancelled:
        ready.signal()
      default:
        break
      }
    }
    connection.start(queue: queue)

    // Nitro hybrid 方法在 JS 线程同步调用;等待握手完成,上限 10s。
    _ = ready.wait(timeout: .now() + 10)

    if verdict.isRejected {
      connection.cancel()
      lock.lock(); connections[id] = nil; lock.unlock()
      throw RuntimeError.error(withMessage: "fingerprint_mismatch")
    }
    stateLock.lock()
    let error = stateError
    stateLock.unlock()
    if let error {
      connection.cancel()
      lock.lock(); connections[id] = nil; lock.unlock()
      throw RuntimeError.error(withMessage: "connect_failed: \(error.localizedDescription)")
    }
    guard connection.state == .ready else {
      connection.cancel()
      lock.lock(); connections[id] = nil; lock.unlock()
      throw RuntimeError.error(withMessage: "connect_timeout")
    }
    return id
  }

  func send(connectionId: String, base64: String) throws {
    guard let data = Data(base64Encoded: base64) else {
      throw RuntimeError.error(withMessage: "invalid_base64")
    }
    try withConnection(connectionId) { pinned in
      let sent = DispatchSemaphore(value: 0)
      var sendError: Error?
      pinned.connection.send(content: data, completion: .contentProcessed { error in
        sendError = error
        sent.signal()
      })
      _ = sent.wait(timeout: .now() + 10)
      if let error = sendError {
        throw RuntimeError.error(withMessage: "send_failed: \(error.localizedDescription)")
      }
    }
  }

  func readAll(connectionId: String, maxBytes: Double) throws -> String {
    try withConnection(connectionId) { pinned in
      let limit = maxBytes > 0 ? Int(maxBytes) : Int.max
      let done = DispatchSemaphore(value: 0)

      func receiveLoop() {
        pinned.connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { data, _, isComplete, error in
          if let data, !data.isEmpty {
            pinned.buffer.append(data)
            if pinned.buffer.count > limit {
              pinned.readError = RuntimeError.error(withMessage: "too_large")
              done.signal()
              return
            }
          }
          if let error {
            pinned.readError = error
            done.signal()
            return
          }
          if isComplete {
            done.signal()
            return
          }
          receiveLoop()
        }
      }
      receiveLoop()
      _ = done.wait(timeout: .now() + 120)

      if let error = pinned.readError {
        throw error
      }
      return pinned.buffer.base64EncodedString()
    }
  }

  func close(connectionId: String) throws {
    lock.lock()
    let pinned = connections.removeValue(forKey: connectionId)
    lock.unlock()
    pinned?.connection.cancel()
  }
}
