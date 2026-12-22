package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** «Блокировка»: the hash, the wait after wrong passwords, the auto-lock. */
class LockTest {
    @Test
    fun knownHash() {
        // PBKDF2-HMAC-SHA-256 ("passwd", "salt", 1), the first 32 bytes: RFC 7914, section 11
        val hex = Lock.derive("passwd", "salt".toByteArray(), 1).joinToString("") { "%02x".format(it) }
        assertEquals("55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc", hex)
    }

    @Test
    fun wrongPasswordsWait() {
        val t = Lock.Tries()
        repeat(4) { t.fail(1000); assertNull(t.wait(1000)) }
        assertEquals(listOf(30L, 60L, 120L, 240L, 300L, 300L), List(6) { t.fail(1000); t.wait(1000) })
        assertNull(t.wait(301_000))
        repeat(50) { t.fail(1000) }
        assertEquals(300L, t.wait(1000))
        t.reset()
        assertNull(t.wait(1000))
        assertEquals("Слишком много попыток, подождите 30 с", Lock.words("wait:30"))
    }

    @Test
    fun locksAfterTimeOutOfSight() {
        val min = 60_000L
        assertFalse(Lock.overdue(0, 5, 100 * min)) // on the screen
        assertFalse(Lock.overdue(1, 0, 100 * min)) // never by itself
        assertFalse(Lock.overdue(min, 5, 5 * min))
        assertTrue(Lock.overdue(min, 5, 6 * min))
    }
}
