package com.aliang.tls

import androidx.annotation.Keep
import com.facebook.common.internal.DoNotStrip
import com.margelo.nitro.aliang.tls.HybridTlsPinnedClientSpec
import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

/**
 * NET-06 局域网直连 TLS 拨号腿。钉扎在原生:握手时 TrustManager 取 leaf
 * 证书 DER 算 SHA256,与 expectedFingerprint 常量时间比对,不符抛
 * CertificateException → 上层映射为 fingerprint_mismatch。自签证书不走
 * 系统信任——钉扎是唯一判据。
 */
@DoNotStrip
@Keep
class HybridTlsPinnedClient : HybridTlsPinnedClientSpec() {
    private class PinnedSocket(val socket: SSLSocket)

    private val sockets = ConcurrentHashMap<String, PinnedSocket>()

    /** 常量时间比对:长度不同直接判否,否则逐字节 OR 累积差。 */
    private fun constantTimeEquals(a: String, b: String): Boolean {
        val ab = a.toByteArray()
        val bb = b.toByteArray()
        var diff = if (ab.size == bb.size) 0 else 1
        if (diff == 0) {
            for (i in ab.indices) diff = diff or (ab[i].toInt() xor bb[i].toInt())
        }
        return diff == 0
    }

    private fun sha256Hex(der: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(der).joinToString("") { "%02x".format(it) }

    override fun connect(host: String, port: Double, expectedFingerprint: String): String {
        val expected = expectedFingerprint.lowercase()
        require(expected.length == 64 && expected.all { it.isDigit() || it in 'a'..'f' }) {
            "invalid_fingerprint"
        }
        require(port > 0 && port < 65536) { "invalid_port" }

        // 只做钉扎的 TrustManager:checkServerTrusted 取 leaf 证书比对;
        // checkClientTrusted 不应被调用(我们是客户端),一律拒。
        val pinningTrustManager = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<X509Certificate>, authType: String) {
                throw CertificateException("client trust not supported")
            }

            override fun checkServerTrusted(chain: Array<X509Certificate>, authType: String) {
                val leaf = chain.firstOrNull() ?: throw CertificateException("empty chain")
                val actual = sha256Hex(leaf.encoded)
                if (!constantTimeEquals(expected, actual)) {
                    throw CertificateException("fingerprint_mismatch")
                }
            }

            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }

        val context = SSLContext.getInstance("TLS")
        context.init(null, arrayOf<TrustManager>(pinningTrustManager), null)
        val factory = context.socketFactory
        val socket = factory.createSocket() as SSLSocket
        socket.soTimeout = 10_000
        socket.connect(InetSocketAddress(host, port.toInt()), 10_000)

        val id = UUID.randomUUID().toString()
        try {
            socket.startHandshake()
        } catch (e: Exception) {
            socket.close()
            val message = when (e) {
                is CertificateException -> "fingerprint_mismatch"
                else -> "connect_failed: ${e.message}"
            }
            throw RuntimeException(message)
        }
        // 握手完成后读到 EOF 可能较久(文件流),放宽读超时
        socket.soTimeout = 120_000
        sockets[id] = PinnedSocket(socket)
        return id
    }

    override fun send(connectionId: String, base64: String) {
        val pinned = sockets[connectionId] ?: throw RuntimeException("unknown_connection")
        val data = try {
            Base64.getDecoder().decode(base64)
        } catch (e: IllegalArgumentException) {
            throw RuntimeException("invalid_base64")
        }
        pinned.socket.outputStream.write(data)
        pinned.socket.outputStream.flush()
    }

    override fun readAll(connectionId: String, maxBytes: Double): String {
        val pinned = sockets[connectionId] ?: throw RuntimeException("unknown_connection")
        val limit = if (maxBytes > 0) maxBytes.toLong() else Long.MAX_VALUE
        val out = ByteArrayOutputStream()
        val buf = ByteArray(64 * 1024)
        while (true) {
            val n = pinned.socket.inputStream.read(buf)
            if (n < 0) break
            out.write(buf, 0, n)
            if (out.size() > limit) throw RuntimeException("too_large")
        }
        return Base64.getEncoder().encodeToString(out.toByteArray())
    }

    override fun close(connectionId: String) {
        sockets.remove(connectionId)?.socket?.close()
    }
}
