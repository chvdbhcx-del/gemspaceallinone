package app.gemspace.allinone

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** «ИИ» in a chat's header, the same cases as desktop/src/aihelp.rs. */
class AiHelpTest {
    private val gemini = Ai.Target(Ai.Provider.GEMINI, "", "gemini-flash-latest", "AIza-key")
    private fun line(out: Boolean, who: String, text: String) = JSONObject().put("out", out).put("who", who).put("text", text)

    @Test
    fun aJobOfThePageIsRead() {
        val job = JSONObject("{\"kind\":\"draft\",\"messages\":[{\"out\":false,\"who\":\"Анна\",\"text\":\"Привет\"}]}")
        assertEquals(AiHelp.Kind.DRAFT, AiHelp.kindOf(job))
        assertEquals("Анна: Привет", AiHelp.transcript(job.optJSONArray("messages")))
        assertNull(AiHelp.kindOf(JSONObject("{\"kind\":\"send\"}")))
        assertTrue(AiHelp.nonceOk("ab12"))
        assertFalse(AiHelp.nonceOk("ab');alert(1);//") || AiHelp.nonceOk(""))
    }

    @Test
    fun theTranscriptKeepsTheLastMessages() {
        val a = JSONArray()
        for (i in 0 until 40) a.put(line(i % 2 == 0, "", "m$i"))
        val t = AiHelp.transcript(a)
        assertTrue(t.startsWith("Я: m10\nСобеседник: m11"))
        assertTrue(t.endsWith("Собеседник: m39"))
        assertEquals(1203, AiHelp.transcript(JSONArray().put(line(false, "А", "я".repeat(5000)))).length)
    }

    @Test
    fun aTextRequestAsksForPlainText() {
        val (p, _) = AiHelp.textRequest(gemini, "sys", "Анна: Привет")
        assertFalse(p.body!!.has("response_format"))
        assertTrue(AiHelp.systemPrompt(AiHelp.Kind.DRAFT, "Мастер", "").contains("<persona>\nМастер"))
        assertFalse(AiHelp.systemPrompt(AiHelp.Kind.SUMMARY, "Мастер", "").contains("Мастер"))
    }

    @Test
    fun aVoiceMessageGoesToGeminiOnly() {
        val job = JSONObject().put("kind", "voice").put("mime", "audio/ogg").put("audio", "T2dn")
        assertTrue(AiHelp.voiceRequest(gemini, job).url.endsWith("/models/gemini-flash-latest:generateContent"))
        assertThrows(Ai.AiError::class.java) { AiHelp.voiceRequest(gemini.copy(provider = Ai.Provider.OPENAI), job) }
        val v = JSONObject("{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Буду в пять. \"}]}}]}")
        assertEquals("Буду в пять.", AiHelp.voiceText(v))
        assertThrows(Ai.AiError::class.java) { AiHelp.voiceText(JSONObject()) }
    }
}
