package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** «По номерам», the same cases as tests/ui/numbers.spec.js. */
class NumbersTest {
    @Test
    fun listIsRead() {
        val n = Numbers()
        val r = n.add("телефон;имя\n+7 999 000-10-01; Анна\n89990001002, Пётр\n9990001003 Ольга К.\n\"Иван\";\"8 (999) 000-10-04\"\n+380 50 000 10 05\n79990001001\n12345\n")
        assertEquals(listOf(5, 1, 0), listOf(r.added, r.dup, r.over))
        assertEquals(listOf("12345"), r.bad)
        assertEquals(listOf("79990001001|Анна", "79990001002|Пётр", "79990001003|Ольга К.", "79990001004|Иван", "380500001005|"), n.list.map { it.phone + "|" + it.name })
        assertEquals("+7 999 000-10-01", Numbers.pretty("79990001001"))
    }

    @Test
    fun foundOnesGoToTheAccountsInTurnAndOnlyOnce() {
        val n = Numbers()
        n.add("+79990001001 Анна\n+79990001002\n+79990001003\n+79990001004")
        assertTrue(n.answer(n.list[0], "{\"id\":\"501\",\"name\":\"anna\"}"))
        assertTrue(n.answer(n.list[1], "{\"id\":\"502\",\"name\":\"Пётр | К#\",\"kept\":true}"))
        assertTrue(n.answer(n.list[2], ""))
        assertFalse(n.answer(n.list[3], "{\"id\":\"\"}"))
        val items = n.items(listOf("a", "b"))
        assertEquals(listOf("a" to "tel:79990001001#501#Анна", "b" to "tel:79990001002#502#Пётр К"), items)
        assertEquals("Анна, +7 999 000-10-01", Numbers.title(items[0].second))
        assertEquals("Кафе", Numbers.title("Кафе"))
        n.wrote(items[0].second, 5)
        n.wrote("Кафе", 5)
        val back = Numbers().apply { load(n.toJson()) }
        assertEquals(listOf("79990001002"), back.picked().map { it.phone })
        assertEquals(listOf("уже писали", "есть аккаунт, остался в контактах", "не найден", "не проверен"), back.list.map { back.say(it, "") })
        assertEquals(1, back.left())
    }

    @Test
    fun aNameNotKnownLeavesNoHole() {
        assertEquals("Здравствуйте, Анна! Как дела?", Numbers.personal("Здравствуйте, {имя}! Как дела?", "tel:79990001001#1#Анна Петрова"))
        assertEquals("Привет! Как дела?", Numbers.personal("Привет {имя}! Как дела?", "tel:79990001001#1#"))
        assertEquals("добрый день", Numbers.personal("{имя}, добрый день", "tel:79990001001#1#@anna"))
        assertEquals("Привет, Ирина", Numbers.personal("Привет, {имя}", "Ирина Морозова"))
        assertTrue(Numbers.noNewChats("E_NEWCHATS: лимит"))
        assertTrue(Numbers.aboutOne("E_CLOSED: нет"))
        assertFalse(Numbers.aboutOne("E_NOTEL: нет"))
    }
}
