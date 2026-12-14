package app.gemspace.allinone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Calendar

class ChatRowTest {
    // Wednesday 2026-11-25, 15:00
    private val now = Calendar.getInstance().apply { set(2026, Calendar.NOVEMBER, 25, 15, 0, 0); set(Calendar.MILLISECOND, 0) }

    @Test
    fun ordersLabelsFromNewestToOldest() {
        val labels = listOf("14:59", "09:00", "Вчера", "Пн", "Вс", "20.11.2026", "01.01.2025", "что-то")
        val times = labels.map { ChatRow.timeOf(it, now) }
        assertEquals(times.sortedDescending(), times)
    }

    @Test
    fun weekdayIsInThePastWeek() {
        val mon = ChatRow.timeOf("Пн", now)
        assertTrue(mon < ChatRow.timeOf("Вчера", now))
        assertTrue(mon > ChatRow.timeOf("20.11.2026", now))
    }

    @Test
    fun parsesAndBoundsRows() {
        assertNull(ChatRow.of(JSONObject().put("name", " ")))
        val r = ChatRow.of(JSONObject().put("name", "x".repeat(200)).put("unread", 3).put("time", "12:00"))!!
        assertEquals(80, r.name.length)
        assertEquals(3, r.unread)
    }

    @Test
    fun chatPicturesAreSmallDataUrlsOnly() {
        val ok = "data:image/jpeg;base64," + "A".repeat(100)
        assertEquals(ok, ChatRow.of(JSONObject().put("name", "Ирина").put("avatar", ok))!!.avatar)
        assertEquals("", ChatRow.of(JSONObject().put("name", "Ирина").put("avatar", "https://cdn.gemspace.com/a.jpg"))!!.avatar)
        val big = "data:image/jpeg;base64," + "A".repeat(ChatRow.AVATAR_MAX)
        assertEquals("", ChatRow.of(JSONObject().put("name", "Ирина").put("avatar", big))!!.avatar)
    }

    @Test
    fun timeIsWorkedOutOnArrival() {
        assertEquals(0L, ChatRow("Ирина", "что-то", "", 0).at)
        assertTrue(ChatRow("Ирина", "Вчера", "", 0).at > ChatRow("Ирина", "01.01.2025", "", 0).at)
    }
}
