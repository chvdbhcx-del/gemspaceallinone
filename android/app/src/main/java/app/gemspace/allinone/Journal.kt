package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject

/**
 * «Журнал» of «Автоответы» and «Автоповтор», the same as on Windows (desktop/src/journal.rs), on the iPhone and in
 * Hivo WA and Hivo Max: what went out by itself, to whom, and what did not. The newest entry is first.
 */
data class JournalEntry(val at: Long, val what: String, val account: String, val chat: String, val text: String) {
    val repeat get() = what.startsWith("repeat")
}

class Journal {
    val list = ArrayList<JournalEntry>()

    fun add(at: Long, what: String, account: String, chat: String, text: String) {
        list.add(0, JournalEntry(at, what, account, chat, text.replace(Regex("^\\s*[A-Z][A-Z0-9_]+\\s*:\\s*"), "").take(400)))
        while (list.size > JOURNAL_MAX) list.removeAt(list.size - 1)
    }

    /** Clears the entries of one of the two screens. */
    fun clear(repeat: Boolean) { list.removeAll { it.repeat == repeat } }

    fun forgetAccount(account: String) { list.removeAll { it.account == account } }

    fun toJson(): JSONArray = JSONArray().also { a ->
        list.forEach { a.put(JSONObject().put("at", it.at).put("what", it.what).put("account", it.account).put("chat", it.chat).put("text", it.text)) }
    }

    fun load(a: JSONArray?) {
        for (i in 0 until minOf(a?.length() ?: 0, JOURNAL_MAX)) {
            val o = a!!.optJSONObject(i) ?: continue
            if (o.optString("what") in JOURNAL_TAGS) list += JournalEntry(o.optLong("at"), o.optString("what"), o.optString("account"), o.optString("chat"), o.optString("text"))
        }
    }
}

const val JOURNAL_MAX = 200
/** the moment of a chat's handover when the user stopped the bot there: far ahead, so it never runs out */
const val AI_STOPPED = 253_402_300_799_000L

/** What an entry is called on the screen. */
val JOURNAL_TAGS = mapOf(
    "plain" to "готовый текст", "ai" to "ответил", "hand" to "передал человеку", "auto_error" to "не отправлено",
    "repeat" to "повтор отправлен", "repeat_off" to "повтор отменён", "repeat_error" to "не отправлено",
)
