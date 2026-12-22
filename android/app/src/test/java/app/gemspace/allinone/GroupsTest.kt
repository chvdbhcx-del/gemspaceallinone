package app.gemspace.allinone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class GroupsTest {
    private val known = setOf("a", "b", "c")

    private fun groups(list: String, current: String = "") = Groups().also { it.read(JSONObject("""{"list":$list,"current":"$current"}"""), known) }

    @Test
    fun anAccountIsInOneGroupAndUnknownOnesGo() {
        val g = groups("""[{"id":"g1","name":"Работа","accounts":["a","gone"]},{"id":"g2","name":" ","color":"red","accounts":["b","a"],"quiet_from":"7:5"},{"id":"g1"},{"id":"<b>"}]""", "old")
        assertEquals(listOf("g1", "g2"), g.list.map { it.id })
        assertEquals(listOf(listOf("a"), listOf("b")), g.list.map { it.accounts.toList() })
        assertEquals("Группа 2", g.list[1].name)
        assertEquals(Store.COLORS[1], g.list[1].color)
        assertEquals("07:05", g.list[1].quietFrom)
        assertEquals("", g.current)
        val again = Groups().also { it.read(g.json(), known) }
        assertEquals(g.json().toString(), again.json().toString())
    }

    @Test
    fun thePickedGroupFiltersAndGivesWayToAnAccountOutsideIt() {
        val g = groups("""[{"id":"g1","accounts":["a"]},{"id":"g2","accounts":["b"]}]""", "g1")
        assertEquals(listOf(true, false, false), listOf("a", "b", "c").map(g::shows))
        g.put("c", "g1")
        assertEquals(true, g.shows("c"))
        g.put("a", "")
        assertNull(g.of("a"))
        g.reveal("c")
        assertEquals("g1", g.current)
        g.reveal("b")
        assertEquals("", g.current)
    }

    @Test
    fun aGroupCanBeSilentOrHaveHoursOfItsOwn() {
        val g = groups("""[{"id":"g1","accounts":["a"],"quiet":true},{"id":"g2","accounts":["b"],"notify":false}]""")
        val common = Settings()
        assertEquals(listOf(false, true), listOf(60, 12 * 60).map { g.notifies("a", common, it) })
        assertEquals(false, g.notifies("b", common, 12 * 60))
        assertEquals(true, g.notifies("c", common, 60))
        common.notifications = false
        assertEquals(false, g.notifies("a", common, 12 * 60))
    }

    @Test
    fun aBackupCarriesTheGroupsWithTheNewIds() {
        val file = """{"app":"hovi-space","format":1,"platform":"windows","accounts":[{"id":"../x","name":"Опт","color":"#7e57c2"}],
            "groups":{"list":[{"id":"g1","name":"Работа","color":"#3aa0ff","accounts":["../x"]}],"current":"g1"}}"""
        val g = Groups()
        Backup.restore(file, mutableListOf(), Settings(), mutableListOf(), mutableMapOf(), groups = g) { "fresh" }
        assertEquals(listOf("fresh"), g.list.single().accounts.toList())
        assertEquals("g1", g.current)
    }
}
