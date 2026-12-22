package app.gemspace.allinone

import android.content.Context
import android.util.AtomicFile
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.File

/**
 * «Прокси»: on Android a WebView can only take one proxy for the whole app (androidx.webkit ProxyController), so
 * here it is one setting for all accounts, unlike the per-account proxies on Windows and iPhone. An HTTP proxy's login
 * is answered in MainActivity when the proxy asks; a WebView cannot log in to a SOCKS5 proxy, so to one with a login
 * it goes through [SocksRelay]. One object per process ([of]): the proxy outlives the activity.
 */
class Proxy private constructor(private val app: Context) {
    data class Spec(val scheme: String, val host: String, val port: Int, val user: String = "", val pass: String = "") {
        val label get() = "$scheme://$host:$port"
        fun rule() = "$scheme://$host:$port"
        /** SOCKS5 with a login: only through [SocksRelay]. */
        val relayed get() = scheme == "socks5" && user.isNotEmpty()
        fun toJson(): JSONObject = JSONObject().put("scheme", scheme).put("host", host).put("port", port).put("user", user).put("pass", pass)

        companion object {
            fun fromJson(o: JSONObject) = Spec(o.optString("scheme"), o.optString("host"), o.optInt("port"), o.optString("user"), o.optString("pass"))
        }
    }

    private val file = AtomicFile(File(app.filesDir, "proxy.json"))
    @Volatile var spec: Spec? = load()
        private set
    /** The setting took effect (false: still switching, or this WebView cannot). */
    @Volatile var applied = false
        private set
    /** Of the saved proxy, while it is a [Spec.relayed] one. */
    @Volatile private var relay: SocksRelay? = null
    val supported get() = WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)

    private fun load(): Spec? = try {
        JSONObject(String(file.readFully())).optJSONObject("proxy")?.let(Spec::fromJson)?.takeIf { it.host.isNotEmpty() }
    } catch (_: Exception) {
        null
    }

    private fun store() {
        val out = file.startWrite()
        try {
            out.write(JSONObject().put("proxy", spec?.toJson() ?: JSONObject.NULL).toString().toByteArray())
            file.finishWrite(out)
        } catch (_: Exception) {
            file.failWrite(out)
        }
    }

    /** Applies the saved proxy to every WebView of the app; [done] runs on the main thread once it took effect. */
    fun apply(done: () -> Unit = {}) {
        if (!supported) return
        val s = spec
        val c = ProxyController.getInstance()
        val exec = java.util.concurrent.Executor { it.run() }
        applied = false
        val old = relay
        relay = null
        if (s == null) {
            c.clearProxyOverride(exec) {
                old?.stop()
                applied = true
                done()
            }
        } else {
            val rule = if (s.relayed) {
                // no port for the relay: stays not applied, so no page goes online
                val r = try { SocksRelay(s.host, s.port, s.user, s.pass) } catch (_: java.io.IOException) { relay = old; return }
                relay = r
                "socks5://127.0.0.1:${r.localPort}"
            } else {
                s.rule()
            }
            // nothing goes around it: not even local addresses
            val cfg = ProxyConfig.Builder().addProxyRule(rule).build()
            c.setProxyOverride(cfg, exec) {
                old?.stop()
                applied = true
                done()
            }
        }
    }

    /**
     * Saves what the user typed ("" = no proxy); an error text for a bad one. Unless [force], the proxy is tried
     * first: it must reach Gem Space's page and its message server (any thread but the main one: it waits on the net).
     */
    fun set(text: String, force: Boolean = false): String? {
        if (!supported) return "Эта версия Android System WebView не умеет прокси. Обновите её в Google Play."
        val t = text.trim()
        val s = if (t.isEmpty()) null else parse(t).getOrElse { return it.message }
        if (s != null && !force) {
            for (host in CHECK_HOSTS) {
                check(s, host)?.let { return "$UNREACHABLE $host: $it" }
            }
        }
        spec = s
        store()
        return null
    }

    /** Pages may go online: straight if there is no proxy, else only once it is in place. */
    val ready get() = spec == null || applied

    /** «Прокси» in the settings; never the password. */
    fun note(): String {
        val s = spec
        return if (!supported) "Эта версия Android System WebView не умеет прокси. Обновите её в Google Play"
        else if (s == null) "Напрямую, без прокси"
        else "Через прокси ${s.label}${if (s.user.isEmpty()) "" else " (с логином)"}${if (applied) "" else " · включается…"}"
    }

    /** A request of the app itself for an account (a download), through the same proxy. */
    fun open(url: java.net.URL): java.net.URLConnection {
        val s = spec ?: return url.openConnection()
        val r = relay
        if (!applied || s.relayed && r == null) throw java.io.IOException("прокси ещё не включился")
        val (type, host, port) = when {
            s.relayed -> Triple(java.net.Proxy.Type.SOCKS, "127.0.0.1", r!!.localPort)
            s.scheme == "socks5" -> Triple(java.net.Proxy.Type.SOCKS, s.host, s.port)
            else -> Triple(java.net.Proxy.Type.HTTP, s.host, s.port)
        }
        if (type == java.net.Proxy.Type.HTTP && s.user.isNotEmpty()) java.net.Authenticator.setDefault(object : java.net.Authenticator() {
            override fun getPasswordAuthentication(): java.net.PasswordAuthentication? =
                if (requestorType != RequestorType.PROXY) null
                else credentialsFor(requestingHost)?.let { java.net.PasswordAuthentication(it.first, it.second.toCharArray()) }
        })
        return url.openConnection(java.net.Proxy(type, java.net.InetSocketAddress(host, port)))
    }

    /** The proxy asked for a login: the saved one, if it is this proxy. */
    fun credentialsFor(host: String?): Pair<String, String>? {
        val s = spec ?: return null
        if (s.user.isEmpty() || !host.equals(s.host, ignoreCase = true)) return null
        return s.user to s.pass
    }

    /** Opens a tunnel through the proxy to [host]:443; null = it works, else why not. */
    private fun check(s: Spec, host: String): String? = try {
        if (s.scheme == "socks5") {
            SocksRelay.check(s.host, s.port, s.user, s.pass, host, 443)
            null
        } else {
            java.net.Socket().use { sock ->
                sock.connect(java.net.InetSocketAddress(s.host, s.port), TIMEOUT_MS)
                sock.soTimeout = TIMEOUT_MS
                val auth = if (s.user.isEmpty()) "" else
                    "Proxy-Authorization: Basic " + java.util.Base64.getEncoder().encodeToString("${s.user}:${s.pass}".toByteArray()) + "\r\n"
                sock.getOutputStream().write("CONNECT $host:443 HTTP/1.1\r\nHost: $host:443\r\n$auth\r\n".toByteArray())
                val line = sock.getInputStream().bufferedReader().readLine().orEmpty()
                val code = line.split(' ').getOrNull(1)?.toIntOrNull()
                when (code) {
                    200 -> null
                    407 -> "прокси не принял логин и пароль"
                    null -> "прокси ответил непонятно"
                    else -> "прокси ответил $code"
                }
            }
        }
    } catch (e: java.net.SocketTimeoutException) {
        "нет ответа за ${TIMEOUT_MS / 1000} с"
    } catch (e: Exception) {
        e.message ?: e.javaClass.simpleName
    }

    companion object {
        const val UNREACHABLE = "Прокси не пускает к"
        /** Gem Space's page and its message server. */
        val CHECK_HOSTS = listOf("web.gemspace.com", "gemim.gemspace.com")
        private const val TIMEOUT_MS = 10_000
        @Volatile private var one: Proxy? = null
        fun of(c: Context): Proxy = one ?: synchronized(this) { one ?: Proxy(c.applicationContext).also { one = it } }

        /** socks5://логин:пароль@1.2.3.4:1080, http://1.2.3.4:3128, 1.2.3.4:1080, 1.2.3.4:1080:логин:пароль. */
        fun parse(text: String): Result<Spec> = runCatching {
            var t = text.trim()
            var scheme = "http"
            val sep = t.indexOf("://")
            if (sep >= 0) {
                scheme = when (val s = t.substring(0, sep).lowercase()) {
                    "socks5", "socks5h", "socks" -> "socks5"
                    "http" -> "http"
                    "https" -> throw IllegalArgumentException("HTTPS-прокси WebView не поддерживает: укажите http:// или socks5://")
                    else -> throw IllegalArgumentException("Не понял тип прокси «$s»: укажите http:// или socks5://")
                }
                t = t.substring(sep + 3)
            }
            t = t.trimEnd('/')
            var user = ""
            var pass = ""
            val at = t.lastIndexOf('@')
            val hostPort: String
            if (at >= 0) {
                val cred = t.substring(0, at)
                hostPort = t.substring(at + 1)
                val c = cred.indexOf(':')
                user = if (c >= 0) cred.substring(0, c) else cred
                pass = if (c >= 0) cred.substring(c + 1) else ""
            } else {
                val parts = t.split(':')
                if (parts.size == 4) {
                    user = parts[2]
                    pass = parts[3]
                    hostPort = parts[0] + ":" + parts[1]
                } else {
                    hostPort = t
                }
            }
            val c = hostPort.lastIndexOf(':')
            if (c <= 0) throw IllegalArgumentException("Укажите адрес и порт прокси, например 1.2.3.4:1080")
            val host = hostPort.substring(0, c).trim().removePrefix("[").removeSuffix("]")
            val port = hostPort.substring(c + 1).trim().toIntOrNull()?.takeIf { it in 1..65535 }
                ?: throw IllegalArgumentException("Укажите порт прокси числом от 1 до 65535")
            if (host.isEmpty() || host.any { it.isWhitespace() || it in "/?#@" }) throw IllegalArgumentException("Укажите адрес прокси, например 1.2.3.4")
            if (scheme == "socks5" && maxOf(user.toByteArray().size, pass.toByteArray().size) > 255) {
                throw IllegalArgumentException("У SOCKS5 логин и пароль не длиннее 255 знаков")
            }
            Spec(scheme, host, port, user, pass)
        }
    }
}
