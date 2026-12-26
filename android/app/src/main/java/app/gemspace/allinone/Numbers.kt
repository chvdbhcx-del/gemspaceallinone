package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject

/** One phone number of «По номерам»: [name] as the user wrote it, [found] as Gem Space has it. */
class PhoneNumber(val phone: String, val name: String) {
    /** "" not checked yet, "yes", "no", "me" (the account's own), "err" */
    var state = ""
    var id = ""
    var found = ""
    var error = ""
    var kept = false
    /** unticked by the user */
    var off = false
}

/**
 * «По номерам» of «Рассылка»: the numbers, whether each has a Gem Space account, and who was written to already.
 * The same rules as desktop/ui/numbers.js. A number's chat has the name "tel:<digits>#<user id>#<name>" in a
 * broadcast (shared/forward.js). MainActivity asks the page, one number at a time with pauses.
 */
class Numbers {
    val list = ArrayList<PhoneNumber>()
    val sent = LinkedHashMap<String, Long>()
    /** the accounts that write to the numbers, in turn */
    val accounts = LinkedHashSet<String>()

    class Added(val added: Int, val dup: Int, val over: Int, val bad: List<String>) {
        fun text() = "Добавлено: $added." + (if (dup > 0) " Повторы пропущены: $dup." else "") + (if (over > 0) " Не влезли (больше $MAX): $over." else "") +
            if (bad.isNotEmpty()) " Не похожи на номер: ${bad.size} (например «${bad[0]}»)." else ""
    }

    fun add(text: String): Added {
        val (people, bad) = parse(text)
        val have = list.mapTo(HashSet()) { it.phone }
        var added = 0; var dup = 0; var over = 0
        for (x in people) when {
            x.phone in have -> dup++
            list.size >= MAX -> over++
            else -> { have += x.phone; list += x; added++ }
        }
        return Added(added, dup, over, bad)
    }

    fun free(x: PhoneNumber) = x.state == "yes" && x.phone !in sent
    fun picked() = list.filter { free(it) && !it.off }
    /** not checked yet, or with an error */
    fun left() = list.count { it.state.isEmpty() || it.state == "err" }

    /** The picked numbers as a broadcast's chats (account to name), shared out among the accounts in turn. */
    fun items(accs: List<String>): List<Pair<String, String>> = picked().mapIndexed { i, x -> accs[i % accs.size] to key(x) }

    fun wrote(chat: String, now: Long) {
        val (phone, _) = read(chat) ?: return
        sent.remove(phone); sent[phone] = now
        while (sent.size > SENT_MAX) sent.remove(sent.keys.first())
    }

    /** The page's answer for [x] ("" none, "me", or JSON {id, name, kept}); false when it makes no sense. */
    fun answer(x: PhoneNumber, a: String): Boolean {
        x.error = ""
        if (a.isEmpty()) { x.state = "no"; return true }
        if (a == "me") { x.state = "me"; return true }
        val o = try { JSONObject(a) } catch (e: Exception) { return false }
        val id = o.optString("id")
        if (id.isEmpty() || id.any { it == '#' || it == '|' || it.isWhitespace() }) return false
        x.state = "yes"; x.id = id; x.found = clean(o.optString("name")); x.kept = o.optBoolean("kept")
        return true
    }

    fun say(x: PhoneNumber, now: String): String = when {
        x.phone in sent -> "уже писали"
        x.phone == now -> "проверяю…"
        x.state == "yes" -> if (x.kept) "есть аккаунт, остался в контактах" else "есть аккаунт"
        x.state == "no" -> "не найден"
        x.state == "me" -> "ваш номер"
        x.state == "err" -> "ошибка: ${x.error}"
        else -> "не проверен"
    }

    fun line(): String {
        fun n(s: String) = list.count { it.state == s }
        return "Есть аккаунт: ${n("yes")} · не найдено: ${n("no")}" + (if (n("err") > 0) " · ошибок: ${n("err")}" else "") + if (n("") > 0) " · не проверено: ${n("")}" else ""
    }

    fun toJson(): JSONObject = JSONObject()
        .put("list", JSONArray().apply {
            list.forEach { x -> put(JSONObject().put("p", x.phone).put("n", x.name).put("st", x.state).put("id", x.id).put("g", x.found).put("e", x.error).put("kept", x.kept).put("off", x.off)) }
        })
        .put("sent", JSONObject().apply { sent.forEach { (p, t) -> put(p, t) } })
        .put("accs", JSONArray(accounts.toList()))

    fun load(o: JSONObject) {
        list.clear(); sent.clear(); accounts.clear()
        val a = o.optJSONArray("list") ?: JSONArray()
        for (i in 0 until minOf(a.length(), MAX)) {
            val j = a.optJSONObject(i) ?: continue
            if (!j.optString("p").matches(Regex("\\d{8,15}"))) continue
            list += PhoneNumber(j.optString("p"), clean(j.optString("n"))).apply {
                state = j.optString("st"); id = j.optString("id"); found = clean(j.optString("g")); error = j.optString("e"); kept = j.optBoolean("kept"); off = j.optBoolean("off")
            }
        }
        // the order they were written to in, so that the oldest go first when there are too many
        o.optJSONObject("sent")?.let { m -> m.keys().asSequence().map { it to m.optLong(it) }.sortedBy { it.second }.forEach { (p, t) -> sent[p] = t } }
        o.optJSONArray("accs")?.let { m -> for (i in 0 until m.length()) accounts += m.optString(i) }
    }

    companion object {
        const val MAX = 1000
        const val SENT_MAX = 20000
        /** pace of the check: seconds between two numbers, and a longer break after every few */
        const val GAP_MIN = 4
        const val GAP_MAX = 8
        const val REST_EVERY = 25
        const val REST_MIN = 60
        const val REST_MAX = 120

        fun clean(n: String) = n.replace(Regex("[#|\\s]+"), " ").trim().take(60)

        /** Digits with the country code; Russian numbers written any usual way, other countries with a leading +. */
        fun normal(raw: String): String {
            val d = raw.filter { it in '0'..'9' }
            val plus = raw.trimStart().startsWith("+")
            return when {
                d.length == 11 && d[0] == '7' -> d
                !plus && d.length == 11 && d[0] == '8' -> "7" + d.drop(1)
                !plus && d.length == 10 && d[0] == '9' -> "7$d"
                plus && d.length in 8..15 -> d
                else -> ""
            }
        }

        fun pretty(p: String) = if (p.length == 11 && p[0] == '7') "+7 ${p.substring(1, 4)} ${p.substring(4, 7)}-${p.substring(7, 9)}-${p.substring(9)}" else "+$p"

        private val START = Regex("^(\\+?[\\d\\s().-]{8,})(.*)$")

        /** One person per line: a number and, optionally, a name, split by ; , or tab, or the name simply after the number. */
        fun parse(text: String): Pair<List<PhoneNumber>, List<String>> {
            val out = ArrayList<PhoneNumber>(); val bad = ArrayList<String>()
            fun digits(s: String) = s.any { it in '0'..'9' }
            for (raw in text.lines()) {
                val line = raw.removePrefix("\uFEFF").trim()
                if (line.isEmpty()) continue
                val parts = line.split('\t', ';', ',').map { it.trim().trim('"').trim() }
                var at = -1; var phone = ""; var name = ""
                for ((i, x) in parts.withIndex()) {
                    val m = START.find(x) ?: continue
                    val p = normal(m.groupValues[1])
                    if (p.isNotEmpty() && !digits(m.groupValues[2])) { at = i; phone = p; name = m.groupValues[2].trim(); break }
                }
                if (phone.isEmpty()) { if (digits(line)) bad += line.take(40); continue }
                if (name.isEmpty()) name = parts.filterIndexed { i, x -> i != at && x.isNotEmpty() && !digits(x) }.firstOrNull().orEmpty()
                out += PhoneNumber(phone, clean(name))
            }
            return out to bad
        }

        fun isTel(chat: String) = chat.startsWith("tel:")
        fun key(x: PhoneNumber) = "tel:${x.phone}#${x.id}#${x.name.ifEmpty { x.found }}"

        /** The phone and the name of a broadcast's chat by number, null for any other chat. */
        fun read(chat: String): Pair<String, String>? =
            Regex("^tel:(\\d+)#[^#]*#(.*)$").find(chat)?.let { it.groupValues[1] to it.groupValues[2] }

        fun title(chat: String): String = read(chat)?.let { (p, n) -> if (n.isEmpty()) pretty(p) else "$n, ${pretty(p)}" } ?: chat

        /** {имя} becomes the first word of the chat's name; a name not known goes with the space before the next sign. */
        fun personal(text: String, chat: String): String {
            val who = read(chat)?.second?.takeUnless { it.startsWith("@") } ?: if (isTel(chat)) "" else chat
            val first = who.replace(Regex("[«»\"“”]"), "").trim().split(Regex("\\s+")).firstOrNull().orEmpty()
            val out = text.replace(Regex("\\{имя\\}", RegexOption.IGNORE_CASE), Regex.escapeReplacement(first))
            if (first.isNotEmpty() || out == text) return out
            return out.replace(Regex(" +([,.!?])"), "$1").replace(Regex(" {2,}"), " ").replace(Regex("^[ ,]+"), "")
        }

        /** An answer about one person or the account's new chats, not about the broadcast: that number is skipped. */
        fun aboutOne(error: String) = Regex("^E_(NEWCHATS|CLOSED)\\b").containsMatchIn(error)
        fun noNewChats(error: String) = Regex("^E_NEWCHATS\\b").containsMatchIn(error)
    }
}
