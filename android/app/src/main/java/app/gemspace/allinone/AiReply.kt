package app.gemspace.allinone

/**
 * «Ответы ИИ», as on Windows (desktop/src/aireply.rs) and in Hivo WA and Hivo Max: a new message in a personal chat
 * goes to the user's AI service (Ai, AiNet) with the chat's recent messages, and its answer goes back to that chat in
 * the background. Space never reads its pages, so the chat's history is what the notifications brought and what the
 * bot sent. When the AI hands the chat to a person, the handoff text goes once and the bot keeps quiet in that chat
 * for [AI_HANDOFF_MS].
 */
data class AiConfig(
    var enabled: Boolean = false,
    var provider: String = Ai.Provider.GEMINI.id,
    var baseUrl: String = "",
    var model: String = "",
    var persona: String = "",
    var knowledge: String = "",
    var handoffText: String = Ai.HANDOFF_TEXT,
    /** answer only when Hivo Space has not been on screen this long, minutes (0 = always) */
    var awayMin: Int = 0,
    /** the person may write in several messages: the bot waits this long after the last one, seconds */
    var pauseS: Int = 5,
    /** answers a day per account */
    var dailyLimit: Int = 100,
    /** accounts it is switched off for; a new account takes part at once */
    val off: MutableSet<String> = mutableSetOf(),
)

val AI_AWAY = listOf(0, 2, 5, 10, 30, 60)
val AI_PAUSES = listOf(2, 5, 10, 20, 30)
const val AI_HANDOFF_MS = 12L * 3600 * 1000
const val AI_HISTORY = 20

/** The AI answers in this account: the ready text of «Обычные» keeps out of it. */
fun aiCovers(c: AiConfig, account: String, hasKey: Boolean) =
    c.enabled && account !in c.off && c.model.isNotBlank() && (hasKey || Ai.Provider.of(c.provider)?.keyless == true)

/** Why the bot keeps quiet about a message, or null when it answers. */
fun aiSkip(c: AiConfig, kind: String, away: Boolean, hasKey: Boolean, handoffAt: Long?, now: Long): String? = when {
    !c.enabled -> "off"
    kind != "p2p" -> "not personal"
    !away -> "on screen"
    !hasKey && Ai.Provider.of(c.provider)?.keyless != true -> "no key"
    c.model.isBlank() -> "no model"
    handoffAt != null && now - handoffAt < AI_HANDOFF_MS -> "handed off"
    else -> null
}

/** A chat's recent messages, oldest first, at most [AI_HISTORY]. */
fun aiRemember(history: MutableList<Ai.ChatMsg>, msg: Ai.ChatMsg) {
    if (msg.text.isBlank()) return
    history += msg
    while (history.size > AI_HISTORY) history.removeAt(0)
}
