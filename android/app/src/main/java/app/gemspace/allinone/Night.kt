package app.gemspace.allinone

/**
 * «Автоответ в нерабочее время», as on Windows (desktop/src/night.rs) and in Hivo Max and Hivo WA: from «с» till
 * «до» by the phone's clock, a new message in a personal chat gets the user's ready text once per night, when
 * Hivo Space has not been on screen for [NightConfig.awayMin] minutes (0 = always in these hours). The text goes in
 * the background like a broadcast message (__hoviSendBg), within the account's daily and hourly limits.
 */
data class NightConfig(
    var enabled: Boolean = false,
    var from: String = "19:00",
    var to: String = "09:00",
    var awayMin: Int = 10,
    var text: String = NIGHT_TEXT,
    /** account → its own text instead of [text] */
    val texts: MutableMap<String, String> = mutableMapOf(),
    /** accounts it is switched off for; a new account takes part at once */
    val off: MutableSet<String> = mutableSetOf(),
)

const val NIGHT_TEXT = "Здравствуйте! Спасибо за сообщение. Сейчас нерабочее время — менеджер ответит вам после {до}."
/** the ready text when it answers round the clock: no hours in it */
const val DAY_TEXT = "Здравствуйте! Спасибо за сообщение. Менеджер скоро ответит вам."
val NIGHT_AWAY = listOf(0, 5, 10, 15, 30, 60)

/** «19:00» → minutes since midnight, or null. */
fun parseHm(t: String): Int? {
    val p = t.trim().split(":")
    if (p.size != 2) return null
    val h = p[0].toIntOrNull() ?: return null
    val m = p[1].toIntOrNull() ?: return null
    return if (h in 0..23 && m in 0..59) h * 60 + m else null
}

fun hm(m: Int) = "%02d:%02d".format(m / 60, m % 60)

/** Inside the window from [from] till [to] (minutes; equal = all day) at [localMin] (minutes since 1970 on the
 *  phone's clock): the day number on which this night began, the key of «once per night»; else null. */
fun nightKey(from: Int, to: Int, localMin: Long): Long? {
    val m = Math.floorMod(localMin, 1440L).toInt()
    val inside = when {
        from == to -> true
        from < to -> m in from until to
        else -> m >= from || m < to
    }
    return if (inside) Math.floorDiv(localMin - from, 1440L) else null
}

/** The night's key if the ready text goes to this chat now; [done] = chat key → the night it was answered. */
fun nightDecide(c: NightConfig, kind: String, chatKey: String, away: Boolean, localMin: Long, done: Map<String, Long>): Long? {
    if (!c.enabled || kind != "p2p" || !away || chatKey.substringBefore('|') in c.off) return null
    val from = parseHm(c.from) ?: return null
    val to = parseHm(c.to) ?: return null
    val night = nightKey(from, to, localMin) ?: return null
    return if (done[chatKey] == night) null else night
}

/** This chat already has tonight's text: nothing else answers it till the morning. */
fun nightAnswered(c: NightConfig, kind: String, chatKey: String, localMin: Long, done: Map<String, Long>): Boolean {
    if (!c.enabled || kind != "p2p" || chatKey.substringBefore('|') in c.off) return false
    val night = nightKey(parseHm(c.from) ?: return false, parseHm(c.to) ?: return false, localMin) ?: return false
    return done[chatKey] == night
}

/** The text nobody changed yet: another one round the clock. */
fun nightDefault(c: NightConfig) = if (c.from == c.to) DAY_TEXT else NIGHT_TEXT

/** What a chat of [account] gets; [typed]: the text in the field now. */
fun nightText(c: NightConfig, account: String = "", typed: String = c.text): String {
    val t = c.texts[account]?.takeIf { it.isNotBlank() } ?: typed.takeIf { it.isNotBlank() && it != NIGHT_TEXT && it != DAY_TEXT } ?: nightDefault(c)
    return t.replace("{с}", c.from).replace("{до}", c.to)
}
