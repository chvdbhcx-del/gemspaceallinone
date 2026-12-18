package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** When the bot answers (AiReply.kt). */
class AiReplyTest {
    private val c = AiConfig(enabled = true, model = "gemini-flash-latest")

    @Test fun answersOnlyPersonalChatsWithAKeyAndAModel() {
        assertNull(aiSkip(c, "p2p", true, true, null, 0))
        assertEquals("off", aiSkip(AiConfig(), "p2p", true, true, null, 0))
        assertEquals("not personal", aiSkip(c, "group", true, true, null, 0))
        assertEquals("on screen", aiSkip(c, "p2p", false, true, null, 0))
        assertEquals("no key", aiSkip(c, "p2p", true, false, null, 0))
        assertNull(aiSkip(c.copy(provider = "ollama"), "p2p", true, false, null, 0))
        assertEquals("no model", aiSkip(c.copy(model = " "), "p2p", true, true, null, 0))
    }

    @Test fun keepsQuietAfterAHandoff() {
        assertEquals("handed off", aiSkip(c, "p2p", true, true, 1000, 1000 + AI_HANDOFF_MS - 1))
        assertNull(aiSkip(c, "p2p", true, true, 1000, 1000 + AI_HANDOFF_MS))
    }

    @Test fun historyKeepsTheLastMessages() {
        val h = mutableListOf<Ai.ChatMsg>()
        repeat(AI_HISTORY + 5) { aiRemember(h, Ai.ChatMsg(false, "m$it")) }
        aiRemember(h, Ai.ChatMsg(true, " "))
        assertEquals(AI_HISTORY, h.size)
        assertEquals("m${AI_HISTORY + 4}", h.last().text)
    }
}
