package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GuardTest {
    @Test
    fun crashLoop() {
        val now = 100_000_000L
        assertFalse(CrashGuard.isLoop(null, now))
        assertFalse(CrashGuard.isLoop("${now - 1000},${now - 2000}", now))
        assertTrue(CrashGuard.isLoop("${now - 1000},${now - 2000},${now - 3000}", now))
        // older than ten minutes, or broken entries, do not count
        assertFalse(CrashGuard.isLoop("${now - 11 * 60_000L},${now - 1000},x,${now - 2000}", now))
        assertEquals(listOf(now - 5), CrashGuard.recent("${now - 5},,${now + 50}", now))
    }

    @Test
    fun watchdog() {
        assertNull(stuckReason(10_000, null, false, false, true, 1))
        assertNull(stuckReason(600_000, 5_000, true, false, false, 1))
        assertEquals("no sign of life", stuckReason(61_000, null, false, false, false, 1))
        assertEquals("blank page", stuckReason(61_000, null, false, true, false, 1))
        assertEquals("page stopped answering", stuckReason(900_000, 200_000, true, false, false, 1))
        assertEquals("interface still empty", stuckReason(50_000, 5_000, false, false, true, 1))
        assertNull(stuckReason(50_000, 5_000, false, false, false, 1))
        assertNull(stuckReason(100_000, null, false, false, false, 2))
        assertEquals("no sign of life", stuckReason(121_000, null, false, false, false, 2))
    }
}
