package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject

/** A label the user puts on chats of "Все чаты" ("Клиенты", "Оплата"), kept only on this phone. */
data class Label(val id: String, var name: String, var color: Int)

/** «Автоответы» and «Автоповтор» in the backup (the AI's key is never written). */
class BackupAuto(val night: NightConfig, val ai: AiConfig, val repeat: RepeatConfig)

/**
 * The file "Резервная копия" writes and reads: accounts (without logins), settings, labels, and the notes,
 * statuses, reminders and templates (Crm.kt). The same
 * format as on Windows ("hovi-space", format 1); settings are taken only from a file made on Android,
 * «Автоответы» and «Автоповтор» from any.
 */
object Backup {
    const val MAX_LABELS = 30

    fun hex(c: Int) = String.format("#%06x", c and 0xFFFFFF)

    fun color(s: String?): Int? =
        if (s != null && Regex("^#[0-9a-fA-F]{6}$").matches(s)) (0xFF000000L or s.substring(1).toLong(16)).toInt() else null

    fun safeId(id: String) = id.isNotEmpty() && id.length <= 40 && id.all { it.isLetterOrDigit() && it.code < 128 || it == '-' }

    fun write(accounts: List<Account>, s: Settings, labels: List<Label>, chatLabels: Map<String, List<String>>, meta: ChatMeta? = null, auto: BackupAuto? = null, groups: Groups? = null): String {
        val acc = JSONArray()
        accounts.forEach { acc.put(JSONObject().put("id", it.id).put("name", it.name).put("color", hex(it.color)).put("pinned", it.pinned).put("personal_only", it.personalOnly)) }
        val ls = JSONArray()
        labels.forEach { ls.put(JSONObject().put("id", it.id).put("name", it.name).put("color", hex(it.color))) }
        val map = JSONObject()
        chatLabels.forEach { (k, v) -> map.put(k, JSONArray(v)) }
        val settings = JSONObject().put("notifications", s.notifications).put("notifyPreview", s.notifyPreview).put("keepAlive", s.keepAlive)
            .put("sleepEnabled", s.sleepEnabled).put("maxAwake", s.maxAwake).put("uiScale", s.uiScale)
            .put("patrol", s.patrol).put("patrolPace", s.patrolPace).put("patrolEvery", s.patrolEvery).put("patrolSlots", s.patrolSlots).put("patrolVisit", s.patrolVisit)
            .put("showInbox", s.showInbox).put("showBcast", s.showBcast).put("showAuto", s.showAuto).put("showRepeat", s.showRepeat)
            .put("quiet", s.quiet).put("quiet_from", s.quietFrom).put("quiet_to", s.quietTo)
            .put("chat_sort", s.chatSort.json())
            .put("bcLimit", s.bcLimit).put("bcPauseMin", s.bcPauseMin).put("bcPauseMax", s.bcPauseMax)
        val o = JSONObject().put("app", "hovi-space").put("format", 1).put("platform", "android")
            .put("accounts", acc).put("settings", settings).put("labels", ls).put("chat_labels", map)
        meta?.write(o)
        groups?.let { o.put("groups", it.json()) }
        auto?.let { writeAuto(o, it, accounts.map { a -> a.id }) }
        return o.toString(2)
    }

    /** The same names as in a Windows file; "accounts" are the ones it works for. */
    private fun writeAuto(o: JSONObject, x: BackupAuto, ids: List<String>) {
        fun on(off: Set<String>) = JSONArray(ids.filter { it !in off })
        o.put("night", JSONObject().put("enabled", x.night.enabled).put("from", x.night.from).put("to", x.night.to)
            .put("away_min", x.night.awayMin).put("text", x.night.text).put("texts", JSONObject(x.night.texts as Map<*, *>)).put("accounts", on(x.night.off)))
        o.put("ai", JSONObject().put("enabled", x.ai.enabled).put("provider", x.ai.provider).put("base_url", x.ai.baseUrl)
            .put("model", x.ai.model).put("persona", x.ai.persona).put("knowledge", x.ai.knowledge)
            .put("handoff_text", x.ai.handoffText).put("away_min", x.ai.awayMin).put("pause_s", x.ai.pauseS).put("daily_limit", x.ai.dailyLimit).put("accounts", on(x.ai.off)))
        o.put("repeat", JSONObject().put("enabled", x.repeat.enabled).put("after_h", x.repeat.afterH).put("what", x.repeat.what)
            .put("text", x.repeat.text).put("night", x.repeat.night).put("daily_limit", x.repeat.dailyLimit).put("accounts", on(x.repeat.off)))
    }

    /** From any Hivo Space file (Windows, Android, iPhone); what is missing or wrong keeps its value here. */
    private fun readAuto(o: JSONObject, x: BackupAuto, now: Long, fileIds: List<String>, renamed: Map<String, String>) {
        // the file's accounts it does not work for; an empty list is one that was never set up: it works for all
        fun off(j: JSONObject, off: MutableSet<String>) {
            val a = j.optJSONArray("accounts") ?: return
            val on = (0 until a.length()).map { a.optString(it) }.toSet()
            for (id in fileIds) { val here = renamed[id] ?: id; if (on.isEmpty() || id in on) off -= here else off += here }
        }
        o.optJSONObject("night")?.let { j ->
            val n = x.night
            n.enabled = j.optBoolean("enabled", n.enabled)
            j.optString("from").takeIf { parseHm(it) != null }?.let { n.from = it }
            j.optString("to").takeIf { parseHm(it) != null }?.let { n.to = it }
            j.optInt("away_min", -1).takeIf { it in NIGHT_AWAY }?.let { n.awayMin = it }
            n.text = j.optString("text").take(1000).ifBlank { n.text }
            j.optJSONObject("texts")?.let { m -> for (id in fileIds) m.optString(id).take(1000).takeIf { it.isNotBlank() }?.let { n.texts[renamed[id] ?: id] = it } }
            off(j, n.off)
        }
        o.optJSONObject("ai")?.let { j ->
            val a = x.ai
            a.enabled = j.optBoolean("enabled", a.enabled)
            Ai.Provider.of(j.optString("provider"))?.let { a.provider = it.id; a.baseUrl = j.optString("base_url").take(300); a.model = j.optString("model").take(200) }
            a.persona = j.optString("persona", a.persona).take(4000)
            a.knowledge = j.optString("knowledge", a.knowledge).take(20000)
            a.handoffText = j.optString("handoff_text").take(1000).ifBlank { a.handoffText }
            j.optInt("away_min", -1).takeIf { it in AI_AWAY }?.let { a.awayMin = it }
            j.optInt("pause_s", -1).takeIf { it in AI_PAUSES }?.let { a.pauseS = it }
            a.dailyLimit = j.optInt("daily_limit", a.dailyLimit).coerceIn(1, 1000)
            off(j, a.off)
        }
        o.optJSONObject("repeat")?.let { j ->
            val r = x.repeat
            val on = j.optBoolean("enabled", r.enabled)
            // broadcasts sent before it was switched on are not repeated
            if (on && !r.enabled) r.enabledAt = now
            r.enabled = on
            j.optInt("after_h", -1).takeIf { it in REPEAT_AFTER }?.let { r.afterH = it }
            r.what = if (j.optString("what", r.what) == "own") "own" else "same"
            r.text = j.optString("text").take(1000).ifBlank { r.text }
            r.night = j.optBoolean("night", r.night)
            r.dailyLimit = j.optInt("daily_limit", r.dailyLimit).coerceIn(1, 150)
            off(j, r.off)
        }
    }

    /** Keeps well-formed labels (at most 30) and only assignments to labels that exist. */
    fun clean(labels: MutableList<Label>, chatLabels: MutableMap<String, MutableList<String>>) {
        val seen = HashSet<String>()
        labels.retainAll { l -> safeId(l.id) && l.name.isNotBlank() && seen.add(l.id) }
        while (labels.size > MAX_LABELS) labels.removeAt(labels.size - 1)
        labels.forEach { it.name = it.name.trim().take(30) }
        val ids = labels.map { it.id }.toSet()
        val it = chatLabels.entries.iterator()
        while (it.hasNext()) {
            val e = it.next()
            val v = e.value.filter { x -> x in ids }.distinct()
            if (v.isEmpty() || !e.key.contains('|') || e.key.length > 200) it.remove() else e.setValue(v.toMutableList())
        }
    }

    /**
     * Adds the file's accounts (one already here by the same id gets its name, colour and "не усыплять" from
     * the file), its labels and, from an Android file, its settings. Returns (added, updated).
     */
    fun restore(
        json: String, accounts: MutableList<Account>, s: Settings, labels: MutableList<Label>,
        chatLabels: MutableMap<String, MutableList<String>>, meta: ChatMeta? = null, auto: BackupAuto? = null, groups: Groups? = null, newId: () -> String,
    ): Pair<Int, Int> {
        val o = try { JSONObject(json) } catch (e: Exception) { throw IllegalArgumentException("Это не резервная копия Hivo Space") }
        if (o.optString("app") != "hovi-space" || o.optInt("format") != 1) throw IllegalArgumentException("Это не резервная копия Hivo Space")
        var added = 0
        var updated = 0
        val renamed = HashMap<String, String>()
        val arr = o.optJSONArray("accounts") ?: JSONArray()
        for (i in 0 until minOf(arr.length(), 200)) {
            val a = arr.optJSONObject(i) ?: continue
            val id = a.optString("id")
            val name = a.optString("name").trim().take(40).ifEmpty { "Аккаунт ${accounts.size + 1}" }
            val color = color(a.optString("color")) ?: Store.COLORS[0]
            val mine = accounts.firstOrNull { it.id == id }
            if (mine != null) {
                mine.name = name; mine.color = color; mine.pinned = a.optBoolean("pinned"); mine.personalOnly = a.optBoolean("personal_only")
                updated++
            } else {
                // never past the limit; the accounts already here are still updated
                if (accounts.size >= MAX_ACCOUNTS) continue
                val nid = if (safeId(id)) id else newId()
                if (nid != id) renamed[id] = nid
                accounts += Account(nid, name, color, a.optBoolean("pinned"), personalOnly = a.optBoolean("personal_only"))
                added++
            }
        }
        // the sorting is the same everywhere: it comes from a file of any Hivo Space
        s.chatSort.read(o.optJSONObject("settings")?.optJSONObject("chat_sort"))
        if (o.optString("platform") == "android") o.optJSONObject("settings")?.let { j ->
            s.notifications = j.optBoolean("notifications", s.notifications)
            s.readQuiet(j)
            s.notifyPreview = j.optBoolean("notifyPreview", s.notifyPreview)
            s.keepAlive = j.optBoolean("keepAlive", s.keepAlive)
            s.sleepEnabled = j.optBoolean("sleepEnabled", s.sleepEnabled)
            s.maxAwake = j.optInt("maxAwake", s.maxAwake).coerceIn(1, 30)
            s.uiScale = j.optInt("uiScale", s.uiScale).coerceIn(80, 150)
            s.patrol = j.optBoolean("patrol", s.patrol)
            s.patrolPace = j.optString("patrolPace", s.patrolPace)
            s.patrolEvery = j.optInt("patrolEvery", s.patrolEvery)
            s.patrolSlots = j.optInt("patrolSlots", s.patrolSlots)
            s.patrolVisit = j.optInt("patrolVisit", s.patrolVisit)
            s.showInbox = j.optBoolean("showInbox", s.showInbox)
            s.showBcast = j.optBoolean("showBcast", s.showBcast)
            s.showAuto = j.optBoolean("showAuto", s.showAuto)
            s.showRepeat = j.optBoolean("showRepeat", s.showRepeat)
            s.bcLimit = j.optInt("bcLimit", s.bcLimit)
            s.bcPauseMin = j.optInt("bcPauseMin", s.bcPauseMin)
            s.bcPauseMax = j.optInt("bcPauseMax", s.bcPauseMax)
            s.clampPatrol()
            s.clampBroadcast()
        }
        val ls = o.optJSONArray("labels") ?: JSONArray()
        for (i in 0 until ls.length()) {
            val l = ls.optJSONObject(i) ?: continue
            val c = color(l.optString("color")) ?: continue
            val mine = labels.firstOrNull { it.id == l.optString("id") }
            if (mine != null) { mine.name = l.optString("name"); mine.color = c } else labels += Label(l.optString("id"), l.optString("name"), c)
        }
        val map = o.optJSONObject("chat_labels")
        map?.keys()?.forEach { key ->
            val acc = key.substringBefore('|', "")
            if (acc.isEmpty()) return@forEach
            val k = renamed[acc]?.let { "$it|${key.substringAfter('|')}" } ?: key
            val v = map.optJSONArray(key) ?: return@forEach
            val slot = chatLabels.getOrPut(k) { mutableListOf() }
            for (j in 0 until v.length()) v.optString(j).takeIf { it.isNotEmpty() && it !in slot }?.let { slot += it }
        }
        clean(labels, chatLabels)
        // notes, statuses, reminders and templates: the file wins for a chat both have
        meta?.read(o, merge = true) { key ->
            val acc = key.substringBefore('|', "")
            if (acc.isEmpty()) null else renamed[acc]?.let { "$it|${key.substringAfter('|')}" } ?: key
        }
        // «Группы аккаунтов»: a file without any leaves the ones here
        o.optJSONObject("groups")?.takeIf { (it.optJSONArray("list")?.length() ?: 0) > 0 }?.let { groups?.read(it, accounts.map { a -> a.id }.toSet(), renamed) }
        auto?.let { readAuto(o, it, System.currentTimeMillis(), (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i)?.optString("id") }, renamed) }
        return added to updated
    }
}
