package app.gemspace.allinone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class BackupTest {
    private val teal = 0xFF26A69A.toInt()

    @Test
    fun roundTrip() {
        val s = Settings(maxAwake = 7)
        val labels = listOf(Label("l1", "Клиенты", 0xFFFF4D4D.toInt()))
        val file = Backup.write(listOf(Account("a1", "Продажи", teal), Account("a2", "Поддержка", teal, true)), s, labels, mapOf("a1|Ирина" to listOf("l1")))

        val accounts = mutableListOf(Account("a2", "Старое", 0))
        val mine = Settings()
        val ls = mutableListOf<Label>()
        val map = mutableMapOf<String, MutableList<String>>()
        val (added, updated) = Backup.restore(file, accounts, mine, ls, map) { "new" }
        assertEquals(1 to 1, added to updated)
        assertEquals(listOf("Поддержка", "Продажи"), accounts.map { it.name })
        assertEquals(teal, accounts[0].color)
        assertTrue(accounts[0].pinned)
        assertEquals(7, mine.maxAwake)
        assertEquals(listOf("l1"), map["a1|Ирина"])
        assertEquals("#ff4d4d", Backup.hex(ls[0].color))
    }

    @Test
    fun windowsFileKeepsAndroidSettings() {
        val file = """{"app":"hovi-space","format":1,"platform":"windows","settings":{"max_awake":2},
            "accounts":[{"id":"../x","name":" ","color":"red","proxy":"socks5://h:1","pinned":false}],
            "labels":[{"id":"l1","name":"Оплата","color":"#00ff00"},{"id":"bad id","name":"x","color":"#000000"}],
            "chat_labels":{"../x|Чат":["l1","nope"],"nobar":["l1"]}}"""
        val accounts = mutableListOf<Account>()
        val s = Settings()
        val ls = mutableListOf<Label>()
        val map = mutableMapOf<String, MutableList<String>>()
        assertEquals(1 to 0, Backup.restore(file, accounts, s, ls, map) { "fresh" })
        assertEquals("fresh", accounts[0].id)
        assertEquals("Аккаунт 1", accounts[0].name)
        assertEquals(Store.COLORS[0], accounts[0].color)
        assertEquals(4, s.maxAwake)
        assertEquals(listOf("l1"), ls.map { it.id })
        assertEquals(mapOf("fresh|Чат" to listOf("l1")), map)
    }

    @Test
    fun rejectsOtherFiles() {
        try {
            Backup.restore("""{"app":"other","format":1}""", mutableListOf(), Settings(), mutableListOf(), mutableMapOf()) { "x" }
            fail()
        } catch (e: IllegalArgumentException) {
            assertEquals("Это не резервная копия Hivo Space", e.message)
        }
    }

    @Test
    fun autoRepliesAndRepeatsGoIntoTheFile() {
        val from = BackupAuto(NightConfig(true, "20:00", "08:00", 5, "Ночь"),
            AiConfig(true, Ai.Provider.GEMINI.id, "", "m1", "Анна", "Цены", "Позову", 10), RepeatConfig(true, 48, "own", "Ещё раз", false, 12, 1))
        val file = Backup.write(listOf(Account("a1", "Продажи", teal)), Settings(bcLimit = 33, bcPauseMin = 40, bcPauseMax = 90), emptyList(), emptyMap(), null, from)
        val back = BackupAuto(NightConfig(), AiConfig(), RepeatConfig())
        val s = Settings()
        Backup.restore(file, mutableListOf(), s, mutableListOf(), mutableMapOf(), null, back) { "x" }
        assertEquals(from.night, back.night)
        assertEquals(from.ai, back.ai)
        assertTrue(back.repeat.enabledAt > 1) // from now on, not for broadcasts sent before
        assertEquals(from.repeat, back.repeat.copy(enabledAt = 1))
        assertEquals(listOf(33, 40, 90), listOf(s.bcLimit, s.bcPauseMin, s.bcPauseMax))
    }

    @Test
    fun brokenAutoValuesKeepWhatIsHere() {
        val x = BackupAuto(NightConfig(), AiConfig(), RepeatConfig())
        Backup.restore("""{"app":"hovi-space","format":1,"platform":"windows","night":{"enabled":true,"from":"99:00","away_min":7},
            "ai":{"provider":"nope","away_min":3},"repeat":{"after_h":5,"daily_limit":9999}}""", mutableListOf(), Settings(), mutableListOf(), mutableMapOf(), null, x) { "x" }
        assertEquals(NightConfig(enabled = true), x.night)
        assertEquals(AiConfig(), x.ai)
        assertEquals(RepeatConfig(dailyLimit = 150), x.repeat)
    }

    @Test
    fun theAccountsOfAutoRepliesSurvive() {
        val x = BackupAuto(NightConfig(off = mutableSetOf("a2")), AiConfig(), RepeatConfig())
        val file = Backup.write(listOf(Account("a1", "Продажи", teal), Account("a2", "Поддержка", teal)), Settings(), emptyList(), emptyMap(), null, x)
        val back = BackupAuto(NightConfig(), AiConfig(off = mutableSetOf("a1")), RepeatConfig())
        Backup.restore(file, mutableListOf(), Settings(), mutableListOf(), mutableMapOf(), null, back) { "x" }
        assertEquals(setOf("a2"), back.night.off)
        assertEquals(emptySet<String>(), back.ai.off)
    }
}
