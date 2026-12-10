package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Test

class StoreTest {
    @Test
    fun hourlyLimit() {
        val h = 3_600_000L
        assertEquals(0L, hourWait(emptyList(), 10 * h))
        val times = (0 until 30).map { 10 * h + it * 1000L }
        // the 31st message waits until the first one is an hour old
        assertEquals(h - 60_000, hourWait(times, 10 * h + 60_000))
        assertEquals(0L, hourWait(times.drop(1), 10 * h + 60_000))
        assertEquals(0L, hourWait(times, 11 * h + 1))
    }

    @Test
    fun broadcastLimitsAreClamped() {
        val s = Settings(bcLimit = 1000, bcPauseMin = 5, bcPauseMax = 1)
        s.clampBroadcast()
        assertEquals(BC_LIMIT_MAX, s.bcLimit)
        assertEquals(BC_PAUSE_FLOOR, s.bcPauseMin)
        assertEquals(BC_PAUSE_FLOOR, s.bcPauseMax)
    }

    @Test
    fun unreadFromTitle() {
        assertEquals(0, Store.unreadFromTitle("Gem Space"))
        assertEquals(3, Store.unreadFromTitle("(3) Gem Space"))
        assertEquals(12, Store.unreadFromTitle("12 · Gem Space"))
        assertEquals(0, Store.unreadFromTitle("4G chat"))
        assertEquals(0, Store.unreadFromTitle(null))
    }

    @Test
    fun initials() {
        assertEquals("ПО", Store.initials("Продажи Опт"))
        assertEquals("S", Store.initials("Sales"))
        assertEquals("?", Store.initials("  "))
    }
}
