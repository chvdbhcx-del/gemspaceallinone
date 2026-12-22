package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject

/** One rule of «Сортировка чатов»: its id, the name and the hint in the settings. */
enum class SortRule(val id: String, val title: String, val hint: String) {
    UNREAD("unread", "Непрочитанные — выше", "Чаты с новыми сообщениями поднимаются наверх"),
    STATUS("status", "По статусу", "В порядке ваших статусов («Срочно», «Открыт», «В работе»…), затем чаты без статуса"),
    LABELS("labels", "С метками — выше", "Чаты, у которых есть хотя бы одна метка"),
    DONE("done", "«Готово» — в конец", "Закрытые диалоги уходят вниз списка"),
}

/** «Сортировка чатов» of «Все чаты», the same as in Hivo Space for Windows (Settings.chat_sort) and the rest of the
 *  family: the rules in the user's order, each switched on or off. Off as a whole: by the time of the last message. */
class ChatSort(var enabled: Boolean = false) {
    class Item(val rule: SortRule, var on: Boolean = true)

    val rules: MutableList<Item> = SortRule.entries.map { Item(it) }.toMutableList()

    fun move(from: Int, to: Int) {
        if (from in rules.indices && to in rules.indices) rules.add(to, rules.removeAt(from))
    }

    fun json(): JSONObject = JSONObject().put("enabled", enabled)
        .put("rules", JSONArray().also { a -> rules.forEach { a.put(JSONObject().put("id", it.rule.id).put("on", it.on)) } })

    /** Known rules only, each once; a missing one is added at the end, switched on. */
    fun read(o: JSONObject?) {
        if (o == null) return
        enabled = o.optBoolean("enabled", false)
        val got = mutableListOf<Item>()
        val a = o.optJSONArray("rules") ?: JSONArray()
        for (i in 0 until a.length()) {
            val r = a.optJSONObject(i) ?: continue
            val rule = SortRule.entries.firstOrNull { it.id == r.optString("id") } ?: continue
            if (got.none { it.rule == rule }) got += Item(rule, r.optBoolean("on", true))
        }
        SortRule.entries.forEach { rule -> if (got.none { it.rule == rule }) got += Item(rule) }
        rules.clear(); rules += got
    }

    /** The chat's place by the rules that are on, compared from the first one; equal chats keep their order. */
    fun rank(unread: Boolean, status: String?, labelled: Boolean, statuses: List<String>): List<Int> =
        if (!enabled) emptyList() else rules.filter { it.on }.map {
            when (it.rule) {
                SortRule.UNREAD -> if (unread) 0 else 1
                SortRule.STATUS -> statuses.indexOf(status).let { i -> if (i < 0 || status == DONE) statuses.size else i }
                SortRule.LABELS -> if (labelled) 0 else 1
                SortRule.DONE -> if (status == DONE) 1 else 0
            }
        }

    companion object {
        const val DONE = "s-done"
        val BY_RANK = Comparator<List<Int>> { a, b -> a.indices.firstOrNull { a[it] != b[it] }?.let { a[it].compareTo(b[it]) } ?: 0 }
    }
}
