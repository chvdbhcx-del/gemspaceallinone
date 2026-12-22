package app.gemspace.allinone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CrmTest {
    @Test
    fun oldStateGetsDefaultStatusesAndRoundTrips() {
        val m = ChatMeta()
        m.read(JSONObject("""{"accounts":[]}"""), merge = false)
        assertEquals(listOf("Срочно", "Открыт", "В работе", "Ждёт клиента", "Готово"), m.statuses.map { it.name })
        m.notes["a1|Ирина"] = "  перезвонить  "
        m.chatStatus["a1|Ирина"] = "s-wait"
        m.chatStatus["a1|Павел"] = "nope"
        m.reminders["a1|Ирина"] = 1_800_000_000_000L
        m.reminders["a1|Павел"] = 5L
        m.templates += Template("t1", "", "Здравствуйте,   {имя}!")
        m.clean()
        assertEquals("перезвонить", m.notes["a1|Ирина"])
        assertNull(m.chatStatus["a1|Павел"])
        assertNull(m.reminders["a1|Павел"])
        assertEquals("Здравствуйте, {имя}!", m.templates[0].title)
        val o = JSONObject(); m.write(o)
        val back = ChatMeta(); back.read(JSONObject(o.toString()), merge = false)
        assertEquals("Ждёт клиента", back.status("a1|Ирина")?.name)
        assertEquals(1_800_000_000_000L, back.reminders["a1|Ирина"])
        assertEquals(1, back.templates.size)
        // all statuses deleted stay deleted
        back.statuses.clear(); back.clean()
        val o2 = JSONObject(); back.write(o2)
        val again = ChatMeta(); again.read(JSONObject(o2.toString()), merge = false)
        assertTrue(again.statuses.isEmpty())
    }

    @Test
    fun windowsBackupMergesWithRenamedAccounts() {
        val file = """{"app":"hovi-space","format":1,"platform":"windows",
            "accounts":[{"id":"../x","name":"Опт","color":"#26a69a"}],
            "statuses":[{"id":"s-open","name":"Новый","color":"#ff0000"},{"id":"s-vip","name":"VIP","color":"#00ff00"}],
            "notes":{"../x|Марк":"закупки"},"chat_status":{"../x|Марк":"s-vip"},"reminders":{"../x|Марк":1800000000000},
            "templates":[{"id":"t1","title":"Привет","text":"Здравствуйте!"}]}"""
        val meta = ChatMeta().apply { statuses += ChatMeta.defaultStatuses() }
        Backup.restore(file, mutableListOf(), Settings(), mutableListOf(), mutableMapOf(), meta) { "fresh" }
        assertEquals(listOf("Срочно", "Новый", "В работе", "Ждёт клиента", "Готово", "VIP"), meta.statuses.map { it.name })
        assertEquals("закупки", meta.notes["fresh|Марк"])
        assertEquals("VIP", meta.status("fresh|Марк")?.name)
        assertEquals(1_800_000_000_000L, meta.reminders["fresh|Марк"])
        assertEquals("Привет", meta.templates.single().title)
        val out = JSONObject(Backup.write(emptyList(), Settings(), emptyList(), emptyMap(), meta))
        assertEquals("закупки", out.getJSONObject("notes").getString("fresh|Марк"))
        meta.forget("fresh")
        assertTrue(meta.notes.isEmpty() && meta.chatStatus.isEmpty() && meta.reminders.isEmpty())
    }

    @Test
    fun pageEditsReachOnlyTheirAccount() {
        val m = ChatMeta().apply { statuses += ChatMeta.defaultStatuses() }
        m.apply("a1", JSONObject("""{"chat":"Ирина","note":"скидка","status":"s-open","remind":1900000000000}"""))
        m.apply("a1", JSONObject("""{"chat":"Алексей","status":"no-such-status"}"""))
        m.apply("b2", JSONObject("""{"chat":"Ирина","note":"другой аккаунт"}"""))
        val p = m.page("a1")
        assertEquals("скидка", p.getJSONObject("notes").getString("Ирина"))
        assertEquals("s-open", p.getJSONObject("status").getString("Ирина"))
        assertFalse(p.getJSONObject("status").has("Алексей"))
        assertEquals(1900000000000L, p.getJSONObject("reminders").getLong("Ирина"))
        assertEquals("#1e88e5", p.getJSONArray("statuses").getJSONObject(1).getString("color"))
        assertEquals("другой аккаунт", m.page("b2").getJSONObject("notes").getString("Ирина"))
        m.apply("a1", JSONObject("""{"chat":"Ирина","note":"  ","remind":0,"status":""}"""))
        val q = m.page("a1")
        assertFalse(q.getJSONObject("notes").has("Ирина") || q.getJSONObject("reminders").has("Ирина") || q.getJSONObject("status").has("Ирина"))
        m.apply("a1", JSONObject("""{"templates":[{"id":"t1","title":"","text":"Здравствуйте, {имя}!"}],"statuses":[{"id":"s-x","name":"Новый","color":"#112233"}]}"""))
        assertEquals("Здравствуйте, {имя}!", m.templates.single().text)
        // a page adds or renames, it never deletes: the default statuses stay
        assertEquals(listOf("Срочно", "Открыт", "В работе", "Ждёт клиента", "Готово", "Новый"), m.statuses.map { it.name })
    }

    @Test
    fun theOldFirstSetGrowsOnlyWhenNobodyTouchedIt() {
        fun read(first: String) = ChatMeta().apply {
            read(JSONObject("""{"statuses":[{"id":"s-open","name":"$first","color":"#3aa0ff"},{"id":"s-wait","name":"Ждёт клиента","color":"#ffa726"},{"id":"s-done","name":"Готово","color":"#66bb6a"}]}"""), merge = false)
        }.statuses.map { it.name }
        assertEquals(listOf("Срочно", "Открыт", "В работе", "Ждёт клиента", "Готово"), read("Открыт"))
        assertEquals(listOf("Лид", "Ждёт клиента", "Готово"), read("Лид"))
    }

    @Test
    fun pageListsMergeById() {
        val m = ChatMeta().apply { statuses += ChatMeta.defaultStatuses() }
        m.templates += Template("t1", "Привет", "Здравствуйте!")
        m.templates += Template("t2", "Счёт", "Счёт отправил")
        // an old page knows only t1 (renamed) and s-open (recoloured), and adds t3
        m.apply("a1", JSONObject("""{"templates":[{"id":"t1","title":"Приветствие","text":"Добрый день!"},{"id":"t3","title":"","text":"Спасибо"}],
            "statuses":[{"id":"s-open","name":"Новый","color":"#ff0000"}]}"""))
        assertEquals(listOf("t1", "t2", "t3"), m.templates.map { it.id })
        assertEquals("Добрый день!", m.templates[0].text)
        assertEquals("Приветствие", m.templates[0].title)
        assertEquals("Счёт отправил", m.templates[1].text)
        assertEquals(listOf("Срочно", "Новый", "В работе", "Ждёт клиента", "Готово"), m.statuses.map { it.name })
        assertEquals(0xFFFF0000.toInt(), m.statuses[1].color)
        // empty lists delete nothing
        m.apply("a1", JSONObject("""{"templates":[],"statuses":[]}"""))
        assertEquals(3, m.templates.size)
        assertEquals(5, m.statuses.size)
    }

    @Test
    fun remindersComeDueOnce() {
        val m = ChatMeta()
        m.reminders["a|Ирина"] = 1000L
        m.reminders["a|Павел"] = 5000L
        val told = HashMap<String, Long>()
        assertEquals(listOf("a|Ирина"), m.due(told, 2000))
        told["a|Ирина"] = 1000L
        assertTrue(m.due(told, 2000).isEmpty())
        m.reminders["a|Ирина"] = 1500L
        assertEquals(listOf("a|Ирина", "a|Павел"), m.due(told, 6000))
        assertTrue(m.isDue("a|Ирина", 2000))
    }
}
