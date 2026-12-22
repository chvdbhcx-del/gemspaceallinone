package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** «Автоповтор», the same cases as the desktop's desktop/src/repeat.rs tests. */
class RepeatTest {
    private val h = 3600_000L
    private fun on() = RepeatConfig(enabled = true, afterH = 24, enabledAt = 1000)

    @Test fun waitsForItsTimeAndNotAtNight() {
        val c = on(); val b = RepeatBook()
        b.sentByUs(c, "a", "Иван", "Привет", 2000)
        assertTrue(b.due(c, 2000 + 23 * h, 12 * 60).isEmpty())
        assertEquals(listOf("Иван"), b.due(c, 2000 + 24 * h, 12 * 60).map { it.chat })
        assertTrue(b.due(c, 2000 + 24 * h, 22 * 60).isEmpty())
        assertTrue(b.due(c, 2000 + 24 * h, 8 * 60).isEmpty())
        c.night = false
        assertEquals(1, b.due(c, 2000 + 24 * h, 22 * 60).size)
    }

    @Test fun anAnswerOrAnOldBroadcastIsNeverRepeated() {
        val c = on(); val b = RepeatBook()
        b.sentByUs(c, "a", "До включения", "x", 500)
        b.sentByUs(c, "a", "Иван", "x", 2000)
        b.answered("a", "Иван")
        b.sentByUs(c, "a", "Иван", "x", 3000)
        assertTrue(b.due(c, 3000 + 30 * h, 12 * 60).isEmpty())
        b.sentByUs(RepeatConfig(), "a", "Выключен", "x", 3000)
        assertTrue(b.waiting.isEmpty())
    }

    @Test fun aMessageTypedByHandWaitsUntilSomebodyWrites() {
        val c = on(); val b = RepeatBook()
        assertEquals(null, b.wrote(c, "a", "Ирина", "first", "Добрый день", 1990, 2000))
        assertEquals("Добрый день", b.waiting["a|Ирина"]?.text)
        assertEquals("an old message", null, b.wrote(c, "a", "Ирина", "client", "", 900, 3000))
        assertEquals("Вы написали сами", b.wrote(c, "a", "Ирина", "me", "", 4000, 4000))
        b.wrote(c, "a", "Ирина", "first", "Снова", 5000, 5000)
        assertTrue(b.waiting.isEmpty())
        b.wrote(c, "a", "Олег", "first", "Привет", 5000, 5000)
        assertEquals("Клиент ответил", b.wrote(c, "a", "Олег", "client", "", 6000, 6000))
        assertFalse(worthRetry("E_ANSWERED: В чате уже есть новое сообщение"))
    }

    @Test fun lateChatsAreGivenUpAndTheDayIsLimited() {
        val c = on(); val b = RepeatBook()
        b.sentByUs(c, "a", "Иван", "x", 2000)
        assertTrue(b.due(c, 2000 + 24 * h + REPEAT_LATE_MS + 1, 12 * 60).isEmpty())
        assertTrue(repeatKey("a", "Иван") in b.done)
        assertTrue(b.take("a", "d1", 2)); assertTrue(b.take("a", "d1", 2)); assertFalse(b.take("a", "d1", 2))
        assertTrue(b.take("a", "d2", 2))
    }

    @Test fun ownTextAndSaving() {
        val c = on().copy(what = "own", text = "Напоминаю")
        assertEquals("Напоминаю", c.textFor("Привет"))
        assertEquals("Привет", on().textFor("Привет"))
        val b = RepeatBook()
        b.sentByUs(c, "a", "Иван", "Привет", 2000); b.take("a", "d1", 5); b.finish("a", "x")
        val back = RepeatBook().apply { load(b.toJson()) }
        assertEquals(b.waiting, back.waiting); assertEquals(b.done, back.done); assertEquals(1, back.sent["a"])
    }

    @Test fun aRefusedRepeatWaitsAgain() {
        val c = on(); val b = RepeatBook()
        b.sentByUs(c, "a", "Иван", "Привет", 2000)
        val t = b.due(c, 2000 + 24 * h, 12 * 60).single()
        assertTrue(b.take("a", "d1", 1)); b.finish("a", "Иван")
        b.putBack(t, "d1")
        assertEquals(listOf(t), b.due(c, 2000 + 24 * h, 12 * 60))
        assertTrue(b.take("a", "d1", 1)) // the unused repeat is given back
        b.finish("a", "Иван"); b.forgetAccount("a"); b.putBack(t, "d1")
        assertTrue(b.waiting.isEmpty()) // a removed account gets nothing back
    }

    @Test fun onlyAClearRefusalIsTriedAgain() {
        for (e in listOf("TIMEOUT: Gem Space не подтвердил", BC_GONE, NO_ANSWER)) { assertTrue(mayHaveGone(e)); assertFalse(worthRetry(e)) }
        for (e in listOf("E_DUP: Два чата", "Нельзя писать в этот чат", "Чат не найден в списке")) assertFalse(worthRetry(e))
        for (e in listOf("E_LIMIT: Подождите", "Аккаунт не загружен", "E_NOBG")) assertTrue(worthRetry(e))
    }

    @Test fun anAccountCanBeLeftOut() {
        val c = on(); val b = RepeatBook()
        b.sentByUs(c, "a", "Иван", "Привет", 2000)
        c.off += "a"
        assertTrue(b.due(c, 2000 + 24 * h, 12 * 60).isEmpty())
        b.sentByUs(c, "a", "Олег", "Привет", 2000)
        assertEquals(1, b.waiting.size)
    }
}
