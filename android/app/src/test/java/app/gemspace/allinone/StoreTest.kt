package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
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
    fun anAccountGoingAwaySkipsOnlyItsChats() {
        // signed out (Gem Space's stores lost the chat), closed or reloaded while sending, page never loaded
        listOf(BC_GONE, "Чат не найден в списке", "Страница аккаунта не загрузилась", "Страница не ответила", "Аккаунт не загружен")
            .forEach { assertTrue(it, bcAccountTrouble(it)) }
        // a server refusal or an unconfirmed message still stops the run; GONE is neither
        listOf("E_MESSAGE_FILTER_TRIGGERED: спам", "TIMEOUT: Gem Space не подтвердил", "Нельзя писать в этот чат")
            .forEach { assertFalse(it, bcAccountTrouble(it)) }
        assertFalse(Regex("^(E_[A-Z0-9_]+|TIMEOUT)\\b").containsMatchIn(BC_GONE))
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

    @Test
    fun ownNameAndNumberAreTakenOnlyAsSuch() {
        val a = Account("a1", "Работа", 1)
        assertTrue(a.setOwn(" Нина К. ", "79990001001"))
        assertEquals(listOf("Работа", "Нина К.", "+7 999 000-10-01"), listOf(a.name, a.gemName, a.phoneText()))
        assertFalse(a.setOwn("Нина К.", "79990001001"))
        assertFalse(a.setOwn("а\nб", "+7999"))
        assertEquals("79990001001", a.phone)
    }

    @Test
    fun brokenAccountLosesOnlyItself() {
        val raw = """{"accounts":[{"id":"a1","name":"Продажи","color":-16776961,"pinned":true,"personal_only":true},{"id":"a2","name":"Сломан"},
            {"id":"a3","name":"Опт","color":-65536,"avatar":"https://example.com/x.jpg"},{"id":"a1","name":"Дубль","color":1}],
            "active":"a3","settings":{"maxAwake":"много","uiScale":125},"labels":[{"id":"l1","name":"Клиенты","color":5}]}"""
        val s = Store(null)
        assertFalse(s.load(raw))
        assertEquals(listOf("a1", "a3"), s.accounts.map { it.id })
        assertTrue(s.accounts[0].pinned)
        // «Только личные сообщения» is kept; an old state without it counts everything
        assertTrue(s.accounts[0].personalOnly)
        assertFalse(s.accounts[1].personalOnly)
        // an https picture would be fetched past the page: it is dropped
        assertEquals("", s.accounts[1].avatar)
        assertEquals("a3", s.active)
        assertEquals(125, s.settings.uiScale)
        assertEquals(4, s.settings.maxAwake)
        assertEquals("Клиенты", s.labels.single().name)
    }

    @Test
    fun unreadableStateKeepsDefaults() {
        val s = Store(null)
        assertFalse(s.load("{not json"))
        assertTrue(s.accounts.isEmpty())
        assertEquals(5, s.meta.statuses.size)
        val ok = Store(null)
        assertTrue(ok.load("""{"accounts":[{"id":"a1","name":"Продажи","color":1}],"settings":{"maxAwake":6}}"""))
        assertEquals(6, ok.settings.maxAwake)
    }

    @Test
    fun accountAvatarsAreDataUrlsOnly() {
        assertEquals("data:image/jpeg;base64,AAAA", cleanAvatar(" data:image/jpeg;base64,AAAA "))
        assertEquals("", cleanAvatar("https://cdn.gemspace.com/a.jpg"))
        assertEquals("", cleanAvatar("data:image/svg+xml;base64,AAAA"))
        assertEquals("", cleanAvatar("data:image/png;base64,<script>"))
    }

    @Test
    fun sleepVictimsKeepTheLimit() {
        // least recently used first; "b" is the open one
        val awake = listOf("a", "b", "c", "d", "e")
        assertEquals(listOf("a", "c"), sleepVictims(awake, 3) { it == "b" })
        assertEquals(emptyList<String>(), sleepVictims(awake, 5) { false })
        // the kept ones count towards the limit, and are never chosen
        assertEquals(listOf("c", "d", "e"), sleepVictims(awake, 2) { it == "a" || it == "b" })
        assertEquals(listOf("a", "c", "d", "e"), sleepVictims(awake, 0) { it == "b" })
    }

    @Test
    fun inkReadsOnItsFill() {
        assertEquals(INK_DARK, inkOn(0xFFFFA726.toInt())) // orange
        assertEquals(INK_DARK, inkOn(0xFF66BB6A.toInt())) // green
        assertEquals(INK_WHITE, inkOn(0xFF7E57C2.toInt())) // violet
        assertEquals(INK_WHITE, inkOn(0xFFD32F2F.toInt())) // accentFill
        assertEquals(INK_WHITE, inkOn(0xFF000000.toInt()))
        assertEquals(INK_DARK, inkOn(0xFFFFFFFF.toInt()))
    }

    @Test
    fun patrolPlanAutoAndCustom() {
        val s = Settings()
        assertEquals(PatrolPlan(1, 25, 8), patrolPlan(s, 10, false))
        assertEquals(PatrolPlan(2, 25, 8), patrolPlan(s, 30, false)) // 35-40 accounts
        assertEquals(PatrolPlan(1, 25, 8), patrolPlan(s, 30, true)) // short of memory
        s.patrolPace = "custom"; s.patrolEvery = 0; s.patrolSlots = 9; s.patrolVisit = 500
        assertEquals(PatrolPlan(4, 120, 1), patrolPlan(s, 30, true))
        s.patrolPace = "weird"; s.clampPatrol()
        assertEquals("auto", s.patrolPace)
    }
}
