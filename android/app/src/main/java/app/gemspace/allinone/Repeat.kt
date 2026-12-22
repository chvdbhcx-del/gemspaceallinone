package app.gemspace.allinone

import org.json.JSONObject

/**
 * «Автоповтор», as on Windows (desktop/src/repeat.rs) and in Hivo WA and Hivo Max: a message nobody answered (a
 * broadcast's, or the first one typed in a personal chat) goes once more after [RepeatConfig.afterH] hours, the same text or the user's own, never at night when
 * [RepeatConfig.night] is on, at most [RepeatConfig.dailyLimit] a day per account. An answer is seen from the page's
 * notifications (a new message in that chat), so the chat is never repeated after it.
 */
data class RepeatConfig(
    var enabled: Boolean = false,
    var afterH: Int = 24,
    /** "same": the broadcast text again; "own": [text] */
    var what: String = "same",
    var text: String = REPEAT_TEXT,
    var night: Boolean = true,
    var dailyLimit: Int = 30,
    /** when it was switched on: messages sent before it are not repeated */
    var enabledAt: Long = 0,
    /** accounts it is switched off for; a new account takes part at once */
    val off: MutableSet<String> = mutableSetOf(),
) {
    fun textFor(sent: String) = if (what == "own") text.ifBlank { REPEAT_TEXT } else sent
}

const val REPEAT_TEXT = "Здравствуйте! Напомню о своём сообщении выше 🙂"
val REPEAT_AFTER = listOf(12, 24, 36, 48, 72)
const val REPEAT_NIGHT_FROM = 21 * 60
const val REPEAT_NIGHT_TO = 9 * 60
/** a chat still waiting this long after its time is given up (the phone was off, the account asleep) */
const val REPEAT_LATE_MS = 3L * 24 * 3600 * 1000
private const val REPEAT_TRACK_MAX = 2000

data class RepeatTrack(val account: String, val chat: String, val text: String, val at: Long)

/** The chats waiting for an answer, the ones done with, and today's count per account. */
class RepeatBook {
    val waiting = LinkedHashMap<String, RepeatTrack>()
    val done = LinkedHashSet<String>()
    var day = ""
    val sent = HashMap<String, Int>()

    fun sentByUs(c: RepeatConfig, account: String, chat: String, text: String, now: Long) {
        val k = repeatKey(account, chat)
        if (!c.enabled || account in c.off || now < c.enabledAt || k in done || waiting.containsKey(k) || waiting.size >= REPEAT_TRACK_MAX) return
        waiting[k] = RepeatTrack(account, chat, text, now)
    }

    /**
     * Somebody wrote in a personal chat (shared/forward.js). "first": the user's only message there waits for an answer
     * like a broadcast's. "me" and "client": no repeat any more; returns why, for the journal.
     */
    fun wrote(c: RepeatConfig, account: String, chat: String, who: String, text: String, at: Long, now: Long): String? {
        val why = when (who) {
            "first" -> { if (text.isNotEmpty() && text.length <= 4000) sentByUs(c, account, chat, text, now); return null }
            "me" -> "Вы написали сами"
            "client" -> "Клиент ответил"
            else -> return null
        }
        // a message from before ours comes with every chat that is opened
        val t = waiting[repeatKey(account, chat)] ?: return null
        if (at <= t.at) return null
        answered(account, chat)
        return why
    }

    fun answered(account: String, chat: String) {
        val k = repeatKey(account, chat)
        if (waiting.remove(k) != null) done += k
    }

    fun forgetAccount(account: String) {
        waiting.keys.removeAll { it.startsWith("$account|") }
        done.removeAll { it.startsWith("$account|") }
    }

    /** The chats whose time came, oldest first; [minute] = minutes since midnight on the phone's clock. */
    fun due(c: RepeatConfig, now: Long, minute: Int): List<RepeatTrack> {
        if (!c.enabled || (c.night && minute !in REPEAT_NIGHT_TO until REPEAT_NIGHT_FROM)) return emptyList()
        val after = c.afterH * 3600_000L
        waiting.entries.filter { now > it.value.at + after + REPEAT_LATE_MS }.map { it.key }.forEach { waiting.remove(it); done += it }
        return waiting.values.filter { it.account !in c.off && now >= it.at + after }.sortedBy { it.at }
    }

    /** Counts one repeat of [account] today; false when the day's limit is used up. */
    fun take(account: String, today: String, limit: Int): Boolean {
        if (day != today) { day = today; sent.clear() }
        val n = sent[account] ?: 0
        if (n >= limit) return false
        sent[account] = n + 1
        return true
    }

    /** The chat was repeated (or cannot be): it is done with. */
    fun finish(account: String, chat: String) {
        val k = repeatKey(account, chat)
        waiting.remove(k)
        done += k
    }

    /** A repeat that surely did not go waits again, and the day's limit gets it back; not for an account removed meanwhile. */
    fun putBack(t: RepeatTrack, today: String) {
        val k = repeatKey(t.account, t.chat)
        if (!done.remove(k)) return
        if (day == today) sent[t.account]?.let { sent[t.account] = (it - 1).coerceAtLeast(0) }
        waiting[k] = t
    }

    fun toJson(): JSONObject = JSONObject()
        .put("waiting", JSONObject().also { o ->
            waiting.forEach { (k, t) -> o.put(k, JSONObject().put("account", t.account).put("chat", t.chat).put("text", t.text).put("at", t.at)) }
        })
        .put("done", org.json.JSONArray(done.toList().takeLast(REPEAT_TRACK_MAX)))
        .put("day", day)
        .put("sent", JSONObject(sent as Map<*, *>))

    fun load(o: JSONObject) {
        o.optJSONObject("waiting")?.let { w ->
            w.keys().forEach { k ->
                val t = w.optJSONObject(k) ?: return@forEach
                waiting[k] = RepeatTrack(t.optString("account"), t.optString("chat"), t.optString("text"), t.optLong("at"))
            }
        }
        o.optJSONArray("done")?.let { a -> for (i in 0 until a.length()) done += a.optString(i) }
        day = o.optString("day")
        o.optJSONObject("sent")?.let { s -> s.keys().forEach { k -> sent[k] = s.optInt(k) } }
    }
}

fun repeatKey(account: String, chat: String) = "$account|$chat"

/** The pause of an account after a repeat that could not go. */
const val REPEAT_RETRY_MS = 10 * 60_000L

/** What a send in the background counts as when its page never answered. */
const val NO_ANSWER = "Страница не ответила"

/** After this answer of the page the message may have gone out all the same: it is counted and never sent again. */
fun mayHaveGone(error: String) = error.startsWith("TIMEOUT") || error.startsWith("GONE") || error == NO_ANSWER

/** Whether trying the same message later can help: not in a chat that cannot be written to or whose name two chats have. */
fun worthRetry(error: String) = !mayHaveGone(error) &&
    listOf("E_DUP", "E_ANSWERED", "Два чата с именем", "Нельзя писать", "Чат не найден").none { error.startsWith(it) }
