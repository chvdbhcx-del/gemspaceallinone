package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NightTest {
    private val day = 20_000L * 1440

    @Test
    fun windowAcrossMidnight() {
        val f = 19 * 60; val t = 9 * 60
        assertNull(nightKey(f, t, day + 18 * 60 + 59))
        assertEquals(20_000L, nightKey(f, t, day + 19 * 60))
        assertEquals(20_000L, nightKey(f, t, day + 1440 + 8 * 60 + 59))
        assertNull(nightKey(f, t, day + 1440 + 9 * 60))
        assertEquals(20_000L, nightKey(600, 600, day + 700))
    }

    @Test
    fun oncePerNightPersonalOnly() {
        val c = NightConfig(enabled = true)
        val at = day + 20 * 60
        assertEquals(20_000L, nightDecide(c, "p2p", "a|Ирина", true, at, emptyMap()))
        assertNull(nightDecide(c, "group", "a|Ирина", true, at, emptyMap()))
        assertNull(nightDecide(c, "p2p", "a|Ирина", false, at, emptyMap()))
        assertNull(nightDecide(c, "p2p", "a|Ирина", true, at, mapOf("a|Ирина" to 20_000L)))
        assertEquals(20_001L, nightDecide(c, "p2p", "a|Ирина", true, at + 1440, mapOf("a|Ирина" to 20_000L)))
        assertNull(nightDecide(c.copy(enabled = false), "p2p", "a|Ирина", true, at, emptyMap()))
        assertEquals(1140, parseHm("19:00")); assertNull(parseHm("25:00")); assertEquals("07:05", hm(425))
        assertEquals(true, nightText(c).endsWith("после 09:00."))
    }

    @Test
    fun theNightTextKeepsTheChatForItself() {
        val c = NightConfig(enabled = true)
        val at = day + 20 * 60
        val done = mapOf("a|Ирина" to 20_000L)
        assertEquals(true, nightAnswered(c, "p2p", "a|Ирина", at, done))
        assertEquals(false, nightAnswered(c, "p2p", "a|Олег", at, done))
        assertEquals(false, nightAnswered(c, "p2p", "a|Ирина", at + 14 * 60, done))
        assertEquals(false, nightAnswered(c.copy(enabled = false), "p2p", "a|Ирина", at, done))
    }

    @Test
    fun anAccountCanBeLeftOut() {
        val c = NightConfig(enabled = true, off = mutableSetOf("a"))
        assertNull(nightDecide(c, "p2p", "a|Ирина", true, day + 20 * 60, emptyMap()))
        assertEquals(20_000L, nightDecide(c, "p2p", "b|Ирина", true, day + 20 * 60, emptyMap()))
    }

    @Test
    fun quietHoursKeepNotificationsBack() {
        val s = Settings(quiet = true)
        s.readQuiet(org.json.JSONObject("""{"quiet_from":"9:05","quiet_to":"nope"}"""))
        assertEquals("09:05" to "08:00", s.quietFrom to s.quietTo)
        s.quietFrom = "22:00"
        assertEquals(listOf(false, false, true, true), listOf(22 * 60, 0, 8 * 60, 12 * 60).map { s.notifiesAt(it) })
        s.quiet = false
        assertEquals(true, s.notifiesAt(0))
    }
}
