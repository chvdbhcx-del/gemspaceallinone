package app.gemspace.allinone

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class Account(
    val id: String,
    var name: String,
    var color: Int,
    var pinned: Boolean = false,
    /** the account's own Gem Space picture for its tile (shared/chats.js): a small JPEG data URL (never an https
     *  address, it would bypass the proxy); empty shows the initials. Kept so a sleeping account still shows it. */
    var avatar: String = "",
    /** «Только личные сообщения»: its badge and notifications count personal chats only, no groups or channels */
    var personalOnly: Boolean = false,
    /** its own phone number, digits only, and its name in Gem Space, as other people see it ([name] is the user's own
     *  caption and never goes there); empty: not known yet (shared/chats.js) */
    var phone: String = "",
    var gemName: String = "",
) {
    /** Takes what its page told; no number or no name leaves the old one. True: something changed. */
    fun setOwn(newName: String, newPhone: String): Boolean {
        val before = gemName to phone
        cleanOwnName(newName).takeIf { it.isNotEmpty() }?.let { gemName = it }
        cleanPhone(newPhone).takeIf { it.isNotEmpty() }?.let { phone = it }
        return before != gemName to phone
    }

    /** «+7 999 000-10-01», as in the list of accounts of every Hivo app; empty: not known yet. */
    fun phoneText(): String = if (phone.isEmpty()) "" else
        "+" + phone.replace(Regex("^7(\\d{3})(\\d{3})(\\d\\d)(\\d\\d)$"), "7 $1 $2-$3-$4")
}

fun cleanPhone(s: String): String = s.takeIf { it.length in 8..15 && it.all { c -> c in '0'..'9' } }.orEmpty()

fun cleanOwnName(s: String): String =
    s.trim().takeIf { it.codePointCount(0, it.length) <= 64 && it.none(Char::isISOControl) }.orEmpty()

data class Settings(
    var notifications: Boolean = true,
    /** «Тихие часы»: no notifications of new messages from [quietFrom] till [quietTo] by the phone's clock */
    var quiet: Boolean = false,
    var quietFrom: String = "22:00",
    var quietTo: String = "08:00",
    var notifyPreview: Boolean = true,
    var keepAlive: Boolean = true,
    var sleepEnabled: Boolean = true,
    var maxAwake: Int = 4,
    /** «Проверять спящие»: sleeping accounts are woken in turns for a short check (MainActivity patrol) */
    var patrol: Boolean = true,
    /** "auto" (patrolPlan by the number of sleeping accounts) or "custom" (the three values below) */
    var patrolPace: String = "auto",
    /** custom pace: minutes between two checks of one account, accounts awake for a check at once, seconds a check lasts at most */
    var patrolEvery: Int = 8,
    var patrolSlots: Int = 1,
    var patrolVisit: Int = 25,
    /** Gem Space text size in percent (WebView textZoom), 80..150 */
    var uiScale: Int = 100,
    /** broadcasts (рассылка): messages one account may send in a day, random pause in seconds, warning read */
    var bcLimit: Int = 50,
    var bcPauseMin: Int = 25,
    var bcPauseMax: Int = 70,
    var bcWarned: Boolean = false,
    /** the Hivo family buttons in the account bar, each one can be hidden in the settings */
    var showInbox: Boolean = true,
    var showBcast: Boolean = true,
    var showAuto: Boolean = true,
    var showRepeat: Boolean = true,
    /** «Сортировка чатов» of «Все чаты» */
    val chatSort: ChatSort = ChatSort(),
) {
    /** A new message raises a notification at [minute] (since midnight): they are on and it is not «Тихие часы». */
    fun notifiesAt(minute: Int): Boolean {
        if (!notifications || !quiet) return notifications
        return nightKey(parseHm(quietFrom) ?: return true, parseHm(quietTo) ?: return true, minute.toLong()) == null
    }

    /** «Тихие часы» from the saved settings or a backup; a value that is no time leaves the old one. */
    fun readQuiet(o: org.json.JSONObject) {
        quiet = o.optBoolean("quiet", quiet)
        parseHm(o.optString("quiet_from"))?.let { quietFrom = hm(it) }
        parseHm(o.optString("quiet_to"))?.let { quietTo = hm(it) }
    }

    fun clampPatrol() {
        if (patrolPace != "custom") patrolPace = "auto"
        patrolEvery = patrolEvery.coerceIn(1, 60)
        patrolSlots = patrolSlots.coerceIn(1, 4)
        patrolVisit = patrolVisit.coerceIn(10, 120)
    }

    fun clampBroadcast() {
        bcLimit = bcLimit.coerceIn(1, BC_LIMIT_MAX)
        bcPauseMin = bcPauseMin.coerceIn(BC_PAUSE_FLOOR, 600)
        bcPauseMax = bcPauseMax.coerceIn(bcPauseMin, 900)
    }
}

/** What the check of sleeping accounts does: accounts awake for a check at once, how long a check lasts at most,
 *  and the pause before an account is checked again. */
data class PatrolPlan(val slots: Int, val visitSec: Int, val againMin: Int)

/** «Авто» on a phone: like Windows (store.rs patrol_plan) but half as often, for the battery: one account at a
 *  time, two from 25 sleeping ones on, one while the phone is short of memory; each checked about every 8 minutes. */
fun patrolPlan(s: Settings, asleep: Int, lowMemory: Boolean): PatrolPlan {
    if (s.patrolPace == "custom") return PatrolPlan(s.patrolSlots.coerceIn(1, 4), s.patrolVisit.coerceIn(10, 120), s.patrolEvery.coerceIn(1, 60))
    val slots = if (asleep >= 25 && !lowMemory) 2 else 1
    return PatrolPlan(slots, 25, 8)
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

/** The broadcast message's page went away while sending (put to sleep, removed, reloaded or signed out): it may
 *  have gone out, so it counts toward the limits. The same words as Windows (lib.rs GONE). */
const val BC_GONE = "GONE: Аккаунт закрылся или вышел во время отправки, сообщение могло уйти"
/** From this many such answers of one account on, its other chats of the broadcast are skipped. */
const val BC_DOWN_AFTER = 2

/** The account, not the chat, is the trouble (signed out of Gem Space, removed, closed while sending, its page did
 *  not load or answer): the chat is skipped and is not one of the "three errors in a row", so one account going
 *  away does not stop the broadcast for the others. The same list as the Windows rail (broadcast.js). */
fun bcAccountTrouble(error: String): Boolean =
    error.startsWith("GONE") || listOf("Этого чата нет в списке аккаунта", "Чат не найден в списке", "Аккаунт не загружен",
        "не на Gem Space", "не загрузилась", "Страница не ответила", "Аккаунт удалён").any { error.contains(it) }

/** What a page may set as its account's picture: a JPEG/PNG/WebP data URL up to 60 KB, the same as on Windows
 *  (store.rs); anything else, an https address too (it would be fetched past the page), means no picture. */
fun cleanAvatar(v: String): String {
    val s = v.trim()
    val data = listOf("data:image/jpeg;base64,", "data:image/png;base64,", "data:image/webp;base64,").firstOrNull { s.startsWith(it) } ?: return ""
    val body = s.substring(data.length)
    return if (s.length <= 60_000 && body.isNotEmpty() && body.all { it.isLetterOrDigit() && it.code < 128 || it == '+' || it == '/' || it == '=' }) s else ""
}

/**
 * Which awake accounts go to sleep for the limit of [limit] awake ones: [awake] is least recently used first,
 * [keep] marks the ones that never sleep now (open, "Не усыплять", busy). They count towards the limit.
 */
fun sleepVictims(awake: List<String>, limit: Int, keep: (String) -> Boolean): List<String> {
    val sleepable = awake.filter { !keep(it) }
    val extra = sleepable.size - (limit - (awake.size - sleepable.size)).coerceAtLeast(0)
    return sleepable.take(extra.coerceAtLeast(0))
}

/** Dark or white text on [color] (ARGB), whichever reads better: the same rule as the Windows rail (inkOn in app.js). */
fun inkOn(color: Int): Int {
    fun lin(c: Int): Double { val v = c / 255.0; return if (v <= 0.03928) v / 12.92 else Math.pow((v + 0.055) / 1.055, 2.4) }
    val l = 0.2126 * lin(color shr 16 and 0xFF) + 0.7152 * lin(color shr 8 and 0xFF) + 0.0722 * lin(color and 0xFF)
    return if (l > 0.2) INK_DARK else INK_WHITE
}

const val INK_DARK = 0xFF18181B.toInt()
const val INK_WHITE = 0xFFFFFFFF.toInt()

/** Accounts and settings, kept as one JSON string in SharedPreferences. */
class Store(context: Context?) {
    /** null in unit tests: [load] is then fed by hand and [save] writes nowhere */
    private val prefs = context?.getSharedPreferences("gemspace", Context.MODE_PRIVATE)

    val accounts = mutableListOf<Account>()
    var active: String? = null
    val settings = Settings()
    val labels = mutableListOf<Label>()
    /** "<account id>|<chat name>" -> label ids */
    val chatLabels = mutableMapOf<String, MutableList<String>>()
    /** «Группы аккаунтов» (Groups.kt) */
    val groups = Groups()
    /** broadcast messages sent today per account (the daily limit); sentDay is "YYYY-MM-DD" */
    var sentDay = ""
    val sent = mutableMapOf<String, Int>()
    /** when each account sent its broadcast and forwarded messages of the last hour (the hourly limit), kept
     *  so that restarting the app does not reset it */
    val sentAt = mutableMapOf<String, MutableList<Long>>()
    /** notes, statuses, reminders and templates (Crm.kt) */
    val meta = ChatMeta()
    /** «Автоответ в нерабочее время» (Night.kt) and the chats it answered: "<account>|<chat>" → the night */
    val night = NightConfig()
    val nightDone = mutableMapOf<String, Long>()
    /** «Ответы ИИ» (AiReply.kt); the API key sealed by the Android keystore (Secret), so it is no use off this phone */
    val ai = AiConfig()
    var aiKey = ""
    /** chats the AI handed to a person: "<account>|<chat>" → when */
    val aiHandoff = mutableMapOf<String, Long>()
    /** «Автоповтор» (Repeat.kt) */
    val repeat = RepeatConfig()
    val repeatBook = RepeatBook()
    /** «Журнал» of both (Journal.kt), and the AI's answers of [aiSentDay] per account */
    val journal = Journal()
    var aiSentDay = ""
    val aiSent = mutableMapOf<String, Int>()
    /** the broadcast as it was after its last message (MainActivity.bcPersist), "" for none: one cut short by the
     *  app ending comes back stopped, its chats not yet sent ready to start again */
    var broadcast = ""
    /** «По номерам» (Numbers.kt) */
    val numbers = Numbers()

    init {
        val raw = prefs?.getString("state", null)
        if (raw == null) meta.statuses += ChatMeta.defaultStatuses()
        // a part that could not be read is lost from the next save: the text as it was stays in "state.bad"
        else if (!load(raw)) prefs?.edit()?.putString("state.bad", raw)?.apply()
    }

    /** Reads a saved state; each account and each part separately, so one broken entry loses only itself.
     *  Returns false when anything was skipped. */
    fun load(raw: String): Boolean {
        val o = try { JSONObject(raw) } catch (e: Exception) { meta.read(JSONObject(), merge = false); return false }
        var ok = true
        val arr = o.optJSONArray("accounts") ?: JSONArray()
        for (i in 0 until arr.length()) {
            try {
                val a = arr.getJSONObject(i)
                val id = a.getString("id")
                if (id.isEmpty() || accounts.any { it.id == id }) { ok = false; continue }
                accounts += Account(id, a.getString("name"), a.getInt("color"), a.optBoolean("pinned"), cleanAvatar(a.optString("avatar")), a.optBoolean("personal_only"),
                    cleanPhone(a.optString("phone")), cleanOwnName(a.optString("gem_name")))
            } catch (e: Exception) {
                ok = false
            }
        }
        active = o.optString("active").ifEmpty { null }
        groups.read(o.optJSONObject("groups"), accounts.map { it.id }.toSet())
        try {
            o.optJSONObject("settings")?.let { s ->
                settings.notifications = s.optBoolean("notifications", true)
                settings.notifyPreview = s.optBoolean("notifyPreview", true)
                settings.keepAlive = s.optBoolean("keepAlive", true)
                settings.sleepEnabled = s.optBoolean("sleepEnabled", true)
                settings.maxAwake = s.optInt("maxAwake", 4).coerceIn(1, 30)
                settings.patrol = s.optBoolean("patrol", true)
                settings.patrolPace = s.optString("patrolPace", "auto")
                settings.patrolEvery = s.optInt("patrolEvery", 8)
                settings.patrolSlots = s.optInt("patrolSlots", 1)
                settings.patrolVisit = s.optInt("patrolVisit", 25)
                settings.uiScale = s.optInt("uiScale", 100).coerceIn(80, 150)
                settings.bcLimit = s.optInt("bcLimit", 50)
                settings.bcPauseMin = s.optInt("bcPauseMin", 25)
                settings.bcPauseMax = s.optInt("bcPauseMax", 70)
                settings.bcWarned = s.optBoolean("bcWarned", false)
                settings.showInbox = s.optBoolean("showInbox", true)
                settings.showBcast = s.optBoolean("showBcast", true)
                settings.showAuto = s.optBoolean("showAuto", true)
                settings.showRepeat = s.optBoolean("showRepeat", true)
                settings.readQuiet(s)
                settings.chatSort.read(s.optJSONObject("chat_sort"))
            }
        } catch (e: Exception) {
            ok = false
        }
        settings.clampBroadcast()
        settings.clampPatrol()
        o.optJSONObject("night")?.let { n ->
            night.enabled = n.optBoolean("enabled")
            night.from = n.optString("from", "19:00").takeIf { parseHm(it) != null } ?: "19:00"
            night.to = n.optString("to", "09:00").takeIf { parseHm(it) != null } ?: "09:00"
            night.awayMin = n.optInt("awayMin", 10).takeIf { it in NIGHT_AWAY } ?: 10
            night.text = n.optString("text", NIGHT_TEXT).take(1000)
            readOff(n, night.off)
            n.optJSONObject("texts")?.let { m -> m.keys().forEach { k -> night.texts[k] = m.optString(k).take(1000) } }
        }
        o.optJSONObject("nightDone")?.let { m -> m.keys().forEach { k -> nightDone[k] = m.optLong(k) } }
        o.optJSONObject("ai")?.let { a ->
            ai.enabled = a.optBoolean("enabled")
            ai.provider = Ai.Provider.of(a.optString("provider"))?.id ?: Ai.Provider.GEMINI.id
            ai.baseUrl = a.optString("baseUrl").take(300)
            ai.model = a.optString("model").take(200)
            ai.persona = a.optString("persona").take(4000)
            ai.knowledge = a.optString("knowledge").take(20000)
            ai.handoffText = a.optString("handoffText", Ai.HANDOFF_TEXT).take(1000)
            ai.awayMin = a.optInt("awayMin", 0).takeIf { it in AI_AWAY } ?: 0
            ai.pauseS = a.optInt("pauseS", 5).takeIf { it in AI_PAUSES } ?: 5
            ai.dailyLimit = a.optInt("dailyLimit", 100).coerceIn(1, 1000)
            readOff(a, ai.off)
        }
        aiKey = o.optString("aiKey")
        aiSentDay = o.optString("aiSentDay")
        o.optJSONObject("aiSent")?.let { m -> m.keys().forEach { k -> aiSent[k] = m.optInt(k) } }
        journal.load(o.optJSONArray("journal"))
        o.optJSONObject("aiHandoff")?.let { m -> m.keys().forEach { k -> aiHandoff[k] = m.optLong(k) } }
        o.optJSONObject("repeat")?.let { r ->
            repeat.enabled = r.optBoolean("enabled")
            repeat.afterH = r.optInt("afterH", 24).takeIf { it in REPEAT_AFTER } ?: 24
            repeat.what = if (r.optString("what") == "own") "own" else "same"
            repeat.text = r.optString("text", REPEAT_TEXT).take(1000).ifBlank { REPEAT_TEXT }
            repeat.night = r.optBoolean("night", true)
            repeat.dailyLimit = r.optInt("dailyLimit", 30).coerceIn(1, 150)
            repeat.enabledAt = r.optLong("enabledAt")
            readOff(r, repeat.off)
        }
        o.optJSONObject("repeatBook")?.let { runCatching { repeatBook.load(it) } }
        broadcast = o.optString("broadcast").take(2_000_000)
        o.optJSONObject("numbers")?.let { runCatching { numbers.load(it) } }
        try {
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
            ok = false
        }
        // labels are optional: a broken entry loses the labels, never the accounts
        try {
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
            labels.clear(); chatLabels.clear(); ok = false
        }
        // the same: a broken entry loses these, never the accounts
        try {
            meta.read(o, merge = false)
        } catch (e: Exception) {
            meta.read(JSONObject(), merge = false); ok = false
        }
        return ok
    }

    /** The accounts one of «Автоответы» is switched off for. */
    private fun readOff(o: JSONObject, into: MutableSet<String>) {
        o.optJSONArray("off")?.let { a -> for (i in 0 until a.length()) into += a.optString(i) }
    }

    fun save() {
        val arr = JSONArray()
        accounts.forEach {
            arr.put(JSONObject().put("id", it.id).put("name", it.name).put("color", it.color).put("pinned", it.pinned)
                .put("personal_only", it.personalOnly)
                .apply {
                    if (it.avatar.isNotEmpty()) put("avatar", it.avatar)
                    if (it.phone.isNotEmpty()) put("phone", it.phone)
                    if (it.gemName.isNotEmpty()) put("gem_name", it.gemName)
                })
        }
        val s = JSONObject()
            .put("notifications", settings.notifications)
            .put("notifyPreview", settings.notifyPreview)
            .put("keepAlive", settings.keepAlive)
            .put("sleepEnabled", settings.sleepEnabled)
            .put("maxAwake", settings.maxAwake)
            .put("patrol", settings.patrol)
            .put("patrolPace", settings.patrolPace)
            .put("patrolEvery", settings.patrolEvery)
            .put("patrolSlots", settings.patrolSlots)
            .put("patrolVisit", settings.patrolVisit)
            .put("uiScale", settings.uiScale)
            .put("bcLimit", settings.bcLimit)
            .put("bcPauseMin", settings.bcPauseMin)
            .put("bcPauseMax", settings.bcPauseMax)
            .put("bcWarned", settings.bcWarned)
            .put("showInbox", settings.showInbox)
            .put("showBcast", settings.showBcast)
            .put("showAuto", settings.showAuto)
            .put("showRepeat", settings.showRepeat)
            .put("quiet", settings.quiet).put("quiet_from", settings.quietFrom).put("quiet_to", settings.quietTo)
            .put("chat_sort", settings.chatSort.json())
        val ls = JSONArray()
        labels.forEach { ls.put(JSONObject().put("id", it.id).put("name", it.name).put("color", it.color)) }
        val map = JSONObject()
        chatLabels.forEach { (k, v) -> map.put(k, JSONArray(v)) }
        val o = JSONObject().put("accounts", arr).put("active", active ?: "").put("settings", s)
            .put("labels", ls).put("chatLabels", map).put("groups", groups.json())
            .put("sentDay", sentDay).put("sent", JSONObject(sent as Map<*, *>))
        val now = System.currentTimeMillis()
        val at = JSONObject()
        sentAt.forEach { (k, v) -> v.filter { now - it < 3_600_000L }.takeIf { it.isNotEmpty() }?.let { at.put(k, JSONArray(it)) } }
        o.put("sentAt", at)
        o.put("night", JSONObject().put("enabled", night.enabled).put("from", night.from).put("to", night.to)
            .put("awayMin", night.awayMin).put("text", night.text).put("texts", JSONObject(night.texts as Map<*, *>)).put("off", JSONArray(night.off)))
        o.put("nightDone", JSONObject(nightDone as Map<*, *>))
        o.put("ai", JSONObject().put("enabled", ai.enabled).put("provider", ai.provider).put("baseUrl", ai.baseUrl)
            .put("model", ai.model).put("persona", ai.persona).put("knowledge", ai.knowledge)
            .put("handoffText", ai.handoffText).put("awayMin", ai.awayMin)
            .put("pauseS", ai.pauseS).put("dailyLimit", ai.dailyLimit).put("off", JSONArray(ai.off)))
        o.put("aiKey", aiKey)
        o.put("aiSentDay", aiSentDay).put("aiSent", JSONObject(aiSent as Map<*, *>)).put("journal", journal.toJson())
        aiHandoff.entries.removeAll { now - it.value > AI_HANDOFF_MS }
        o.put("aiHandoff", JSONObject(aiHandoff as Map<*, *>))
        o.put("repeat", JSONObject().put("enabled", repeat.enabled).put("afterH", repeat.afterH).put("what", repeat.what)
            .put("text", repeat.text).put("night", repeat.night).put("dailyLimit", repeat.dailyLimit).put("enabledAt", repeat.enabledAt).put("off", JSONArray(repeat.off)))
        o.put("repeatBook", repeatBook.toJson())
        if (broadcast.isNotEmpty()) o.put("broadcast", broadcast)
        if (numbers.list.isNotEmpty() || numbers.sent.isNotEmpty()) o.put("numbers", numbers.toJson())
        meta.write(o)
        prefs?.edit()?.putString("state", o.toString())?.apply()
    }

    /** Broadcast messages [id] sent today; a new day starts from zero. */
    fun sentToday(id: String): Int {
        val today = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date())
        if (sentDay != today) { sentDay = today; sent.clear() }
        return sent[id] ?: 0
    }

    /** The AI's answers in [id] today; a new day starts from zero. */
    fun aiSentToday(id: String): Int {
        val today = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date())
        if (aiSentDay != today) { aiSentDay = today; aiSent.clear() }
        return aiSent[id] ?: 0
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
