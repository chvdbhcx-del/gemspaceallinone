package app.gemspace.allinone

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class Account(
    val id: String,
    var name: String,
    var color: Int,
    var pinned: Boolean = false,
    /** the account's own Gem Space picture for its tile (shared/chats.js): a small JPEG data URL or an https
     *  address; empty shows the initials. Kept so a sleeping account still shows it. */
    var avatar: String = "",
)

data class Settings(
    var notifications: Boolean = true,
    var notifyPreview: Boolean = true,
    var keepAlive: Boolean = true,
    var sleepEnabled: Boolean = true,
    var maxAwake: Int = 4,
    /** Gem Space text size in percent (WebView textZoom), 80..150 */
    var uiScale: Int = 100,
    /** broadcasts (рассылка): messages one account may send in a day, random pause in seconds, warning read */
    var bcLimit: Int = 50,
    var bcPauseMin: Int = 25,
    var bcPauseMax: Int = 70,
    var bcWarned: Boolean = false,
) {
    fun clampBroadcast() {
        bcLimit = bcLimit.coerceIn(1, BC_LIMIT_MAX)
        bcPauseMin = bcPauseMin.coerceIn(BC_PAUSE_FLOOR, 600)
        bcPauseMax = bcPauseMax.coerceIn(bcPauseMin, 900)
    }
}

/** Ban safety for broadcasts and forwards alike, the same as on Windows (store.rs). */
const val BC_LIMIT_MAX = 150
const val BC_PAUSE_FLOOR = 20
/** at most this many messages from one account in any hour */
const val BC_HOUR_MAX = 30
/** after every BC_BREAK_EVERY messages of a run, a break of BC_BREAK_MIN..BC_BREAK_MAX seconds */
const val BC_BREAK_EVERY = 10
const val BC_BREAK_MIN = 180
const val BC_BREAK_MAX = 360

/** How long (ms) an account that sent at [times] must wait at [now] for its hourly limit; 0: it may send now. */
fun hourWait(times: List<Long>, now: Long, max: Int = BC_HOUR_MAX): Long {
    val recent = times.filter { now - it < 3_600_000L }.sorted()
    if (recent.size < max) return 0
    return (recent[recent.size - max] + 3_600_000L - now).coerceAtLeast(1)
}

/** What a page may set as its account's picture: a JPEG/PNG/WebP data URL up to 60 KB or an https address up
 *  to 1000 characters, the same as on Windows (store.rs); anything else means no picture. */
fun cleanAvatar(v: String): String {
    val s = v.trim()
    val data = listOf("data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,").firstOrNull { s.startsWith(it) }
    if (data != null) {
        val body = s.substring(data.length)
        return if (s.length <= 60_000 && body.isNotEmpty() && body.all { it.isLetterOrDigit() && it.code < 128 || it == '+' || it == '/' || it == '=' }) s else ""
    }
    if (s.length <= 1000 && Regex("^https://[A-Za-z0-9.-]+(:\\d+)?(/[^\\s\"'<>\\\\]*)?$").matches(s)) return s
    return ""
}

/** Accounts and settings, kept as one JSON string in SharedPreferences. */
class Store(context: Context) {
    private val prefs = context.getSharedPreferences("gemspace", Context.MODE_PRIVATE)

    val accounts = mutableListOf<Account>()
    var active: String? = null
    val settings = Settings()
    val labels = mutableListOf<Label>()
    /** "<account id>|<chat name>" -> label ids */
    val chatLabels = mutableMapOf<String, MutableList<String>>()
    /** broadcast messages sent today per account (the daily limit); sentDay is "YYYY-MM-DD" */
    var sentDay = ""
    val sent = mutableMapOf<String, Int>()
    /** when each account sent its broadcast and forwarded messages of the last hour (the hourly limit), kept
     *  so that restarting the app does not reset it */
    val sentAt = mutableMapOf<String, MutableList<Long>>()
    /** notes, statuses, reminders and templates (Crm.kt) */
    val meta = ChatMeta()

    init {
        load()
        if (prefs.getString("state", null) == null) meta.statuses += ChatMeta.defaultStatuses()
    }

    private fun load() {
        val raw = prefs.getString("state", null) ?: return
        try {
            val o = JSONObject(raw)
            val arr = o.optJSONArray("accounts") ?: JSONArray()
            for (i in 0 until arr.length()) {
                val a = arr.getJSONObject(i)
                accounts += Account(a.getString("id"), a.getString("name"), a.getInt("color"), a.optBoolean("pinned"), cleanAvatar(a.optString("avatar")))
            }
            active = o.optString("active").ifEmpty { null }
            o.optJSONObject("settings")?.let { s ->
                settings.notifications = s.optBoolean("notifications", true)
                settings.notifyPreview = s.optBoolean("notifyPreview", true)
                settings.keepAlive = s.optBoolean("keepAlive", true)
                settings.sleepEnabled = s.optBoolean("sleepEnabled", true)
                settings.maxAwake = s.optInt("maxAwake", 4).coerceIn(1, 30)
                settings.uiScale = s.optInt("uiScale", 100).coerceIn(80, 150)
                settings.bcLimit = s.optInt("bcLimit", 50)
                settings.bcPauseMin = s.optInt("bcPauseMin", 25)
                settings.bcPauseMax = s.optInt("bcPauseMax", 70)
                settings.bcWarned = s.optBoolean("bcWarned", false)
                settings.clampBroadcast()
            }
            sentDay = o.optString("sentDay")
            o.optJSONObject("sent")?.let { m -> m.keys().forEach { k -> sent[k] = m.optInt(k) } }
            val now = System.currentTimeMillis()
            o.optJSONObject("sentAt")?.let { m ->
                m.keys().forEach { k ->
                    val a = m.optJSONArray(k) ?: return@forEach
                    val t = (0 until a.length()).map { a.optLong(it) }.filter { now - it in 0 until 3_600_000L }
                    if (t.isNotEmpty()) sentAt[k] = t.toMutableList()
                }
            }
        } catch (e: Exception) {
            accounts.clear()
        }
        // labels are optional: a broken entry loses the labels, never the accounts
        try {
            val o = JSONObject(raw)
            o.optJSONArray("labels")?.let { ls ->
                for (i in 0 until ls.length()) {
                    val l = ls.getJSONObject(i)
                    labels += Label(l.getString("id"), l.getString("name"), l.getInt("color"))
                }
            }
            o.optJSONObject("chatLabels")?.let { m ->
                m.keys().forEach { k ->
                    val v = m.getJSONArray(k)
                    chatLabels[k] = MutableList(v.length()) { v.getString(it) }
                }
            }
        } catch (e: Exception) {
            labels.clear(); chatLabels.clear()
        }
        // the same: a broken entry loses these, never the accounts
        try {
            meta.read(JSONObject(raw), merge = false)
        } catch (e: Exception) {
            meta.read(JSONObject(), merge = false)
        }
    }

    fun save() {
        val arr = JSONArray()
        accounts.forEach {
            arr.put(JSONObject().put("id", it.id).put("name", it.name).put("color", it.color).put("pinned", it.pinned)
                .apply { if (it.avatar.isNotEmpty()) put("avatar", it.avatar) })
        }
        val s = JSONObject()
            .put("notifications", settings.notifications)
            .put("notifyPreview", settings.notifyPreview)
            .put("keepAlive", settings.keepAlive)
            .put("sleepEnabled", settings.sleepEnabled)
            .put("maxAwake", settings.maxAwake)
            .put("uiScale", settings.uiScale)
            .put("bcLimit", settings.bcLimit)
            .put("bcPauseMin", settings.bcPauseMin)
            .put("bcPauseMax", settings.bcPauseMax)
            .put("bcWarned", settings.bcWarned)
        val ls = JSONArray()
        labels.forEach { ls.put(JSONObject().put("id", it.id).put("name", it.name).put("color", it.color)) }
        val map = JSONObject()
        chatLabels.forEach { (k, v) -> map.put(k, JSONArray(v)) }
        val o = JSONObject().put("accounts", arr).put("active", active ?: "").put("settings", s)
            .put("labels", ls).put("chatLabels", map)
            .put("sentDay", sentDay).put("sent", JSONObject(sent as Map<*, *>))
        val now = System.currentTimeMillis()
        val at = JSONObject()
        sentAt.forEach { (k, v) -> v.filter { now - it < 3_600_000L }.takeIf { it.isNotEmpty() }?.let { at.put(k, JSONArray(it)) } }
        o.put("sentAt", at)
        meta.write(o)
        prefs.edit().putString("state", o.toString()).apply()
    }

    /** Broadcast messages [id] sent today; a new day starts from zero. */
    fun sentToday(id: String): Int {
        val today = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date())
        if (sentDay != today) { sentDay = today; sent.clear() }
        return sent[id] ?: 0
    }

    fun find(id: String?): Account? = accounts.firstOrNull { it.id == id }

    fun newId(): String = "a" + System.currentTimeMillis().toString(36) + (0..99).random()

    companion object {
        val COLORS = intArrayOf(
            0xFF3AA0FF.toInt(), 0xFF26A69A.toInt(), 0xFF7E57C2.toInt(), 0xFFEF5350.toInt(),
            0xFFFFA726.toInt(), 0xFF66BB6A.toInt(), 0xFFEC407A.toInt(), 0xFF8D6E63.toInt(),
        )

        /** Unread count from the page title: "(3) Gem Space", "3 · Gem Space". */
        fun unreadFromTitle(title: String?): Int {
            val t = title?.trimStart() ?: return 0
            if (t.startsWith("(")) return t.drop(1).takeWhile { it.isDigit() }.toIntOrNull() ?: 0
            val d = t.takeWhile { it.isDigit() }
            if (d.isEmpty()) return 0
            val after = t.getOrNull(d.length)
            return if (after == ' ' || after == '·' || after == '|' || after == '-') d.toIntOrNull() ?: 0 else 0
        }

        fun initials(name: String): String {
            val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
            if (parts.isEmpty()) return "?"
            return (parts[0].take(1) + (parts.getOrNull(1)?.take(1) ?: "")).uppercase()
        }
    }
}
