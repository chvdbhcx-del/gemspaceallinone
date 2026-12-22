package app.gemspace.allinone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatSortTest {
    private val statuses = listOf("s-open", "s-wait", "s-done")
    private class Chat(val name: String, val unread: Boolean = false, val status: String? = null, val labelled: Boolean = false)

    private fun sorted(s: ChatSort, vararg chats: Chat) =
        chats.map { it to s.rank(it.unread, it.status, it.labelled, statuses) }.sortedWith(compareBy(ChatSort.BY_RANK) { it.second }).map { it.first.name }

    private val chats = arrayOf(Chat("done", status = "s-done"), Chat("plain"), Chat("label", labelled = true),
        Chat("wait", status = "s-wait"), Chat("open", status = "s-open"), Chat("new", unread = true))

    @Test
    fun offKeepsTheOrderOfTime() = assertEquals(chats.map { it.name }, sorted(ChatSort(), *chats))

    @Test
    fun rulesInOrder() {
        val s = ChatSort(true)
        assertEquals(listOf("new", "open", "wait", "label", "done", "plain"), sorted(s, *chats))
        s.move(3, 0) // «Готово» — в конец goes first
        assertEquals(listOf("new", "open", "wait", "label", "plain", "done"), sorted(s, *chats))
        s.rules.first { it.rule == SortRule.UNREAD }.on = false
        assertEquals(listOf("open", "wait", "label", "plain", "new", "done"), sorted(s, *chats))
    }

    @Test
    fun readsKnownRulesOnce() {
        val s = ChatSort()
        s.read(JSONObject("""{"enabled":true,"rules":[{"id":"done","on":false},{"id":"x","on":true},{"id":"done","on":true},{"id":"unread","on":true}]}"""))
        assertTrue(s.enabled)
        assertEquals(listOf("done", "unread", "status", "labels"), s.rules.map { it.rule.id })
        assertEquals(listOf(false, true, true, true), s.rules.map { it.on })
        val back = ChatSort().apply { read(s.json()) }
        assertEquals(s.json().toString(), back.json().toString())
    }
}
