package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class JournalTest {
    @Test fun `the journal keeps the newest first, within its size, each screen on its own`() {
        val j = Journal()
        repeat(JOURNAL_MAX + 5) { j.add(it.toLong(), "ai", "a", "Чат $it", "текст") }
        assertEquals(JOURNAL_MAX, j.list.size)
        assertEquals("Чат ${JOURNAL_MAX + 4}", j.list[0].chat)
        j.add(1, "repeat_error", "b", "Ирина", "E_BUSY: занято")
        assertEquals("занято", j.list[0].text)
        j.clear(repeat = false)
        assertEquals(1, j.list.size)
        val k = Journal().apply { load(j.toJson()) }
        assertEquals(j.list, k.list)
        k.forgetAccount("b")
        assertTrue(k.list.isEmpty())
    }

    @Test fun `round the clock has its own words, an account may have its own text`() {
        val c = NightConfig(enabled = true, from = "00:00", to = "00:00")
        assertEquals(DAY_TEXT, nightText(c))
        assertEquals(DAY_TEXT, nightText(c, "a"))
        c.texts["a"] = "Свой, до {до}"
        c.to = "09:00"
        assertEquals("Свой, до 09:00", nightText(c, "a"))
        assertTrue(nightText(c, "b").endsWith("после 09:00."))
    }

    @Test fun `the AI covers an account only when it can answer there`() {
        val c = AiConfig(enabled = true, model = "m", off = mutableSetOf("b"))
        assertTrue(aiCovers(c, "a", true))
        assertFalse(aiCovers(c, "b", true))
        assertFalse(aiCovers(c, "a", false))
        // stopped by the user: never runs out
        assertEquals("handed off", aiSkip(c, "p2p", true, true, AI_STOPPED, 1_800_000_000_000L))
    }
}
