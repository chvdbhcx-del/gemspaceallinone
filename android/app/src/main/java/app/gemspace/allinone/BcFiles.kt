package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream

/** A photo or file of a broadcast: a copy in Hivo Space's own folder, named by [id]. */
class BcFile(val id: String, val name: String, val mime: String, val size: Long)

/**
 * Photos and files of a broadcast (рассылка), the same rules as desktop/src/bcfiles.rs. The picked file is copied,
 * so a broadcast cut short by the app ending still has it. The page (shared/forward.js) asks for the bytes once
 * ("E_FILES") and puts them on Gem Space's server itself.
 */
object BcFiles {
    const val MAX_FILES = 10
    const val MAX_FILE = 30L * 1024 * 1024
    const val MAX_ALL = 100L * 1024 * 1024
    /** bytes of one part handed to the page; divisible by 3, so each part is whole base64 */
    const val PART = 750_000

    /** How many messages a chat gets: the text is the caption of a single file, and goes first before several. */
    fun messages(text: String, files: List<BcFile>): Int = if (files.size < 2) 1 else files.size + if (text.isNotBlank()) 1 else 0

    /** How long the page may take: the chat and each message confirmed, and the files uploaded first (forward.js FILE_WAIT). */
    fun patienceMs(files: List<BcFile>): Long = 65_000L + files.sumOf { 167_000L + it.size / 50 }

    fun toJson(files: List<BcFile>) = JSONArray().apply {
        files.forEach { put(JSONObject().put("id", it.id).put("name", it.name).put("mime", it.mime).put("size", it.size)) }
    }

    fun fromJson(a: JSONArray?): List<BcFile> = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }
        .map { BcFile(it.optString("id"), it.optString("name"), it.optString("mime"), it.optLong("size")) }
        .filter { ID.matches(it.id) && it.name.isNotEmpty() && it.size > 0 }.take(MAX_FILES)

    private val ID = Regex("[A-Za-z0-9_-]{1,40}")

    /** Copies a picked file; an error to show when it does not fit next to the [had] ones. */
    fun add(dir: File, id: String, name: String, mime: String, input: InputStream, had: List<BcFile>): BcFile {
        require(ID.matches(id))
        val shown = name.ifBlank { "файл" }.take(120)
        if (had.size >= MAX_FILES) throw IllegalArgumentException("Не больше $MAX_FILES файлов в сообщении")
        dir.mkdirs()
        val to = File(dir, id)
        var n = 0L
        try {
            to.outputStream().use { out ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val k = input.read(buf)
                    if (k < 0) break
                    n += k
                    if (n > MAX_FILE) throw IllegalArgumentException("Файл «$shown» больше 30 МБ")
                    out.write(buf, 0, k)
                }
            }
            if (n == 0L) throw IllegalArgumentException("Файл «$shown» пустой")
            if (had.sumOf { it.size } + n > MAX_ALL) throw IllegalArgumentException("Все файлы вместе больше 100 МБ")
        } catch (e: Exception) {
            to.delete()
            throw e
        }
        return BcFile(id, shown, mime.ifBlank { "application/octet-stream" }, n)
    }

    /** Only the files of [files] stay in the folder. */
    fun keep(dir: File, files: List<BcFile>) {
        val ids = files.map { it.id }.toSet()
        dir.listFiles()?.forEach { if (it.name !in ids) it.delete() }
    }

    /** The scripts that hand a file over to the page, one at a time: [each] answers false to stop. */
    fun parts(dir: File, f: BcFile, each: (String) -> Boolean) {
        val file = File(dir, f.id)
        val size = file.length()
        if (size <= 0) throw IllegalArgumentException("Файл «${f.name}» не найден на этом телефоне")
        file.inputStream().use { inp ->
            var at = 0L
            while (at < size) {
                val buf = ByteArray(minOf(PART.toLong(), size - at).toInt())
                var n = 0
                while (n < buf.size) { val k = inp.read(buf, n, buf.size - n); if (k < 0) throw java.io.EOFException("Файл «${f.name}» не читается"); n += k }
                val first = at == 0L
                at += n
                val b64 = java.util.Base64.getEncoder().encodeToString(buf)
                if (!each("window.__hoviBcPart && window.__hoviBcPart('${f.id}', '$b64', $first, ${at >= size});")) return
            }
        }
    }

    fun sizeText(n: Long): String = if (n < 1_048_576) "${maxOf(1, Math.round(n / 1024.0))} КБ"
        else String.format(java.util.Locale.US, "%.1f", n / 1_048_576.0).replace('.', ',') + " МБ"
}
