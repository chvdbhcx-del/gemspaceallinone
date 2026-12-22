package app.gemspace.allinone

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Photos and files of a broadcast, the same cases as desktop/src/bcfiles.rs. */
class BcFilesTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun file(id: String, size: Long) = BcFile(id, "$id.jpg", "image/jpeg", size)

    @Test
    fun severalFilesAreSeveralMessages() {
        assertEquals(1, BcFiles.messages("Привет", emptyList()))
        assertEquals(1, BcFiles.messages("Привет", listOf(file("a", 1))))
        assertEquals(4, BcFiles.messages("Привет", listOf(file("a", 1), file("b", 1), file("c", 1))))
        assertEquals(2, BcFiles.messages("", listOf(file("a", 1), file("b", 1))))
        assertEquals(65_000L, BcFiles.patienceMs(emptyList()))
    }

    @Test
    fun aFileIsCopiedAndHandedOverInParts() {
        val dir = tmp.newFolder()
        val f = BcFiles.add(dir, "f1", "фото.png", "image/png", ByteArray(BcFiles.PART + 1) { 7 }.inputStream(), emptyList())
        assertEquals(BcFiles.PART + 1L, f.size)
        val parts = ArrayList<String>()
        BcFiles.parts(dir, f) { parts += it; true }
        assertEquals(2, parts.size)
        assertTrue(parts[0].endsWith("true, false);") && parts[1].endsWith("'Bw==', false, true);"))
        val back = BcFiles.fromJson(JSONArray(BcFiles.toJson(listOf(f)).toString())).single()
        assertEquals(listOf("f1", "фото.png", "image/png"), listOf(back.id, back.name, back.mime))
        BcFiles.keep(dir, emptyList())
        assertEquals(0, dir.listFiles()!!.size)
        assertThrows(IllegalArgumentException::class.java) { BcFiles.parts(dir, f) { true } }
    }

    @Test
    fun whatDoesNotFitIsRefusedAndLeavesNothing() {
        val dir = tmp.newFolder()
        assertThrows(IllegalArgumentException::class.java) { BcFiles.add(dir, "f1", "a", "", ByteArray(0).inputStream(), emptyList()) }
        assertThrows(IllegalArgumentException::class.java) { BcFiles.add(dir, "f2", "a", "", ByteArray(9).inputStream(), listOf(file("x", BcFiles.MAX_ALL))) }
        assertThrows(IllegalArgumentException::class.java) { BcFiles.add(dir, "f3", "a", "", ByteArray(9).inputStream(), List(10) { file("x$it", 1) }) }
        assertEquals(0, dir.listFiles()!!.size)
        assertFalse(BcFiles.fromJson(JSONArray("[{\"id\":\"../x\",\"name\":\"a\",\"size\":1}]")).isNotEmpty())
    }
}
