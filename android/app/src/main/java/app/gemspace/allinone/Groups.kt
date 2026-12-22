package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject

/** One group of accounts (desktop/src/groups.rs, the same fields and rules). */
class Group(
    val id: String,
    var name: String,
    var color: Int,
    val accounts: MutableList<String> = mutableListOf(),
    /** off: no notifications of new messages from its accounts */
    var notify: Boolean = true,
    /** its own quiet hours in place of the common ones */
    var quiet: Boolean = false,
    var quietFrom: String = "22:00",
    var quietTo: String = "08:00",
) {
    fun json(): JSONObject = JSONObject().put("id", id).put("name", name).put("color", Backup.hex(color))
        .put("accounts", JSONArray(accounts.toList())).put("notify", notify)
        .put("quiet", quiet).put("quiet_from", quietFrom).put("quiet_to", quietTo)
}

/**
 * «Группы аккаунтов», as on Windows, in Hivo WA, Hivo Max and Hivogram: named sets of accounts. The one picked on
 * the strip leaves only its accounts there and in «Все чаты» and «Входящие». A group may keep its notifications off
 * or have quiet hours of its own. An account is in one group at most; the others go on working as before.
 */
class Groups {
    val list = mutableListOf<Group>()
    /** the group the strip shows, "" = every account */
    var current = ""

    /** The picked group while it is there. */
    val shown get() = list.firstOrNull { it.id == current }

    fun shows(account: String) = shown?.accounts?.contains(account) ?: true

    fun of(account: String) = list.firstOrNull { account in it.accounts }

    /** Moves the account into the group [id], out of any other ("" = into none). */
    fun put(account: String, id: String) {
        for (g in list) {
            g.accounts.remove(account)
            if (g.id == id) g.accounts.add(account)
        }
    }

    /** An account is opened: the strip must show it, so a group without it gives way to «Все». */
    fun reveal(account: String) {
        if (!shows(account)) current = ""
    }

    fun remove(g: Group) {
        list.remove(g)
        if (shown == null) current = ""
    }

    /** Takes the saved state or a backup, cleaned; [ids]: accounts that got other ids here. */
    fun read(o: JSONObject?, known: Set<String>, ids: Map<String, String> = emptyMap()) {
        if (o == null) return
        val groups = o.optJSONArray("list") ?: return
        list.clear()
        val taken = HashSet<String>()
        for (i in 0 until groups.length()) {
            if (list.size >= MAX) break
            val g = groups.optJSONObject(i) ?: continue
            val id = g.optString("id")
            if (!ID.matches(id) || list.any { it.id == id }) continue
            val arr = g.optJSONArray("accounts") ?: JSONArray()
            list += Group(
                id = id,
                name = g.optString("name").trim().take(NAME_MAX).ifEmpty { "Группа ${list.size + 1}" },
                color = Backup.color(g.optString("color")) ?: Store.COLORS[list.size % Store.COLORS.size],
                accounts = (0 until arr.length()).map { arr.optString(it) }.map { ids[it] ?: it }
                    .filter { it in known && taken.add(it) }.toMutableList(),
                notify = g.optBoolean("notify", true),
                quiet = g.optBoolean("quiet"),
                quietFrom = hm(parseHm(g.optString("quiet_from")) ?: (22 * 60)),
                quietTo = hm(parseHm(g.optString("quiet_to")) ?: (8 * 60)),
            )
        }
        current = o.optString("current")
        if (shown == null) current = ""
    }

    fun json(): JSONObject = JSONObject().put("current", current)
        .put("list", JSONArray().also { a -> list.forEach { a.put(it.json()) } })

    /** A notification of a new message in [account] may come at [minute] of the day: its group's rule, else the common one. */
    fun notifies(account: String, common: Settings, minute: Int): Boolean {
        val g = of(account)
        return when {
            !common.notifications || g?.notify == false -> false
            g?.quiet == true -> Settings(quiet = true, quietFrom = g.quietFrom, quietTo = g.quietTo).notifiesAt(minute)
            else -> common.notifiesAt(minute)
        }
    }

    companion object {
        const val MAX = 20
        const val NAME_MAX = 32
        private val ID = Regex("^[A-Za-z0-9]{1,24}$")
    }
}
