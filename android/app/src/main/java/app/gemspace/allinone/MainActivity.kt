package app.gemspace.allinone

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.view.MotionEvent
import android.view.animation.PathInterpolator
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.ScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.PopupMenu
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

/**
 * One WebView per Gem Space account, each in its own WebView profile (own cookies and storage),
 * with a strip of accounts on top. The Gem Space web app itself is loaded unmodified.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var store: Store
    private val proxy by lazy { Proxy.of(this) }
    private lateinit var strip: LinearLayout
    private lateinit var pages: FrameLayout
    private lateinit var welcome: View
    private lateinit var welcomeContent: LinearLayout
    private lateinit var appRoot: LinearLayout
    /** a thin accent line under the bar while the open account's page loads */
    private lateinit var pageProgress: android.widget.ProgressBar
    /** accounts whose page is between onPageStarted and onPageFinished */
    private val loadingPages = HashSet<String>()

    /** loaded (awake) accounts; access order = least recently used first */
    private val views = LinkedHashMap<String, WebView>(16, 0.75f, true)
    /** accounts whose Gem Space page has finished loading (a broadcast waits for it after waking one) */
    private val pageReady = HashSet<String>()
    /** accounts whose page has sent its chat list since it started loading: Gem Space's stores are filled then
     *  (a broadcast sent in the background waits for it) */
    private val chatsSeen = HashSet<String>()
    private val unread = HashMap<String, Int>()
    /** unread messages of personal chats only (shared/forward.js), for accounts set to «Только личные сообщения» */
    private val personal = HashMap<String, Int>()
    /** the number on an account's tile: everything unread, or personal chats only once its page counted them */
    private fun counted(a: Account): Int {
        val all = unread[a.id] ?: 0
        return if (a.personalOnly) personal[a.id] ?: all else all
    }
    private val attention = HashSet<String>()
    /** new messages of all accounts, from their notifications (Feed.kt) */
    private val feed = Feed()
    /** The chat list each account's page shows (read only, shared/chats.js), for "Все чаты". */
    private val chats = mutableMapOf<String, List<ChatRow>>()
    private var feedTab = "all"
    private var listOpen = false
    /** a chat opened from "Все чаты": Back returns to the list */
    private var backToList = false
    private var listQuery = ""
    private var chatFilter: String? = null
    private var listRefreshPending = false
    private val listShown = HashSet<String>()
    private lateinit var listPanel: LinearLayout
    private lateinit var listTabs: FrameLayout
    private lateinit var listSearch: EditText
    private lateinit var listSearchRow: LinearLayout
    private lateinit var listChips: LinearLayout
    private lateinit var listRows: LinearLayout
    private lateinit var listScroll: ScrollView
    /** chat pictures decoded from the pages' data URLs, at most 8 MB of them */
    private val avatars = object : android.util.LruCache<String, android.graphics.Bitmap>(8 * 1024 * 1024) {
        override fun sizeOf(key: String, value: android.graphics.Bitmap) = value.byteCount
    }
    /** each account's own picture for its tile: account id -> (its data URL, the picture) */
    private val accountAvatars = HashMap<String, Pair<String, android.graphics.Bitmap>>()
    /** pictures being decoded and the image views waiting for them */
    private val avatarWaiters = HashMap<String, MutableList<ImageView>>()
    private val avatarsFailed = HashSet<String>()
    private val avatarPoolLazy = lazy { java.util.concurrent.Executors.newFixedThreadPool(3) }
    private val avatarPool by avatarPoolLazy
    /** the floating glass capsule at the bottom (Чаты, Функции, Настройки), as on the Hivo iPhone sites */
    private lateinit var dock: FrameLayout
    private lateinit var dockRow: LinearLayout
    /** the pill under the chosen capsule button; it slides from button to button */
    private lateinit var dockInd: View
    private var dockIndAt = -1
    private var dockAway = false
    private var imeShown = false
    /** accounts whose page shows an open chat (its message field at the bottom, inject.js): the capsule steps aside */
    private val chatOpen = HashSet<String>()
    /** the «Функции» menu over the capsule, while it is open */
    private var fmenu: android.app.Dialog? = null
    /** the fade under the capsule, and the frame that holds the pages and the capsule */
    private var dockFade: View? = null
    private var stageRef: FrameLayout? = null
    /** the capsule's own window and its live glass: a small blurred copy of the page under it */
    private var dockPopup: android.widget.PopupWindow? = null
    private var dockPic: androidx.core.graphics.drawable.RoundedBitmapDrawable? = null
    private var dockShot: android.graphics.Bitmap? = null
    private var dockCapturing = false
    private var dockCapturePosted = false
    private var dockCapturedAt = 0L
    private var shownFeed = 0
    private var shownInbox = 0
    private var shownBcLive = false
    private var resumed = false
    /** «Блокировка» (Lock.kt) and its screen while it is shown */
    private val lock by lazy { Lock.of(this) }
    private var lockScreen: LockScreen? = null
    /** the app crashed again and again just before this start (CrashGuard): only the open account wakes, and the
     *  after-hours text, the AI replies, «Автоповтор» and the patrol wait until the next start */
    private var safeMode = false

    // what the bar and the page showed last time, so only real changes animate
    private val shownUnread = HashMap<String, Int>()
    private val shownTiles = HashSet<String>()
    private var shownActive: String? = null
    private var shownPage: String? = null

    private val fontBold: Typeface? by lazy { ResourcesCompat.getFont(this, R.font.nunito_bold) }
    private val fontHeavy: Typeface? by lazy { ResourcesCompat.getFont(this, R.font.nunito_extrabold) }

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingPermission: PermissionRequest? = null

    private val multiProfile by lazy { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }
    private val injectJs by lazy {
        // inject.js reroutes notifications; chats.js (shared with Windows) reads the chat list for "Все чаты";
        // crm.js puts statuses, reminders, notes and templates into Gem Space's own menus;
        // folders.js adds the «Все / Личные» tabs above Gem Space's chat list
        // each file in its own try, so one that fails does not stop the others
        listOf("inject.js", "chats.js", "crm.js", "forward.js", "folders.js", "motion.js").joinToString("\n") { f ->
            "try {\n" + assets.open(f).bufferedReader().use { it.readText() } + "\n} catch (e) { console.error('Hivo Space $f', e); }"
        }
    }

    private val pickFiles = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }

    private val askMedia = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val req = pendingPermission ?: return@registerForActivityResult
        pendingPermission = null
        val ok = req.resources.filter { r ->
            when (r) {
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> granted[Manifest.permission.RECORD_AUDIO] ?: hasPerm(Manifest.permission.RECORD_AUDIO)
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> granted[Manifest.permission.CAMERA] ?: hasPerm(Manifest.permission.CAMERA)
                else -> false
            }
        }
        if (ok.isEmpty()) req.deny() else req.grant(ok.toTypedArray())
    }

    /** the request came from the settings switch: when Android no longer shows its dialog, open the app's notification settings */
    private var notifAskedFromSettings = false
    private val askNotifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted && notifAskedFromSettings) {
            try {
                startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName))
            } catch (e: ActivityNotFoundException) { }
        }
        notifAskedFromSettings = false
    }

    // "Резервная копия" in settings: the system file picker, so the file goes wherever the user wants (Files, Drive)
    private val backupSave = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.openOutputStream(uri, "wt")?.use {
                it.write(Backup.write(store.accounts, store.settings, store.labels, store.chatLabels, store.meta, BackupAuto(store.night, store.ai, store.repeat), store.groups).toByteArray())
            }
            Toast.makeText(this, "Резервная копия сохранена", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Не удалось сохранить: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    // «Добавить фото или файл» of a broadcast: the open form takes what was picked
    private var bcPicked: ((List<Uri>) -> Unit)? = null
    private val bcPick = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris -> bcPicked?.invoke(uris) }
    // «Из файла» of «По номерам»: a list of phone numbers
    private var numsPicked: ((Uri) -> Unit)? = null
    private val numsPick = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> if (uri != null) numsPicked?.invoke(uri) }

    private val backupOpen = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            val text = contentResolver.openInputStream(uri)?.use { inp ->
                val bytes = inp.readBytes()
                if (bytes.size > 5_000_000) throw IllegalArgumentException("Файл слишком большой для резервной копии Hivo Space")
                String(bytes)
            } ?: return@registerForActivityResult
            val (added, updated) = Backup.restore(text, store.accounts, store.settings, store.labels, store.chatLabels, store.meta, BackupAuto(store.night, store.ai, store.repeat), store.groups) { store.newId() }
            store.save()
            views.values.forEach { it.settings.textZoom = store.settings.uiScale }
            enforceSleep(); updateKeepAlive(); render(); refreshList()
            HvDialog(this)
                .setTitle("Восстановлено")
                .setMessage(when {
                    added == 0 && updated == 0 -> "В файле нет аккаунтов, восстановлены настройки, метки и шаблоны."
                    added == 0 -> "Обновлено аккаунтов: $updated."
                    updated == 0 -> "Добавлено аккаунтов: $added. В них нужно войти заново."
                    else -> "Добавлено аккаунтов: $added, обновлено: $updated. В новые нужно войти заново."
                })
                .setPositiveButton("Понятно", null)
                .show()
        } catch (e: Exception) {
            Toast.makeText(this, e.message ?: "Не удалось прочитать файл", Toast.LENGTH_LONG).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        safeMode = !demo && CrashGuard.inLoop(this)
        if (demo) Demo.fill(store, chats, feed, unread, attention, intent.getStringExtra("demo").orEmpty())
        Notifier.ensureChannels(this)
        buildUi()

        if (!demo && Build.VERSION.SDK_INT >= 33 && !hasPerm(Manifest.permission.POST_NOTIFICATIONS)) {
            askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (!demo && !multiProfile && store.accounts.size > 1) {
            HvDialog(this)
                .setTitle("Обновите Android System WebView")
                .setMessage("Для нескольких аккаунтов нужен Android System WebView версии 128 или новее. Пока работает только первый аккаунт. Обновите его в Google Play.")
                .setPositiveButton("Понятно", null)
                .show()
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (fmenu != null) { closeFmenu(); return }
                if (listOpen) { closeList(); return }
                if (backToList) { openList(); return }
                val wv = store.active?.let { views[it] }
                if (wv != null && wv.canGoBack()) wv.goBack() else moveTaskToBack(true)
            }
        })

        // with a proxy set no page goes online before the proxy is in place (loadGem)
        if (!demo && !proxy.ready) applyProxy()

        val start = intent.getStringExtra(Notifier.EXTRA_ACCOUNT)?.takeIf { store.find(it) != null }
            ?: store.active?.takeIf { store.find(it) != null }
            ?: store.accounts.firstOrNull()?.id
        if (start != null) switchTo(start) else render()
        // "Не усыплять" accounts load too, hidden and one after another, so they get messages from the start
        if (!demo && !safeMode) store.accounts.filter { it.pinned && it.id != start }.forEachIndexed { k, a -> bcHandler.postDelayed({ wakeHidden(a.id) }, 1500L * (k + 1)) }
        // cloud updates: a newer release is offered once (Updater.kt)
        if (!demo) bcHandler.postDelayed({ if (!isFinishing && !lock.locked) Updater.checkQuietly(this) }, 15_000)
        if (demo) bcHandler.postDelayed({ if (!isFinishing) demoScreen(intent.getStringExtra("screen").orEmpty()) }, 900)
        shownConfig = configKey(resources.configuration)
        updateKeepAlive()
        bcHandler.postDelayed(remindTick, 3_000)
        bcHandler.postDelayed(repeatTick, 30_000)
        if (!demo) bcHandler.postDelayed(patrolTick, 20_000)
        openChatFrom(intent)
        if (safeMode) Toast.makeText(this, "Hivo Space несколько раз закрывался с ошибкой. Пока открыт только этот аккаунт, Автоответы и Автоповтор на паузе до следующего запуска", Toast.LENGTH_LONG).show()
        if (!demo) bcRestore()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(Notifier.EXTRA_ACCOUNT)?.let { if (store.find(it) != null) switchTo(it) }
        openChatFrom(intent)
    }

    /** A reminder's notification names its chat: open it, once the account's page has its list. */
    private fun openChatFrom(intent: Intent?) {
        val account = intent?.getStringExtra(Notifier.EXTRA_ACCOUNT) ?: return
        val chat = intent.getStringExtra(Notifier.EXTRA_CHAT) ?: return
        intent.removeExtra(Notifier.EXTRA_CHAT)
        if (store.find(account) == null) return
        if (listOpen) closeList()
        backToList = true
        val key = "$account|$chat"
        if (meta.isDue(key)) { meta.reminders.remove(key); saveMeta() }
        val gen = ++chatOpenGen
        var waited = 0
        // the page needs its chat list first: asked every 500 ms for up to 30 s
        val tryOpen = object : Runnable {
            override fun run() {
                if (isDestroyed || gen != chatOpenGen || store.active != account) return
                if ((account !in pageReady || chats[account].isNullOrEmpty()) && waited < 30_000) { waited += 500; bcHandler.postDelayed(this, 500); return }
                openChat(account, chat)
            }
        }
        tryOpen.run()
    }

    /** a newer chat to open from a notification cancels the wait of the one before */
    private var chatOpenGen = 0

    override fun onStart() {
        super.onStart()
        lock.screen(true)
        syncLock()
    }

    override fun onStop() {
        lock.screen(false)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        watchFrom = android.os.SystemClock.elapsedRealtime()
        if (Build.VERSION.SDK_INT < 33) window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        seen()
    }

    /** The user looks at the open account: its new messages are seen (not while the password screen covers it). */
    private fun seen() {
        if (!lock.locked) store.active?.let { attention.remove(it); Notifier.cancel(this, it) }
        render()
    }

    // ---------- «Блокировка» (Lock.kt) ----------

    /** Shows or takes away the password screen. Under it the page is transparent, not hidden: the accounts go on. */
    private fun syncLock() {
        val locked = lock.locked
        appRoot.alpha = if (locked) 0f else 1f
        dockPopup?.contentView?.alpha = if (locked) 0f else 1f
        lockChanged()
        if (!locked) {
            lockScreen?.dismiss()
            lockScreen = null
        } else if (lockScreen == null) {
            closeFmenu(now = true)
            val screen = LockScreen(this, lock::open) {
                lockScreen = null
                syncLock()
                seen()
            }
            lockScreen = screen
            // after the capsule's window (buildUi posts it), so that this one is on top
            appRoot.post { if (lockScreen === screen && !isDestroyed && !isFinishing) screen.show() }
        }
    }

    private fun lockNow() {
        lock.lockNow()
        syncLock()
    }

    /** With a password set, the list of recent apps does not show what was on the screen. */
    private fun lockChanged() {
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(!lock.on)
    }

    override fun onPause() {
        super.onPause()
        // before Android 13 only a secure window stays out of the recent apps' pictures; on the screen it is an
        // ordinary one again, so the user's own screenshots work
        if (Build.VERSION.SDK_INT < 33 && lock.on) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        resumed = false
        pausedAt = System.currentTimeMillis()
    }

    // ---------- «Автоответ в нерабочее время» (Night.kt) ----------

    /** when Hivo Space last left the screen (0 = on screen since the start) */
    private var pausedAt = 0L
    /** tokens of the after-hours texts in flight → (account, chat key) (bridge "sent") */
    private val nightTokens = HashMap<String, Pair<String, String>>()

    /** A new message in a chat of [account] (bridge "notify"): at night, with Hivo Space off the screen, the ready
     *  text goes to that chat once per night, in the background. True: the chat has this night's text (now or
     *  before), the AI keeps quiet there till the morning. */
    private fun nightReply(account: String, chat: String, kind: String): Boolean {
        val c = store.night
        // where the AI answers, the ready text keeps out: one of the two, never both
        if (safeMode || !c.enabled || chat.isBlank() || aiCovers(store.ai, account, store.aiKey.isNotEmpty())) return false
        val now = System.currentTimeMillis()
        val away = c.awayMin == 0 || (!resumed && pausedAt > 0 && now - pausedAt >= c.awayMin * 60_000L) || (!resumed && pausedAt == 0L)
        val localMin = Math.floorDiv(now + java.util.TimeZone.getDefault().getOffset(now), 60_000L)
        val key = "$account|$chat"
        val night = nightDecide(c, kind, key, away, localMin, store.nightDone)
            ?: return nightAnswered(c, kind, key, localMin, store.nightDone)
        if (hourWait(sentAt[account].orEmpty(), now) > 0 || store.sentToday(account) >= store.settings.bcLimit) return false
        if (!views.containsKey(account)) return false
        store.nightDone.entries.removeAll { it.value < night - 1 }
        store.nightDone[key] = night
        store.save()
        val token = "n" + store.newId()
        nightTokens[token] = account to key
        // a short pause, as a person would take
        bcHandler.postDelayed({ if (!sendBg(account, chat, nightText(c, account), token)) nightResult(token, false, "Аккаунт не загружен") }, 4_000)
        // no answer: it may still have gone out, the chat stays answered for this night
        bcHandler.postDelayed({ nightResult(token, false, NO_ANSWER) }, 70_000)
        return true
    }

    /** The page's answer for an after-hours text; false when [token] is not one. */
    private fun nightResult(token: String, ok: Boolean, error: String): Boolean {
        val (account, key) = nightTokens.remove(token) ?: return false
        val gone = ok || mayHaveGone(error)
        // it surely did not go: the chat's next message tonight gets the text
        if (!gone) store.nightDone.remove(key)
        journal(if (gone) "plain" else "auto_error", account, key.substringAfter('|'), if (gone) nightText(store.night, account) else error)
        if (gone) countSent(account)
        return true
    }

    /** Writes down what went out by itself (Journal.kt); the open «Автоответы» or «Автоповтор» shows it at once. */
    private fun journal(what: String, account: String, chat: String, text: String) {
        store.journal.add(System.currentTimeMillis(), what, account, chat, text)
        store.save()
        moduleRefresh?.invoke()
    }

    /** Away from Hivo Space for [min] minutes (0 = always). */
    private fun awayFor(min: Int): Boolean {
        if (min == 0) return true
        if (resumed) return false
        return pausedAt == 0L || System.currentTimeMillis() - pausedAt >= min * 60_000L
    }

    /** Sends [text] to [chat] of [account] in the background; the page answers with "sent" for [token]. */
    private fun sendBg(account: String, chat: String, text: String, token: String, since: Long = 0): Boolean {
        val wv = views[account] ?: return false
        val q = { v: String -> JSONObject.quote(v) }
        wv.evaluateJavascript(
            "if (window.__hoviSendBg) window.__hoviSendBg(${q(chat)}, ${q(text)}, ${q(token)}, [], $since); " +
                "else if (window.__gemspaceSent) window.__gemspaceSent({ token: ${q(token)}, ok: false, error: 'E_NOBG' });", null)
        return true
    }

    // ---------- «Ответы ИИ» (AiReply.kt, Ai.kt, AiNet.kt) ----------

    /** each chat's recent messages, "<account>|<chat>" → oldest first (only while the app runs) */
    private val aiHistory = HashMap<String, MutableList<Ai.ChatMsg>>()
    /** the newest message of each chat: a reply is only sent for it */
    private val aiTurn = HashMap<String, Int>()
    private class AiSent(val account: String, val chat: String, val text: String, val handoff: Boolean, val reason: String)
    /** the AI's texts in flight, by token */
    private val aiTokens = HashMap<String, AiSent>()
    /** chats ("<account>|<chat>") whose answer the AI is working on: their accounts stay awake */
    private val aiPending = HashSet<String>()
    /** why the AI could not answer last time, for the settings; "" once it answered */
    private var aiProblem = ""
    private var aiProblemTold = 0L
    private val aiPool = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val aiHelpPool = java.util.concurrent.Executors.newSingleThreadExecutor()

    private fun aiKeyPlain(): String = store.aiKey.takeIf { it.isNotEmpty() }?.let { Secret.open(it) } ?: ""

    /** A new message (bridge "notify") the after-hours text did not take: the AI answers it after a short pause. */
    private fun aiReply(account: String, chat: String, kind: String, body: String) {
        val c = store.ai
        if (safeMode || !c.enabled || account in c.off || chat.isBlank() || body.isBlank()) return
        val key = "$account|$chat"
        val now = System.currentTimeMillis()
        val skip = aiSkip(c, kind, awayFor(c.awayMin), store.aiKey.isNotEmpty(), store.aiHandoff[key], now)
        if (skip != null) return
        aiRemember(aiHistory.getOrPut(key) { mutableListOf() }, Ai.ChatMsg(false, body))
        val turn = (aiTurn[key] ?: 0) + 1
        aiTurn[key] = turn
        aiPending += key
        bcHandler.postDelayed({ aiAsk(account, chat, key, turn) }, c.pauseS * 1000L)
    }

    private fun aiAsk(account: String, chat: String, key: String, turn: Int) {
        if (isDestroyed || aiTurn[key] != turn) return
        val c = store.ai
        val provider = Ai.Provider.of(c.provider)
        val history = aiHistory[key]?.toList()
        if (provider == null || history == null ||
            hourWait(sentAt[account].orEmpty(), System.currentTimeMillis()) > 0 || store.sentToday(account) >= store.settings.bcLimit ||
            store.aiSentToday(account) >= c.dailyLimit) { aiPending -= key; return }
        val target = Ai.Target(provider, c.baseUrl, c.model, aiKeyPlain())
        val persona = c.persona; val knowledge = c.knowledge
        aiPool.execute {
            val r = runCatching { AiNet.ask(target, persona, knowledge, history) }
            bcHandler.post {
                if (isDestroyed || aiTurn[key] != turn) return@post
                aiPending -= key
                val reply = r.getOrElse { e ->
                    android.util.Log.w("HivoSpace", "AI: ${e.message}")
                    aiFailed(account, chat, Ai.explain(e.message ?: "Ошибка"))
                    return@post
                }
                aiProblem = ""
                val handoff = reply.handoff || reply.reply.isBlank()
                val text = if (handoff) store.ai.handoffText.ifBlank { Ai.HANDOFF_TEXT } else reply.reply
                // marked now, so a message that comes while the text goes out starts no second answer
                if (handoff) { store.aiHandoff[key] = System.currentTimeMillis(); store.save() }
                val token = "i" + store.newId()
                aiTokens[token] = AiSent(account, chat, text, handoff, reply.reason)
                if (!sendBg(account, chat, text, token)) aiResult(token, false, "Аккаунт не загружен")
                else bcHandler.postDelayed({ aiResult(token, false, NO_ANSWER) }, 70_000)
            }
        }
    }

    /** accounts whose page waits for an answer of «ИИ» in a chat's header */
    private val aiHelping = HashSet<String>()

    /** «ИИ» in a chat's header (shared/crm.js): the text for the page that asked, nothing goes to the chat. */
    private fun aiHelp(id: String, nonce: String, job: JSONObject?) {
        if (!AiHelp.nonceOk(nonce) || store.find(id) == null) return
        fun answer(ok: Boolean, text: String) {
            views[id]?.evaluateJavascript("window.__hoviAiDone && window.__hoviAiDone('$nonce', $ok, ${JSONObject.quote(text)})", null)
        }
        val c = store.ai
        val provider = Ai.Provider.of(c.provider)
        if (job == null || provider == null) return answer(false, "ИИ сейчас недоступен")
        if (!aiHelping.add(id)) return answer(false, "ИИ ещё отвечает на прошлый вопрос. Подождите немного")
        val target = Ai.Target(provider, c.baseUrl, c.model, aiKeyPlain())
        val persona = c.persona; val knowledge = c.knowledge
        // not aiPool: a client's answer does not wait for this, nor this for it
        aiHelpPool.execute {
            val r = runCatching { AiHelp.run(target, persona, knowledge, job) }
            bcHandler.post {
                aiHelping -= id
                if (isDestroyed) return@post
                r.onSuccess { answer(true, it) }.onFailure { answer(false, Ai.explain(it.message ?: "Ошибка")) }
            }
        }
    }

    /** The AI did not answer a client: said in the settings, and by a notification at most once an hour. */
    private fun aiFailed(account: String, chat: String, why: String) {
        aiProblem = why
        journal("auto_error", account, chat, why)
        val now = System.currentTimeMillis()
        if (demo || now - aiProblemTold < 3_600_000L) return
        aiProblemTold = now
        store.find(account)?.let { Notifier.reminder(this, it, chat, "ИИ не ответил: $why", "Ответы ИИ") }
    }

    /** The page's answer for an AI text; false when [token] is not one. */
    private fun aiResult(token: String, ok: Boolean, error: String): Boolean {
        val t = aiTokens.remove(token) ?: return false
        val key = "${t.account}|${t.chat}"
        val gone = ok || mayHaveGone(error)
        if (gone) {
            store.aiSent[t.account] = store.aiSentToday(t.account) + 1
            journal(if (t.handoff) "hand" else "ai", t.account, t.chat, t.text)
            countSent(t.account)
            aiRemember(aiHistory.getOrPut(key) { mutableListOf() }, Ai.ChatMsg(true, t.text))
        }
        if (t.handoff) {
            // the client was not told that a person will answer: the chat is not handed over
            if (!gone) { store.aiHandoff.remove(key); store.save() }
            store.find(t.account)?.let { a -> if (!demo) Notifier.reminder(this, a, t.chat, "ИИ передал диалог вам" + if (t.reason.isNotBlank()) ": ${t.reason}" else "", "Ответы ИИ") }
        } else if (!gone) aiFailed(t.account, t.chat, dupText(error).replace(Regex("^E_[A-Z0-9_]+:\\s*"), "").ifBlank { "сообщение не отправлено" })
        return true
    }

    /** An answer of ours is on its way in a chat of [id] (after-hours text, AI, repeat): the page must stay loaded. */
    private fun answering(id: String): Boolean = nightTokens.values.any { it.first == id } || aiTokens.values.any { it.account == id } ||
        repeatTokens.values.any { it.account == id } || aiPending.any { it.startsWith("$id|") }

    // ---------- «Автоповтор» (Repeat.kt) ----------

    /** the repeats in flight, by token */
    private val repeatTokens = HashMap<String, RepeatTrack>()
    /** accounts whose last repeat could not go → when to try again */
    private val repeatHold = HashMap<String, Long>()

    /** Every minute: the broadcast messages nobody answered whose time came go once more, one per account a minute. */
    private val repeatTick = object : Runnable {
        override fun run() {
            repeatCheck()
            bcHandler.postDelayed(this, 60_000)
        }
    }

    private fun repeatCheck() {
        if (demo || safeMode) return
        val c = store.repeat
        val now = System.currentTimeMillis()
        val minute = Math.floorMod(Math.floorDiv(now + java.util.TimeZone.getDefault().getOffset(now), 60_000L), 1440L).toInt()
        val due = store.repeatBook.due(c, now, minute)
        if (due.isEmpty()) return
        val today = java.time.LocalDate.now().toString()
        val busy = HashSet<String>()
        for (t in due) {
            if (store.find(t.account) == null) { store.repeatBook.finish(t.account, t.chat); continue }
            if (t.account in busy || views[t.account] == null || bc?.done == false || (repeatHold[t.account] ?: 0L) > now) continue
            if (hourWait(sentAt[t.account].orEmpty(), now) > 0 || store.sentToday(t.account) >= store.settings.bcLimit) continue
            if (!store.repeatBook.take(t.account, today, c.dailyLimit)) continue
            busy += t.account
            // done before it goes: an app that ends now never sends it twice; a clear refusal puts it back
            store.repeatBook.finish(t.account, t.chat)
            val token = "r" + store.newId()
            repeatTokens[token] = t
            if (!sendBg(t.account, t.chat, c.textFor(t.text), token, t.at)) repeatResult(token, false, "Аккаунт не загружен")
            else bcHandler.postDelayed({ repeatResult(token, false, NO_ANSWER) }, 70_000)
        }
        store.save()
    }

    /** The page's answer for a repeat; false when [token] is not one. */
    private fun repeatResult(token: String, ok: Boolean, error: String): Boolean {
        val t = repeatTokens.remove(token) ?: return false
        val gone = ok || mayHaveGone(error)
        val answered = error.startsWith("E_ANSWERED")
        journal(if (gone) "repeat" else if (answered) "repeat_off" else "repeat_error", t.account, t.chat,
            if (gone) store.repeat.textFor(t.text) else error.removePrefix("E_ANSWERED: "))
        if (gone) countSent(t.account)
        else if (worthRetry(error)) {
            store.repeatBook.putBack(t, java.time.LocalDate.now().toString())
            repeatHold[t.account] = System.currentTimeMillis() + REPEAT_RETRY_MS
            store.save()
        }
        return true
    }

    /** The night mode and the font scale the bar was built for (the activity handles these changes itself). */
    private var shownConfig = ""

    private fun configKey(c: android.content.res.Configuration) =
        "${c.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK}|${c.fontScale}|${c.densityDpi}" +
            if (Build.VERSION.SDK_INT >= 31) "|${c.fontWeightAdjustment}" else ""

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        val key = configKey(newConfig)
        if (key == shownConfig) return
        shownConfig = key
        rebuildUi()
    }

    /** Builds the bar, the list and the welcome screen again in the new colours and sizes; the account pages
     *  are only moved over, never reloaded. */
    private fun rebuildUi() {
        val kept = views.values.toList()
        kept.forEach { pages.removeView(it) }
        val wasOpen = listOpen
        closeFmenu(now = true)
        buildUi()
        val page = ContextCompat.getColor(this, R.color.page)
        kept.forEach { wv ->
            wv.setBackgroundColor(page)
            pages.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        shownBar = 0
        shownPage = null
        listSearch.setText(listQuery)
        if (wasOpen) { listPanel.visibility = View.VISIBLE; fillList() }
        render()
        // the password screen too, in the new colours and over the new capsule
        lockScreen?.dismiss()
        lockScreen = null
        syncLock()
    }

    override fun onDestroy() {
        lockScreen?.dismiss()
        lockScreen = null
        closeFmenu(now = true)
        try { dockPopup?.dismiss() } catch (_: Exception) {}
        dockPopup = null
        bcHandler.removeCallbacksAndMessages(null)
        aiPool.shutdownNow()
        aiHelpPool.shutdownNow()
        // answer what the pages still wait for while they exist
        pendingPermission?.deny()
        pendingPermission = null
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        // a WebView is destroyed only after it has left the view tree (WebView.destroy docs)
        views.values.forEach { pages.removeView(it); it.destroy() }
        views.clear()
        if (avatarPoolLazy.isInitialized()) avatarPool.shutdownNow()
        stopService(Intent(this, KeepAliveService::class.java))
        super.onDestroy()
    }

    /** Debug builds: made-up accounts for UI screenshots on an emulator (Demo.kt, .github/workflows/ui-shots.yml). */
    private val demo by lazy { BuildConfig.DEBUG && intent?.getStringExtra("demo") != null }

    private fun demoJournal() {
        val now = System.currentTimeMillis()
        val j = store.journal
        j.add(now - 40_000_000L, "plain", "a2", "Светлана", nightText(store.night))
        j.add(now - 5_000_000L, "repeat", "a1", "Лиза", REPEAT_TEXT)
        j.add(now - 2_000_000L, "hand", "a2", "Денис Карпов", "Передал ваш вопрос менеджеру.")
        j.add(now - 700_000L, "ai", "a1", "Ирина Морозова", "Доставка по городу 300 ₽. Оформить заказ?")
        store.aiHandoff["a2|Денис Карпов"] = now - 2_000_000L
        store.repeatBook.waiting["a2|Павел"] = RepeatTrack("a2", "Павел", "Здравствуйте, Павел! Прислать прайс?", now - 30_000_000L)
    }

    /** Opens one screen of the demo for its screenshot. */
    private fun demoScreen(screen: String) {
        val a = store.accounts.getOrNull(0) ?: return
        val b = store.accounts.getOrNull(1) ?: a
        when (screen) {
            "list" -> { feedTab = "all"; openList() }
            "feed" -> { feedTab = "new"; openList() }
            "settings" -> openSettings()
            "fmenu" -> { feedTab = "all"; openList(); bcHandler.postDelayed({ openFmenu() }, 400) }
            "add" -> editAccount(null)
            "edit" -> editAccount(b)
            "menu" -> strip.getChildAt(1)?.let { accountMenu(it, b) }
            "remove" -> confirmRemove(b)
            "auto" -> { store.night.enabled = true; store.ai.enabled = true; store.repeat.enabled = true; demoJournal(); autoPage() }
            "autoai" -> { store.night.enabled = true; store.ai.enabled = true; demoJournal(); autoPage(kind = 1) }
            "autochats" -> { store.ai.enabled = true; demoJournal(); autoPage(tab = 1) }
            "autolog" -> { demoJournal(); autoPage(tab = 2) }
            "repeat" -> { store.repeat.enabled = true; demoJournal(); repeatPage() }
            "repeatwait" -> { store.repeat.enabled = true; demoJournal(); repeatPage(1) }
            "lock" -> LockScreen(this, { "Неверный пароль" }, {}).show()
            "lockset" -> openSettings("lock")
            "proxy" -> openSettings("proxy")
            "lockpass" -> { openSettings("lock"); passwordDialog("Пароль на Hivo Space", "Сохранить", fresh = true, { _, _ -> null }) {} }
            "groups", "group", "grouped" -> {
                store.groups.list += Group("g1", "Работа", Store.COLORS[0], mutableListOf("a1", "a2", "a3"), quiet = true)
                store.groups.list += Group("g2", "Личное", Store.COLORS[4], mutableListOf("a6"), notify = false)
                when (screen) {
                    "groups" -> openSettings("groups")
                    "group" -> editGroup(store.groups.list[0]) {}
                    else -> { store.groups.current = "g1"; feedTab = "all"; openList() }
                }
            }
            "quiet" -> { store.settings.quiet = true; openSettings() }
            "sort" -> { store.settings.chatSort.enabled = true; feedTab = "all"; openList(); openSettings("sort") }
            "sorted" -> { store.settings.chatSort.enabled = true; feedTab = "all"; openList() }
            "clear" -> { feedTab = "new"; openList(); listChips.getChildAt(0)?.performClick() }
            "search" -> { feedTab = "all"; openList(); listSearch.setText("ъъъ") }
            "bcrun" -> {
                bc = Bc(chats.flatMap { (id, l) -> l.map { BcItem(id, it.name) } }, "Здравствуйте!").apply {
                    items.take(3).forEach { it.status = "ok" }; items[3].status = "err"; items[3].error = "В поле уже есть черновик, чат пропущен"
                    i = 4; sent = 3; nextAt = System.currentTimeMillis() + 60_000
                }
                feedTab = "all"; openList()
            }
            "templates" -> templatesDialog()
            "template" -> editTemplate(meta.templates.firstOrNull())
            "pick" -> pickTemplate(a.id, "Ирина Морозова")
            "broadcast" -> { feedTab = "all"; openList(); broadcastDialog() }
            "numbers" -> {
                store.numbers.add("+7 999 000-10-01; Анна\n+7 999 000-10-02; Пётр\n+7 999 000-10-03\n+7 999 000-10-04; Ольга")
                store.numbers.list.forEachIndexed { i, x -> if (i < 3) store.numbers.answer(x, if (i == 2) "" else "{\"id\":\"50$i\",\"name\":\"user$i\"}") }
                bcSource = 1; feedTab = "all"; openList(); broadcastDialog()
            }
            "bcwarn" -> bcWarn { }
            "actions" -> { feedTab = "all"; openList(); chatActions(a, "Ирина Морозова") }
            "labels" -> chatLabelsDialog(a, "Ирина Морозова")
            "label" -> editLabel(store.labels.firstOrNull(), null)
            "status" -> statusDialog("${a.id}|Ирина Морозова")
            "editstatus" -> editStatus(meta.statuses.firstOrNull(), null)
            "remind" -> remindDialog("${a.id}|Ирина Морозова", "Ирина Морозова")
            "note" -> noteDialog("${a.id}|Ирина Морозова", "Ирина Морозова", a)
        }
    }

    // ---------- UI ----------

    /** Motion layer (Hivo family presets, design/MOTION.md): a block that shows fades down into place, one that
     *  hides fades out before it is GONE. Not on screen yet (a sheet being built): the visibility changes at once.
     *  The system's animation scale (and «Remove animations») applies, as to every ViewPropertyAnimator. */
    private val hiding = HashSet<View>() // views fading out on their way to GONE
    private fun setShown(v: View, show: Boolean) {
        v.animate().cancel()
        hiding.remove(v)
        if (!v.isAttachedToWindow) { v.visibility = if (show) View.VISIBLE else View.GONE; v.alpha = 1f; v.translationY = 0f; return }
        if (show) {
            if (v.visibility != View.VISIBLE) { v.visibility = View.VISIBLE; v.alpha = 0f; v.translationY = -dp(6).toFloat() }
            v.animate().alpha(1f).translationY(0f).setDuration(200).setInterpolator(EASE_STANDARD).start()
        } else {
            if (v.visibility != View.VISIBLE) return
            hiding.add(v)
            v.animate().alpha(0f).setDuration(150).setInterpolator(EASE_EXIT).withEndAction { hiding.remove(v); v.visibility = View.GONE; v.alpha = 1f; v.translationY = 0f }.start()
        }
    }

    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    /** Press feedback on a custom button: a ripple in the text colour at 12 %, in [radius] dp corners, [insetV] px
     *  in from the top and bottom (for a pill drawn inside a taller touch target). */
    private fun pressable(v: View, radius: Int = R_LG, insetV: Int = 0) {
        val fg = ContextCompat.getColor(this, R.color.fg)
        val mask = GradientDrawable().apply { cornerRadius = dp(radius).toFloat(); setColor(Color.WHITE) }
        v.foreground = android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf((fg and 0x00FFFFFF) or 0x1F000000), null,
            if (insetV > 0) android.graphics.drawable.InsetDrawable(mask, 0, insetV, 0, insetV) else mask)
    }

    private val night: Boolean
        get() = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES

    private fun blend(a: Int, b: Int, t: Float): Int = Color.rgb(
        (Color.red(a) + (Color.red(b) - Color.red(a)) * t).toInt(),
        (Color.green(a) + (Color.green(b) - Color.green(a)) * t).toInt(),
        (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * t).toInt())

    /** Text (and dot) colour of a label or status: the swatch darkened in the light theme and lightened in the dark one,
     *  so 11sp text passes 4.5:1 on its 20% tint; the tint itself stays the swatch colour. */
    private fun labelInk(color: Int): Int = if (night) blend(color, Color.WHITE, 0.3f) else blend(color, Color.BLACK, 0.45f)

    /** A sleeping account's avatar: the colour mostly greyed out, the initials stay fully opaque. */
    private fun asleep(color: Int): Int {
        val l = (0.299 * Color.red(color) + 0.587 * Color.green(color) + 0.114 * Color.blue(color)).toInt()
        return blend(color, Color.rgb(l, l, l), 0.7f)
    }

    /** Two letters for a one-word name ("Пр", "По"), so accounts named alike do not differ by colour only. */
    private fun tileInitials(name: String): String {
        val parts = name.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        return if (parts.size == 1 && parts[0].length > 1 && parts[0][1].isLetter()) parts[0].take(1).uppercase() + parts[0][1].lowercase()
        else Store.initials(name)
    }

    /** The rounded outlined field of the sheets, for every text field (sheets and dialogs). */
    private fun fieldBg(focused: Boolean) = GradientDrawable().apply {
        cornerRadius = dp(R_MD).toFloat(); setColor(ContextCompat.getColor(this@MainActivity, R.color.page))
        setStroke(dp(if (focused) 2 else 1), ContextCompat.getColor(this@MainActivity, if (focused) R.color.accent else R.color.line))
    }

    private fun styleField(e: EditText): EditText = e.apply {
        textSize = 16f
        setTextColor(ContextCompat.getColor(context, R.color.fg))
        setHintTextColor(ContextCompat.getColor(context, R.color.muted))
        setPadding(dp(14), dp(12), dp(14), dp(12))
        background = fieldBg(false)
        setOnFocusChangeListener { _, f -> background = fieldBg(f) }
    }

    /** A field that opens its list of choices on a tap, the chosen one is shown in it. */
    private fun pickField(title: String, items: List<String>, chosen: Int, onPick: (Int) -> Unit) = TextView(this).apply {
        var at = chosen.coerceIn(items.indices)
        textSize = 15f; setTextColor(ContextCompat.getColor(context, R.color.fg)); gravity = Gravity.CENTER_VERTICAL
        minHeight = dp(48); setPadding(dp(14), dp(8), dp(12), dp(8)); background = fieldBg(false)
        val down = ContextCompat.getDrawable(context, R.drawable.ic_down)?.mutate()?.apply { setTint(ContextCompat.getColor(context, R.color.muted)); setBounds(0, 0, dp(18), dp(18)) }
        setCompoundDrawablesRelative(null, null, down, null); compoundDrawablePadding = dp(8)
        fun paint() { text = items[at]; contentDescription = "$title: ${items[at]}" }
        paint()
        setOnClickListener {
            HvDialog(this@MainActivity).setTitle(title).setSingleChoiceItems(items.toTypedArray(), at) { d, i ->
                at = i; paint(); onPick(i); d.dismiss()
            }.setNegativeButton("Отмена", null).show()
        }
        pressable(this, R_MD)
    }

    /** The accent icon tile of the welcome features and the sheets' rows: one size, radius and tint for both. */
    private fun iconTile(icon: Int) = ImageView(this).apply {
        val accent = ContextCompat.getColor(this@MainActivity, R.color.accent)
        setImageResource(icon); setColorFilter(accent)
        setPadding(dp(8), dp(8), dp(8), dp(8))
        background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor((accent and 0x00FFFFFF) or 0x26000000) }
    }

    /** Status and navigation bars in the colour of what is under them, with dark icons in the light theme. */
    @Suppress("DEPRECATION")
    private fun paintBars(w: android.view.Window?, color: Int) {
        if (w == null) return
        w.statusBarColor = color
        // dark navigation bar icons exist from Android 8.1; before that a light bar would hide the white ones
        w.navigationBarColor = if (night || Build.VERSION.SDK_INT >= 27) color else Color.BLACK
        WindowCompat.getInsetsController(w, w.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night && Build.VERSION.SDK_INT >= 27
        }
    }

    private fun plural(n: Int, one: String, few: String, many: String): String {
        val m10 = n % 10; val m100 = n % 100
        return when {
            m10 == 1 && m100 != 11 -> one
            m10 in 2..4 && m100 !in 12..14 -> few
            else -> many
        }
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ContextCompat.getColor(context, R.color.bar))
        }
        appRoot = root
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
            setPadding(dp(4), dp(4), dp(4), dp(2))
        }
        strip = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.TOP }
        val scroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
            // a tile cut by the screen edge fades out instead of ending abruptly
            isHorizontalFadingEdgeEnabled = true
            setFadingEdgeLength(dp(24))
            addView(strip)
            // re-space the tiles whenever the strip or its room changes (render, rotation, font scale)
            addOnLayoutChangeListener { v, _, _, _, _, _, _, _, _ -> v.post { spaceTiles() } }
        }
        // only the accounts and «Добавить» on top; Чаты, Функции and Настройки are in the capsule at the bottom
        bar.addView(scroll, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        pages = FrameLayout(this).apply { setBackgroundColor(ContextCompat.getColor(context, R.color.page)) }
        welcomeContent = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(24), dp(32), dp(24), dp(32))
            val fg = ContextCompat.getColor(context, R.color.fg)
            val muted = ContextCompat.getColor(context, R.color.muted)
            addView(ImageView(context).apply {
                setImageResource(R.mipmap.ic_launcher)
                elevation = dp(10).toFloat()
            }, LinearLayout.LayoutParams(dp(96), dp(96)).apply { bottomMargin = dp(14) })
            addView(TextView(context).apply {
                text = "Hivo Space"; textSize = 32f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(fg)
            })
            addView(TextView(context).apply {
                text = "Все ваши аккаунты Gem Space в одном окне"
                textSize = 15f; typeface = fontBold; gravity = Gravity.CENTER; setTextColor(muted)
                setPadding(0, dp(6), 0, dp(22))
            })
            fun feature(icon: Int, title: String, body: String) = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(14), dp(12), dp(14), dp(12))
                background = GradientDrawable().apply {
                    cornerRadius = dp(16).toFloat()
                    setColor(ContextCompat.getColor(context, R.color.card))
                    setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
                }
                addView(iconTile(icon), LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(14) })
                addView(LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    addView(TextView(context).apply { text = title; textSize = 15f; typeface = fontHeavy; setTextColor(fg) })
                    addView(TextView(context).apply { text = body; textSize = 13f; setTextColor(muted) })
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            }
            val rowParams = { LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) } }
            addView(feature(R.drawable.ic_shield, "Отдельный вход", "У каждого аккаунта свои данные, как в разных браузерах"), rowParams())
            addView(feature(R.drawable.ic_chats, "Все чаты", "Чаты всех аккаунтов в одном списке, как в одном мессенджере"), rowParams())
            addView(feature(R.drawable.ic_bell, "Уведомления", "С именем аккаунта, даже когда приложение закрыто"), rowParams())
            addView(feature(R.drawable.ic_moon, "Бережёт память", "Давно не открытые аккаунты засыпают сами"), rowParams())
            addView(TextView(context).apply {
                // the same big button as the sheets' primary(): 54dp high, 16dp corners
                text = "Добавить первый аккаунт"; gravity = Gravity.CENTER; textSize = 16f; typeface = fontHeavy
                setTextColor(Color.WHITE); setPadding(dp(24), 0, dp(24), 0)
                background = GradientDrawable().apply { cornerRadius = dp(R_LG).toFloat(); setColor(ContextCompat.getColor(this@MainActivity, R.color.accentFill)) }
                setOnClickListener { editAccount(null) }
                pressable(this)
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)).apply { topMargin = dp(14) })
            addView(TextView(context).apply {
                text = "Откроется обычная веб-версия Gem Space, вход такой же, как в браузере."
                textSize = 12f; gravity = Gravity.CENTER; setTextColor(muted); setPadding(dp(8), dp(12), dp(8), 0)
            })
            addView(TextView(context).apply {
                text = "Восстановить из резервной копии"; textSize = 14f; typeface = fontBold; gravity = Gravity.CENTER
                setTextColor(muted); setPadding(dp(8), dp(14), dp(8), dp(8))
                setOnClickListener { backupOpen.launch(arrayOf("application/json", "application/octet-stream", "text/plain")) }
                pressable(this, R_MD)
            })
        }
        welcome = ScrollView(this).apply {
            isFillViewport = true
            visibility = View.GONE // render() fades it in with the features when there are no accounts
            addView(FrameLayout(context).apply {
                addView(welcomeContent, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER))
            })
        }
        pages.addView(welcome, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        pageProgress = android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            indeterminateTintList = android.content.res.ColorStateList.valueOf(ContextCompat.getColor(context, R.color.accent))
            visibility = View.GONE
        }
        pages.addView(pageProgress, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(4), Gravity.TOP))
        crashNote = TextView(this).apply {
            text = "Страница несколько раз падала.\nНажмите, чтобы перезагрузить"
            textSize = 15f; typeface = fontBold; gravity = Gravity.CENTER
            setTextColor(ContextCompat.getColor(context, R.color.muted))
            setBackgroundColor(ContextCompat.getColor(context, R.color.page))
            visibility = View.GONE
            setOnClickListener { store.active?.let { crashed -= it; crashTimes.remove(it); switchTo(it) } }
        }
        pages.addView(crashNote, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        buildList()
        // the pages and, floating over them, the glass capsule
        // the stage reaches down to the screen's edge in the page colour; its padding keeps the pages above the
        // navigation bar, so the list fades out softly over it instead of ending at a hard line
        val stage = FrameLayout(this).apply { setBackgroundColor(ContextCompat.getColor(context, R.color.page)) }
        stageRef = stage
        stage.addView(pages, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // the page melts into the navigation bar under the capsule (as Hivogram), and the capsule above it stays clear glass
        dockFade = View(this).apply {
            val page = ContextCompat.getColor(context, R.color.page)
            background = GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(page, (0xE6 shl 24) or (page and 0xFFFFFF), (0x80 shl 24) or (page and 0xFFFFFF), page and 0xFFFFFF))
            visibility = View.INVISIBLE
        }
        stage.addView(dockFade, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(DOCK_GAP + 30), Gravity.BOTTOM))
        dock = buildDock()
        // the capsule floats in its own little window over the page (a popup), so a copy of the page's window shows
        // what lies under it without the capsule itself: that copy, blurred, is its live glass (captureDock)
        dockPopup?.dismiss()
        val host = FrameLayout(this).apply { clipChildren = false; clipToPadding = false }
        host.addView(dock, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(DOCK_H), Gravity.BOTTOM).apply {
            setMargins(dp(12), dp(DOCK_ROOM_TOP), dp(12), dp(DOCK_ROOM_BOTTOM))
        })
        dockPopup = android.widget.PopupWindow(host, ViewGroup.LayoutParams.MATCH_PARENT, dp(DOCK_H + DOCK_ROOM_TOP + DOCK_ROOM_BOTTOM), false).apply {
            isTouchable = true
            isOutsideTouchable = false
            inputMethodMode = android.widget.PopupWindow.INPUT_METHOD_NOT_NEEDED
            setBackgroundDrawable(null)
            animationStyle = 0
            elevation = 0f
        }
        dockPic = null
        root.addView(stage, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(root)
        root.post { placeDockPopup() }
        // every frame the page or the list draws, the glass follows (at most ~16 times a second)
        root.viewTreeObserver.addOnDrawListener { scheduleDockCapture() }
        // the status bar takes the account bar's colour (not AppCompat's grey #757575), dark icons in the light theme
        paintBars(window, ContextCompat.getColor(this, R.color.bar))
        // the navigation bar continues the page under the capsule, not the account bar's grey
        if (night || Build.VERSION.SDK_INT >= 27) window.navigationBarColor = ContextCompat.getColor(this, R.color.page)

        // Android 15 draws edge to edge: keep the bar below the status bar and the page above the keyboard
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            // the capsule sits above the navigation bar or gesture strip (the stage's padding), and hides with the keyboard
            v.setPadding(bars.left, bars.top, bars.right, 0)
            stageRef?.setPadding(0, 0, 0, maxOf(bars.bottom, ime.bottom))
            v.post { placeDockPopup() }
            val kb = ime.bottom > bars.bottom
            if (kb != imeShown) { imeShown = kb; syncDock() }
            WindowInsetsCompat.CONSUMED
        }
    }

    // Every tile of the bar has the same geometry: TILE_W x TILE_H, a round AVATAR_SIZE icon centred at the top
    // and a one-line label at the bottom, so accounts and the + / settings buttons line up.
    @SuppressLint("ClickableViewAccessibility")
    private fun tileFrame(desc: String) = FrameLayout(this).apply {
        layoutParams = LinearLayout.LayoutParams(tileW(), tileH())
        contentDescription = desc
        // press feedback; returning false keeps click and long press working
        setOnTouchListener { v, e ->
            stripDrag.touch(v, e)
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.97f).scaleY(0.97f).setDuration(100).setInterpolator(EASE_STANDARD).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> v.animate().scaleX(1f).scaleY(1f).setDuration(150).setInterpolator(EASE_STANDARD).start()
            }
            false
        }
    }

    /** When the tiles overflow the strip, spreads them by a small gap so the last visible tile is cut about in
     *  half: a tile ending flush with the strip (as at 130% font) hides that more accounts scroll in. */
    private fun spaceTiles() {
        val w = (strip.parent as? View)?.width ?: return
        val n = strip.childCount
        val tw = tileW()
        if (w <= 0 || n == 0 || tw <= 0) return
        var gap = 0
        if (n * tw > w) {
            val k = (w - tw / 2) / tw
            if (k >= 1) gap = ((w - tw / 2) / k - tw).coerceIn(0, tw / 2)
        }
        for (i in 0 until n) {
            val child = strip.getChildAt(i)
            val lp = child.layoutParams as? LinearLayout.LayoutParams ?: continue
            if (lp.marginEnd != gap) { lp.marginEnd = gap; child.layoutParams = lp }
        }
    }

    /** Tiles grow with a larger Android font, so the label under the avatar keeps its line. */
    private fun tileH(): Int {
        val f = resources.configuration.fontScale
        return dp(TILE_H) + if (f > 1f) ((f - 1f) * dp(18)).toInt() else 0
    }

    /** ...and wider (up to 130%), so a label like "Настройки" or "Продажи" keeps its whole word. */
    private fun tileW(): Int = (dp(TILE_W) * resources.configuration.fontScale.coerceIn(1f, 1.3f)).toInt()

    /** The avatar's right edge in a tile, in px: the avatar is centred, so it moves with the tile's width. */
    private fun avatarRightPx(): Int = (tileW() + dp(AVATAR_SIZE)) / 2

    private fun tileLabel(text: String, strong: Boolean) = TextView(this).apply {
        this.text = text
        textSize = 12f
        maxLines = 1
        gravity = Gravity.CENTER
        setPadding(dp(2), 0, dp(2), 0)
        // "Продажи Москва" / "Продажи Казань" keep their different ends, one long word keeps its beginning
        ellipsize = if (text.trim().contains(' ')) android.text.TextUtils.TruncateAt.MIDDLE else android.text.TextUtils.TruncateAt.END
        setTextColor(ContextCompat.getColor(context, if (strong) R.color.fg else R.color.muted))
        typeface = if (strong) fontHeavy else fontBold
    }

    private fun iconParams() =
        FrameLayout.LayoutParams(dp(AVATAR_SIZE), dp(AVATAR_SIZE), Gravity.CENTER_HORIZONTAL or Gravity.TOP).apply { topMargin = dp(AVATAR_TOP) }

    private fun labelParams() =
        FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)

    private fun toolTile(icon: Int, label: String, onClick: () -> Unit) = tileFrame(label).apply {
        addView(ImageView(context).apply {
            setImageResource(icon)
            setColorFilter(ContextCompat.getColor(context, R.color.muted))
            scaleType = ImageView.ScaleType.CENTER_INSIDE
            setPadding(dp(11), dp(11), dp(11), dp(11))
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
            }
        }, iconParams())
        addView(tileLabel(label, false), labelParams())
        setOnClickListener { onClick() }
    }

    // ---------- the floating glass capsule: Чаты, Функции, Настройки (as on the Hivo iPhone sites) ----------

    /** Glass in the app's colours: a translucent fill, a sheen at the top and a light rim. [alpha] is the fill's
     *  opacity: dense over a page (nothing behind a view is blurred), lighter over a window blur (the menu). */
    private fun glass(radius: Int, alpha: Int): android.graphics.drawable.Drawable {
        val fill = GradientDrawable().apply {
            cornerRadius = dp(radius).toFloat()
            val c = ContextCompat.getColor(this@MainActivity, if (night) R.color.card else R.color.page)
            setColor((alpha shl 24) or (c and 0xFFFFFF))
            setStroke(dp(1), if (night) 0x17FFFFFF else 0x0F000000)
        }
        val sheen = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            intArrayOf(if (night) 0x14FFFFFF else 0x8CFFFFFF.toInt(), 0x00FFFFFF, 0x00FFFFFF)).apply {
            cornerRadius = dp(radius).toFloat()
        }
        // the first layer gives the outline, so the shadow follows the rounded shape
        return android.graphics.drawable.LayerDrawable(arrayOf(fill, sheen))
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun buildDock(): FrameLayout {
        val box = FrameLayout(this).apply {
            background = glass(DOCK_H / 2, 0xF2)
            elevation = dp(10).toFloat()
            setPadding(dp(4), dp(4), dp(4), dp(4))
            visibility = View.INVISIBLE // renderDock shows it once there are accounts
        }
        dockInd = View(this).apply {
            background = GradientDrawable().apply {
                cornerRadius = dp(DOCK_H / 2).toFloat()
                setColor((0x1A shl 24) or (ContextCompat.getColor(this@MainActivity, R.color.fg) and 0xFFFFFF))
            }
            alpha = 0f
        }
        box.addView(dockInd, FrameLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT))
        dockRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        box.addView(dockRow, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        // the pill follows the buttons' width (rotation, font size)
        box.addOnLayoutChangeListener { _, l, _, r, _, oldL, _, oldR, _ -> if (r - l != oldR - oldL) box.post { placeDockInd(dockIndAt, false) } }
        dockIndAt = -1
        dockAway = false
        return box
    }

    /** The items of «Функции», in the family order; each can be hidden in the settings (Меню «Функции»). */
    private fun featItems(): List<String> = listOfNotNull(
        "inbox".takeIf { store.settings.showInbox },
        "bcast".takeIf { store.settings.showBcast },
        "auto".takeIf { store.settings.showAuto },
        "repeat".takeIf { store.settings.showRepeat },
        "lock".takeIf { lock.on },
    )

    private fun autoOn() = store.night.enabled || store.ai.enabled

    /** Draws the capsule's buttons with their counters and moves the pill to the chosen one. */
    private fun renderDock() {
        if (!::dockRow.isInitialized || isDestroyed) return
        dockRow.removeAllViews()
        val feats = featItems()
        val chatsOn = listOpen && feedTab == "all"
        val featsOn = fmenu != null || (listOpen && feedTab == "new")
        // unread chats on «Чаты», new messages of the feed on «Функции» (or a honey dot while something works by itself)
        val n = unreadChats()
        val f = if (store.settings.showInbox) shownFeedItems().size else 0
        dockRow.addView(dockButton(R.drawable.ic_chats, "Чаты", chatsOn, n, shownFeed, false) {
            closeFmenu()
            when {
                chatsOn -> closeList()
                listOpen -> { feedTab = "all"; listShown.clear(); listScroll.scrollTo(0, 0); fillList(); render() }
                else -> { feedTab = "all"; openList() }
            }
        })
        shownFeed = n
        if (feats.isNotEmpty()) {
            dockRow.addView(dockButton(R.drawable.ic_grid, "Функции", featsOn, f, shownInbox, f == 0 && (bc?.done == false || autoOn() || store.repeat.enabled)) {
                if (fmenu != null) closeFmenu() else openFmenu()
            })
        }
        shownInbox = f
        dockRow.addView(dockButton(R.drawable.ic_gear, "Настройки", false, 0, 0, false) { closeFmenu(); openSettings() })
        val at = when {
            fmenu != null -> 1
            chatsOn -> 0
            featsOn && feats.isNotEmpty() -> 1
            else -> -1
        }
        dock.post { placeDockInd(at, true) }
        syncDock()
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun dockButton(icon: Int, label: String, on: Boolean, n: Int, shown: Int, dot: Boolean, onClick: () -> Unit): View {
        val tint = ContextCompat.getColor(this, if (on) R.color.accentText else R.color.muted)
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f)
            contentDescription = if (n > 0) "$label, $n" else label
            isSelected = on
            val iconBox = FrameLayout(context)
            iconBox.addView(ImageView(context).apply {
                setImageResource(icon)
                setColorFilter(tint)
            }, FrameLayout.LayoutParams(dp(25), dp(25), Gravity.CENTER_HORIZONTAL or Gravity.BOTTOM))
            // counters without a dark rim, the digits centred (as on the iPhone capsule)
            if (n > 0) iconBox.addView(TextView(context).apply {
                text = if (n > 99) "99+" else n.toString()
                textSize = 12f
                typeface = fontHeavy
                setTextColor(Color.WHITE)
                gravity = Gravity.CENTER
                includeFontPadding = false
                setPadding(dp(5), 0, dp(5), 0)
                minWidth = dp(18)
                background = GradientDrawable().apply { cornerRadius = dp(9).toFloat(); setColor(ContextCompat.getColor(context, R.color.accentFill)) }
                if (n > shown) {
                    scaleX = 0.3f; scaleY = 0.3f
                    animate().scaleX(1f).scaleY(1f).setDuration(300).setInterpolator(EASE_SPATIAL).start()
                }
            }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(18), Gravity.START or Gravity.TOP).apply { leftMargin = dp(50) })
            else if (dot) iconBox.addView(View(context).apply {
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(ContextCompat.getColor(context, R.color.honey)) }
            }, FrameLayout.LayoutParams(dp(10), dp(10), Gravity.START or Gravity.TOP).apply { leftMargin = dp(53); topMargin = dp(3) })
            addView(iconBox, LinearLayout.LayoutParams(dp(88), dp(30))) // wide enough for «99+» right of the icon
            addView(TextView(context).apply {
                text = label
                textSize = 12f
                maxLines = 1
                typeface = if (on) fontHeavy else fontBold
                setTextColor(tint)
                gravity = Gravity.CENTER
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(1) })
            setOnTouchListener { v, e ->
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.97f).scaleY(0.97f).setDuration(100).setInterpolator(EASE_STANDARD).start()
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> v.animate().scaleX(1f).scaleY(1f).setDuration(150).setInterpolator(EASE_STANDARD).start()
                }
                false
            }
            setOnClickListener { v -> v.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY); onClick() }
        }
    }

    /** Moves the pill under button [at] (-1: none) with a springy slide, as the iPhone capsule's .tb-ind. */
    private fun placeDockInd(at: Int, animate: Boolean) {
        if (!::dockInd.isInitialized) return
        val count = dockRow.childCount
        val w = if (count > 0) (dock.width - dock.paddingLeft - dock.paddingRight) / count else 0
        if (w <= 0) { dockIndAt = at; return }
        val lp = dockInd.layoutParams
        if (lp.width != w) { lp.width = w; dockInd.layoutParams = lp }
        val x = (if (at >= 0) at else maxOf(dockIndAt, 0)) * w.toFloat()
        dockInd.animate().cancel()
        when {
            at < 0 -> { if (animate) dockInd.animate().alpha(0f).setDuration(200).setInterpolator(EASE_EXIT).start() else dockInd.alpha = 0f }
            !animate || dockIndAt < 0 || dockInd.alpha == 0f -> {
                dockInd.translationX = x
                if (animate) { dockInd.scaleX = 0.8f; dockInd.animate().alpha(1f).scaleX(1f).setDuration(200).setInterpolator(EASE_STANDARD).start() } else { dockInd.alpha = 1f }
            }
            else -> dockInd.animate().translationX(x).alpha(1f).setDuration(300).setInterpolator(EASE_SPATIAL).start()
        }
        dockIndAt = at
    }

    /** Shows the capsule, or slides it away: with no accounts, with the keyboard up, and while the open page shows
     *  a chat (its message field is where the capsule would be), unless «Все чаты» lies over that page. */
    private fun syncDock() {
        if (!::dock.isInitialized) return
        val away = store.accounts.isEmpty() || imeShown || (!listOpen && store.active in chatOpen)
        val first = dock.visibility != View.VISIBLE && !away
        if (away == dockAway && !first) return
        dockAway = away
        if (away) closeFmenu()
        // a capsule that went away takes no touches (its window stays)
        dockPopup?.let { pw -> if (pw.isShowing && pw.isTouchable == away) { pw.isTouchable = !away; pw.update() } }
        val off = (dp(DOCK_H + DOCK_GAP + 24)).toFloat()
        dock.animate().cancel()
        dockFade?.let { f ->
            f.animate().cancel()
            if (away) f.animate().alpha(0f).setDuration(200).setInterpolator(EASE_EXIT).withEndAction { if (dockAway) f.visibility = View.INVISIBLE }.start()
            else { if (f.visibility != View.VISIBLE) { f.visibility = View.VISIBLE; f.alpha = 0f }; f.animate().alpha(1f).setDuration(300).setInterpolator(EASE_STANDARD).start() }
        }
        if (away) {
            dock.animate().translationY(off).alpha(0f).setDuration(200)
                .setInterpolator(EASE_EXIT)
                .withEndAction { if (dockAway) dock.visibility = View.INVISIBLE }.start()
        } else {
            if (dock.visibility != View.VISIBLE) { dock.visibility = View.VISIBLE; dock.translationY = off; dock.alpha = 0f }
            dock.animate().translationY(0f).alpha(1f).setDuration(300)
                .setInterpolator(EASE_STANDARD).start()
        }
    }

    /** Shows the capsule's window at the bottom of the stage, DOCK_GAP above the navigation bar or keyboard, and
     *  corrects its place once laid out (popups and insets differ between Android versions). */
    private fun placeDockPopup() {
        val pw = dockPopup ?: return
        val stage = stageRef ?: return
        if (isFinishing || !stage.isAttachedToWindow || stage.windowToken == null || stage.height == 0) return
        val loc = IntArray(2).also { stage.getLocationOnScreen(it) }
        val screenH = resources.displayMetrics.heightPixels.coerceAtLeast(window.decorView.height)
        // where the window's bottom edge must be, on the screen
        val wantBottom = loc[1] + stage.height - stage.paddingBottom - dp(DOCK_GAP) + dp(DOCK_ROOM_BOTTOM)
        val guess = (screenH - wantBottom).coerceAtLeast(0)
        try {
            if (!pw.isShowing) {
                pw.width = stage.width
                pw.showAtLocation(stage, Gravity.BOTTOM or Gravity.START, loc[0], guess)
                pw.isTouchable = !dockAway; pw.update()
            }
            pw.contentView.post {
                if (!pw.isShowing) return@post
                val at = IntArray(2).also { pw.contentView.getLocationOnScreen(it) }
                val off = at[1] + pw.contentView.height - wantBottom
                val y = (pw.contentView.rootView.layoutParams as? android.view.WindowManager.LayoutParams)?.y ?: guess
                if (off != 0 || pw.width != stage.width) pw.update(loc[0], y + off, stage.width, pw.height)
                captureDock()
            }
        } catch (_: Exception) {}
    }

    private fun scheduleDockCapture() {
        if (dockCapturePosted || dockPopup?.isShowing != true || dockAway) return
        dockCapturePosted = true
        val wait = (60L - (android.os.SystemClock.uptimeMillis() - dockCapturedAt)).coerceAtLeast(0L)
        bcHandler.postDelayed({ dockCapturePosted = false; captureDock() }, wait)
    }

    /** The capsule's live glass: PixelCopy of the page's window under the capsule into a small bitmap (the capsule is
     *  in its own window, so it is not in the copy), blurred, saturated, under the family glass tint. */
    private fun captureDock() {
        if (dockCapturing || isFinishing || !::dock.isInitialized || !dock.isAttachedToWindow || dock.width == 0) return
        val origin = IntArray(2).also { window.decorView.getLocationOnScreen(it) }
        val at = IntArray(2).also { dock.getLocationOnScreen(it) }
        val src = android.graphics.Rect(at[0] - origin[0], at[1] - origin[1], at[0] - origin[0] + dock.width, at[1] - origin[1] + dock.height)
        if (!src.intersect(0, 0, window.decorView.width, window.decorView.height) || src.isEmpty) return
        val sw = maxOf(1, src.width() / GLASS_SHRINK); val sh = maxOf(1, src.height() / GLASS_SHRINK)
        val shot = dockShot?.takeIf { it.width == sw && it.height == sh }
            ?: android.graphics.Bitmap.createBitmap(sw, sh, android.graphics.Bitmap.Config.ARGB_8888).also { dockShot = it }
        dockCapturing = true
        dockCapturedAt = android.os.SystemClock.uptimeMillis()
        try {
            android.view.PixelCopy.request(window, src, shot, { result ->
                dockCapturing = false
                if (result != android.view.PixelCopy.SUCCESS || isFinishing) return@request
                val px = IntArray(sw * sh)
                shot.getPixels(px, 0, sw, 0, 0, sw, sh)
                repeat(3) { boxBlur(px, sw, sh, GLASS_BLUR) }
                val pic = dockPic
                if (pic != null && pic.bitmap?.width == sw && pic.bitmap?.height == sh) {
                    pic.bitmap?.setPixels(px, 0, sw, 0, 0, sw, sh)
                    pic.invalidateSelf()
                } else {
                    val soft = android.graphics.Bitmap.createBitmap(sw, sh, android.graphics.Bitmap.Config.ARGB_8888)
                    soft.setPixels(px, 0, sw, 0, 0, sw, sh)
                    val d = glassPicture(soft, DOCK_H / 2)
                    dockPic = d
                    dock.background = android.graphics.drawable.LayerDrawable(arrayOf(d, glass(DOCK_H / 2, GLASS_TINT)))
                }
            }, bcHandler)
        } catch (_: Exception) { dockCapturing = false }
    }

    /** A blurred picture in [radius] dp corners, filtered when stretched, more saturated (the glass's colour). */
    private fun glassPicture(soft: android.graphics.Bitmap, radius: Int) =
        androidx.core.graphics.drawable.RoundedBitmapDrawableFactory.create(resources, soft).apply {
            cornerRadius = dp(radius).toFloat()
            setAntiAlias(true)
            paint.isFilterBitmap = true
            colorFilter = android.graphics.ColorMatrixColorFilter(android.graphics.ColorMatrix().apply { setSaturation(GLASS_SATURATION) })
        }

    /** «Функции»: a glass menu floats up out of the button, over the capsule (as on the Hivo iPhone sites). It is its
     *  own small window over a blurred copy of what lies under it (frosted), on every Android. */
    @SuppressLint("ClickableViewAccessibility")
    private fun openFmenu() {
        if (fmenu != null || isFinishing || !dock.isAttachedToWindow) return
        val items = featItems()
        if (items.isEmpty()) return
        val btn = dockRow.getChildAt(1) ?: return
        val fg = ContextCompat.getColor(this, R.color.fg)
        val muted = ContextCompat.getColor(this, R.color.muted)
        val accent = ContextCompat.getColor(this, R.color.accentText)
        val d = android.app.Dialog(this, R.style.Theme_Gemspace_Glass)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(6), dp(6), dp(6), dp(6)) }
        val f = shownFeedItems().size
        fun item(icon: Int, title: String, sub: String, n: Int, act: () -> Unit) = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(10))
            minimumHeight = dp(56)
            // the icon alone in the accent, no tile under it
            addView(ImageView(context).apply { setImageResource(icon); setColorFilter(accent) },
                LinearLayout.LayoutParams(dp(26), dp(26)).apply { marginEnd = dp(14); marginStart = dp(2) })
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(TextView(context).apply { text = title; textSize = 16f; typeface = fontHeavy; setTextColor(fg) })
                addView(TextView(context).apply { text = sub; textSize = 13f; typeface = fontBold; setTextColor(muted); maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END })
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            if (n > 0) addView(TextView(context).apply {
                text = if (n > 99) "99+" else n.toString()
                textSize = 12f; typeface = fontHeavy; setTextColor(Color.WHITE); gravity = Gravity.CENTER; includeFontPadding = false
                setPadding(dp(6), 0, dp(6), 0); minWidth = dp(20)
                background = GradientDrawable().apply { cornerRadius = dp(10).toFloat(); setColor(ContextCompat.getColor(context, R.color.accentFill)) }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(20)).apply { marginStart = dp(8) })
            contentDescription = if (n > 0) "$title, $n" else title
            pressable(this, 20)
            setOnClickListener { v -> v.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY); closeFmenu(); act() }
        }
        for (k in items) list.addView(when (k) {
            "inbox" -> item(R.drawable.ic_bell, "Входящие", if (f > 0) "новых: $f" else "новых нет", f) {
                if (listOpen) { feedTab = "new"; listShown.clear(); listScroll.scrollTo(0, 0); fillList(); render() } else { feedTab = "new"; openList() }
            }
            "bcast" -> item(R.drawable.ic_megaphone, "Рассылка", if (bc?.done == false) "идёт" else "в выбранные чаты", 0) { openBroadcast() }
            "repeat" -> item(R.drawable.ic_repeat, "Автоповтор", if (store.repeat.enabled) "включён" else "выключен", 0) { repeatPage() }
            "lock" -> item(R.drawable.ic_lock, "Заблокировать", "вход по паролю", 0) { lockNow() }
            else -> item(R.drawable.ic_bot, "Автоответы", if (autoOn()) "включены" else "выключены", 0) { autoPage() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        d.setContentView(list)
        d.setCanceledOnTouchOutside(true)
        // where: over the capsule, centred on «Функции», kept 12dp inside the screen
        val loc = IntArray(2).also { btn.getLocationOnScreen(it) }
        val dockLoc = IntArray(2).also { dock.getLocationOnScreen(it) }
        val screenW = window.decorView.width
        val w = minOf(dp(300), screenW - dp(24))
        list.measure(View.MeasureSpec.makeMeasureSpec(w, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED))
        val h = list.measuredHeight
        val cx = loc[0] + btn.width / 2
        val left = (cx - w / 2).coerceIn(dp(12), maxOf(dp(12), screenW - w - dp(12)))
        val top = dockLoc[1] - dp(10) - h
        d.window?.apply {
            // the plain glass until the blurred picture of what lies under the menu is ready
            setBackgroundDrawable(glass(26, 0xF5))
            setLayout(w, ViewGroup.LayoutParams.WRAP_CONTENT)
            setGravity(Gravity.TOP or Gravity.START)
            addFlags(android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or android.view.WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
            clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND)
            attributes = attributes.apply {
                x = left; y = top
                if (Build.VERSION.SDK_INT >= 30) fitInsetsTypes = 0
            }
        }
        d.setOnDismissListener { if (fmenu === d) { fmenu = null; renderDock() } }
        fmenu = d
        renderDock()
        // Real frosted glass on every Android, as on the iPhone sites: a copy of the screen under the menu (PixelCopy,
        // the pages included), blurred and lightly tinted, is the menu's background. Nothing scrolls under an open menu,
        // so the copy stays true while it is open.
        val show = { bg: android.graphics.drawable.Drawable? ->
            if (fmenu === d && !isFinishing) {
                if (bg != null) d.window?.setBackgroundDrawable(bg)
                d.show()
                // it grows out of the button: scale and fade from a point under the menu, then the items rise one by one
                d.window?.decorView?.let { v ->
                    v.pivotX = (cx - left).toFloat().coerceIn(0f, w.toFloat())
                    v.pivotY = (h + dp(40)).toFloat()
                    v.scaleX = 0.6f; v.scaleY = 0.6f; v.alpha = 0f
                    v.animate().scaleX(1f).scaleY(1f).alpha(1f).setDuration(250).setInterpolator(EASE_SPATIAL).start()
                }
                for (i in 0 until list.childCount) list.getChildAt(i).apply {
                    alpha = 0f; translationY = dp(10).toFloat(); scaleX = 0.96f; scaleY = 0.96f
                    animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f).setStartDelay(40L * i.coerceAtMost(8)).setDuration(300)
                        .setInterpolator(EASE_SPATIAL).start()
                }
            }
        }
        val origin = IntArray(2).also { window.decorView.getLocationOnScreen(it) }
        val src = android.graphics.Rect(left - origin[0], top - origin[1], left - origin[0] + w, top - origin[1] + h)
        val full = android.graphics.Rect(0, 0, window.decorView.width, window.decorView.height)
        if (h <= 0 || !src.intersect(full) || src.width() <= 0 || src.height() <= 0) { show(null); return }
        val shot = try { android.graphics.Bitmap.createBitmap(maxOf(1, src.width() / GLASS_SHRINK), maxOf(1, src.height() / GLASS_SHRINK), android.graphics.Bitmap.Config.ARGB_8888) } catch (_: Throwable) { null }
        if (shot == null) { show(null); return }
        try {
            android.view.PixelCopy.request(window, src, shot, { result ->
                show(if (result == android.view.PixelCopy.SUCCESS) frosted(shot) else null)
            }, bcHandler)
        } catch (_: Exception) { show(null) }
    }

    /** The menu's frosted glass, the same as the capsule's: [shot] (a small copy of what lies under it) blurred and
     *  saturated, under the family glass tint, sheen and rim, in 26dp corners. */
    private fun frosted(shot: android.graphics.Bitmap): android.graphics.drawable.Drawable? = try {
        val sw = shot.width; val sh = shot.height
        val px = IntArray(sw * sh)
        shot.getPixels(px, 0, sw, 0, 0, sw, sh)
        repeat(3) { boxBlur(px, sw, sh, GLASS_BLUR) }
        shot.setPixels(px, 0, sw, 0, 0, sw, sh)
        android.graphics.drawable.LayerDrawable(arrayOf(glassPicture(shot, 26), glass(26, GLASS_TINT)))
    } catch (_: Throwable) { null }

    /** One pass of a box blur of radius [r] over ARGB pixels, rows then columns, in place. */
    private fun boxBlur(px: IntArray, w: Int, h: Int, r: Int) {
        val tmp = IntArray(px.size)
        fun pass(src: IntArray, dst: IntArray, len: Int, lines: Int, step: Int, lineStep: Int) {
            for (line in 0 until lines) {
                val base = line * lineStep
                for (i in 0 until len) {
                    var a = 0; var rr = 0; var g = 0; var b = 0; var n = 0
                    for (j in maxOf(0, i - r)..minOf(len - 1, i + r)) {
                        val c = src[base + j * step]
                        a += c ushr 24; rr += (c shr 16) and 0xFF; g += (c shr 8) and 0xFF; b += c and 0xFF; n++
                    }
                    dst[base + i * step] = ((a / n) shl 24) or ((rr / n) shl 16) or ((g / n) shl 8) or (b / n)
                }
            }
        }
        pass(px, tmp, w, h, 1, w)
        pass(tmp, px, h, w, w, 1)
    }

    /** Closes the «Функции» menu: it shrinks back towards the capsule and fades ([now]: at once, as the screen goes). */
    private fun closeFmenu(now: Boolean = false) {
        val d = fmenu ?: return
        fmenu = null
        val v = d.window?.decorView
        if (now || v == null || !v.isAttachedToWindow) { try { d.dismiss() } catch (_: Exception) {} }
        else v.animate().scaleX(0.85f).scaleY(0.85f).alpha(0f).setDuration(150)
            .setInterpolator(EASE_EXIT)
            .withEndAction { try { d.dismiss() } catch (_: Exception) {} }.start()
        if (!now) renderDock()
    }

    private fun unreadChats() = shownAccounts().sumOf { a -> (chats[a.id] ?: emptyList()).count { it.unread > 0 } }

    private fun feedTime(ms: Long): String {
        val today = android.text.format.DateUtils.isToday(ms)
        val f = if (today) "HH:mm" else "d MMM, HH:mm"
        return java.text.SimpleDateFormat(f, java.util.Locale.forLanguageTag("ru")).format(java.util.Date(ms))
    }

    // ---------- "Все чаты": one chat list of all accounts over the page, like Hivogram ----------

    /** Builds the list screen once: tabs, search, filter chips and the rows. It lies over the page area. */
    private fun buildList() {
        val fg = ContextCompat.getColor(this, R.color.fg)
        val muted = ContextCompat.getColor(this, R.color.muted)
        listPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ContextCompat.getColor(context, R.color.page))
            visibility = View.GONE
            isClickable = true // touches never fall through to the page under it
        }
        listTabs = FrameLayout(this)
        listPanel.addView(listTabs, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply {
            setMargins(dp(12), dp(10), dp(12), dp(8))
        })
        listSearch = EditText(this).apply {
            hint = "Поиск по чатам"; textSize = 15f; typeface = fontBold; setTextColor(fg); setHintTextColor(muted)
            isSingleLine = true; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setPadding(dp(14), 0, dp(14), 0)
            setCompoundDrawablesRelativeWithIntrinsicBounds(ContextCompat.getDrawable(context, R.drawable.ic_search)?.mutate()?.apply { setTint(muted) }, null, null, null)
            compoundDrawablePadding = dp(8)
            background = GradientDrawable().apply {
                cornerRadius = dp(R_PILL).toFloat(); setColor(ContextCompat.getColor(context, R.color.card))
                setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
            }
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(t: CharSequence?, s: Int, c: Int, n: Int) {}
                override fun onTextChanged(t: CharSequence?, s: Int, b: Int, c: Int) {}
                override fun afterTextChanged(e: android.text.Editable?) {
                    val q = e?.toString().orEmpty()
                    if (q == listQuery) return
                    listQuery = q
                    // typing fast refills the list once, 200 ms after the last letter
                    bcHandler.removeCallbacks(searchRun); bcHandler.postDelayed(searchRun, 200)
                }
            })
        }
        // "Рассылка" is an action, not a filter: an icon button next to the search, away from the filter chips
        listSearchRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            addView(listSearch, LinearLayout.LayoutParams(0, dp(48), 1f))
            addView(ImageView(context).apply {
                setImageResource(R.drawable.ic_megaphone); setColorFilter(muted)
                contentDescription = "Рассылка"
                scaleType = ImageView.ScaleType.CENTER_INSIDE
                setPadding(dp(11), dp(11), dp(11), dp(11))
                background = GradientDrawable().apply {
                    cornerRadius = dp(R_PILL).toFloat(); setColor(ContextCompat.getColor(context, R.color.card))
                    setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
                }
                setOnClickListener { broadcastDialog() }
                pressable(this, R_PILL)
            }, LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginStart = dp(8) })
        }
        listPanel.addView(listSearchRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            setMargins(dp(12), 0, dp(12), dp(4))
        })
        bcCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; visibility = View.GONE; setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                cornerRadius = dp(R_LG).toFloat(); setColor(ContextCompat.getColor(context, R.color.card))
                setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
            }
        }
        listPanel.addView(bcCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            setMargins(dp(12), 0, dp(12), dp(8))
        })
        listChips = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(dp(12), 0, dp(12), 0) }
        listPanel.addView(chipScroll(listChips), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        listRows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(4), 0, dp(4), dp(12 + DOCK_ROOM)) }
        // a hairline under the fixed chips while rows scroll under them, as over the sheets' sticky footer;
        // INVISIBLE (not GONE) keeps the rows from jumping by 1dp
        val chipsLine = View(this).apply { setBackgroundColor(ContextCompat.getColor(context, R.color.line)); visibility = View.INVISIBLE }
        listPanel.addView(chipsLine, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
        listScroll = ScrollView(this).apply { addView(listRows) }
        listPanel.addView(listScroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        fun syncChipsLine() {
            val v = if (listScroll.canScrollVertically(-1)) View.VISIBLE else View.INVISIBLE
            if (chipsLine.visibility != v) chipsLine.visibility = v
        }
        listScroll.setOnScrollChangeListener { _, _, _, _, _ -> syncChipsLine(); moreRows() }
        listScroll.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> syncChipsLine() }
        pages.addView(listPanel, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun openList() {
        if (store.accounts.isEmpty()) return
        listOpen = true
        backToList = false
        listShown.clear()
        listPanel.visibility = View.VISIBLE
        listPanel.bringToFront()
        listPanel.alpha = 0f; listPanel.translationY = dp(12).toFloat()
        listPanel.animate().alpha(1f).translationY(0f).setDuration(200)
            .setInterpolator(EASE_STANDARD).start()
        fillList()
        render()
    }

    private fun closeList() {
        if (!listOpen) return
        listOpen = false
        hideKeyboard()
        listPanel.animate().alpha(0f).setDuration(150).setInterpolator(EASE_EXIT).withEndAction { if (!listOpen) listPanel.visibility = View.GONE }.start()
        render()
    }

    private fun hideKeyboard() {
        (getSystemService(INPUT_METHOD_SERVICE) as? android.view.inputmethod.InputMethodManager)
            ?.hideSoftInputFromWindow(listSearch.windowToken, 0)
        listSearch.clearFocus()
    }

    /** Refills the open list after new chats or messages arrive, at most a few times a second. */
    private fun refreshList() {
        if (!listOpen || listRefreshPending) return
        listRefreshPending = true
        bcHandler.postDelayed({ listRefreshPending = false; if (listOpen && !isDestroyed) fillList() }, 300)
    }

    private val searchRun = Runnable { if (listOpen && !isDestroyed) fillList() }

    private fun chip(text: String, count: Int, dot: Int?, on: Boolean, onClick: () -> Unit) = TextView(this).apply {
        val fg = ContextCompat.getColor(context, R.color.fg)
        val muted = ContextCompat.getColor(context, R.color.muted)
        val accent = ContextCompat.getColor(context, R.color.accent)
        val sb = android.text.SpannableStringBuilder()
        if (dot != null) { sb.append("● "); sb.setSpan(android.text.style.ForegroundColorSpan(labelInk(dot)), 0, 1, 0) }
        sb.append(text)
        if (count > 0) {
            val s = sb.length
            sb.append("  ").append(count.toString())
            sb.setSpan(android.text.style.ForegroundColorSpan(fg), s, sb.length, 0)
        }
        this.text = sb
        textSize = 13f; typeface = fontHeavy; setTextColor(if (on) fg else muted)
        maxLines = 1; maxWidth = dp(240); ellipsize = android.text.TextUtils.TruncateAt.MIDDLE // a long name keeps its counter in view
        gravity = Gravity.CENTER_VERTICAL
        // a 32dp pill drawn inside a 48dp touch target; the padding goes after it, an inset background resets padding
        background = android.graphics.drawable.InsetDrawable(GradientDrawable().apply {
            cornerRadius = dp(R_PILL).toFloat()
            setColor(if (on) (accent and 0x00FFFFFF) or 0x29000000 else ContextCompat.getColor(context, R.color.card))
            setStroke(dp(1), if (on) accent else ContextCompat.getColor(context, R.color.line))
        }, 0, dp(8), 0, dp(8))
        setPadding(dp(12), 0, dp(12), 0)
        setOnClickListener { onClick() }
        pressable(this, R_PILL, dp(8))
    }

    /** An empty list, as in the whole family: an icon, a bold line and a grey line under it. */
    private fun emptyBox(icon: Int, title: String, text: String) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(dp(32), dp(48), dp(32), dp(24))
        addView(ImageView(context).apply { setImageResource(icon); setColorFilter(ContextCompat.getColor(context, R.color.muted)); alpha = 0.6f }, LinearLayout.LayoutParams(dp(40), dp(40)))
        addView(TextView(context).apply {
            this.text = title; textSize = 17f; typeface = fontHeavy; gravity = Gravity.CENTER
            setTextColor(ContextCompat.getColor(context, R.color.fg)); setPadding(0, dp(8), 0, dp(4))
        })
        addView(TextView(context).apply {
            this.text = text; textSize = 14f; gravity = Gravity.CENTER
            setTextColor(ContextCompat.getColor(context, R.color.muted))
        })
    }

    /** Chips in one line that scrolls sideways: one cut by the edge fades out instead of ending abruptly. */
    private fun chipScroll(row: View) = HorizontalScrollView(this).apply {
        isHorizontalScrollBarEnabled = false
        isHorizontalFadingEdgeEnabled = true; setFadingEdgeLength(dp(24))
        addView(row)
    }

    private fun addChip(v: View) = listChips.addView(v, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)).apply { marginEnd = dp(6) })

    private fun fillList() {
        val tabs = listOf("all", "new")
        listTabs.removeAllViews()
        val feedN = shownFeedItems().size
        listTabs.addView(segmented(listOf("Все чаты", if (feedN > 0) "Входящие · $feedN" else "Входящие"), tabs.indexOf(feedTab)) { i ->
            if (tabs[i] != feedTab) bcHandler.postDelayed({ if (!isDestroyed) { feedTab = tabs[i]; listShown.clear(); listScroll.scrollTo(0, 0); fillList() } }, 180)
        }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setShown(listSearchRow, feedTab == "all")
        listChips.removeAllViews()
        listRows.removeAllViews()
        if (feedTab == "all") fillChats() else fillFeed()
        renderBc()
        // only rows that were not on screen before slide in
        var k = 0
        for (i in 0 until listRows.childCount) {
            val v = listRows.getChildAt(i)
            val key = v.tag as? String ?: continue
            if (listShown.add(key)) {
                v.alpha = 0f; v.translationY = dp(10).toFloat()
                v.animate().alpha(1f).translationY(0f).setStartDelay(40L * (k++).coerceAtMost(8)).setDuration(250)
                    .setInterpolator(EASE_STANDARD).start()
            }
        }
    }

    /** how many rows «Все чаты» draws, for which filter and search, and whether there are more */
    private var rowsLimit = ROWS_STEP
    private var rowsKey = ""
    private var rowsLeft = false

    private fun moreRows() {
        if (!rowsLeft || feedTab != "all" || listScroll.scrollY + listScroll.height < listRows.height - dp(800)) return
        rowsLeft = false
        rowsLimit += ROWS_STEP
        listScroll.post { if (listOpen && !isDestroyed) fillList() }
    }

    private fun fillChats() {
        val muted = ContextCompat.getColor(this, R.color.muted)
        if (chatFilter != null && chatFilter != UNREAD && chatFilter != REMIND && chatFilter?.startsWith(LABEL) != true && chatFilter?.startsWith(STATUS) != true &&
            shownAccounts().none { it.id == chatFilter }) chatFilter = null
        val all = shownAccounts().flatMap { a -> (chats[a.id] ?: emptyList()).mapIndexed { i, c -> Triple(a, c, i) } }
            .sortedWith(compareByDescending<Triple<Account, ChatRow, Int>> { it.second.at }.thenBy { it.third })
        val ruled = store.settings.chatSort
        val order = meta.statuses.map { it.id }
        // put off («Отложить на 1 ч», a reminder): not among the unread until then, as in Hivogram
        val now = System.currentTimeMillis()
        val waits = { a: Account, c: ChatRow -> c.unread > 0 && (meta.reminders["${a.id}|${c.name}"] ?: 0L) <= now }
        val unreadRows = all.filter { (a, c, _) -> waits(a, c) }
        val unreadN = unreadRows.size
        addChip(chip("Все", 0, null, chatFilter == null) { chatFilter = null; fillList() })
        addChip(chip("Непрочитанные", unreadN, null, chatFilter == UNREAD) { chatFilter = UNREAD; fillList() })
        if (chatFilter == UNREAD && unreadN > 0) addChip(chip("Прочитать все", 0, null, false) { readAll(unreadRows.map { (a, c, _) -> a.id to c.name }) })
        val withReminder = all.count { (a, c, _) -> meta.reminders.containsKey("${a.id}|${c.name}") }
        if (withReminder > 0 || chatFilter == REMIND) {
            val dueN = all.count { (a, c, _) -> meta.isDue("${a.id}|${c.name}") }
            addChip(chip("Напоминания", if (dueN > 0) dueN else withReminder, null, chatFilter == REMIND) { chatFilter = REMIND; fillList() })
        }
        if (chatFilter?.startsWith(STATUS) == true && meta.statuses.none { STATUS + it.id == chatFilter }) chatFilter = null
        for (s in meta.statuses) {
            val n = all.count { (a, c, _) -> meta.chatStatus["${a.id}|${c.name}"] == s.id }
            if (n == 0 && chatFilter != STATUS + s.id) continue
            addChip(chip(s.name, n, s.color, chatFilter == STATUS + s.id) { chatFilter = STATUS + s.id; fillList() }.apply {
                setOnLongClickListener { editStatus(s, null); true }
            })
        }
        if (chatFilter?.startsWith(LABEL) == true && store.labels.none { LABEL + it.id == chatFilter }) chatFilter = null
        for (l in store.labels) {
            val n = all.count { (a, c, _) -> l.id in labelIds(a.id, c.name) }
            addChip(chip(l.name, n, l.color, chatFilter == LABEL + l.id) { chatFilter = LABEL + l.id; fillList() }.apply {
                setOnLongClickListener { editLabel(l, null); true }
            })
        }
        for (a in shownAccounts()) addChip(chip(a.name, 0, a.color, chatFilter == a.id) { chatFilter = a.id; fillList() })
        val q = listQuery.trim().lowercase()
        val rows = all.filter { (a, c, _) ->
            val key = "${a.id}|${c.name}"
            (chatFilter == null || (chatFilter == UNREAD && waits(a, c)) || chatFilter == a.id ||
                (chatFilter == REMIND && meta.reminders.containsKey(key)) ||
                (chatFilter?.startsWith(STATUS) == true && meta.chatStatus[key] == chatFilter!!.removePrefix(STATUS)) ||
                (chatFilter?.startsWith(LABEL) == true && chatFilter!!.removePrefix(LABEL) in labelIds(a.id, c.name))) &&
                (q.isEmpty() || c.name.lowercase().contains(q) || c.preview.lowercase().contains(q) || meta.notes[key].orEmpty().lowercase().contains(q))
        }.let { r -> if (chatFilter == REMIND) r.sortedBy { (a, c, _) -> meta.reminders["${a.id}|${c.name}"] ?: Long.MAX_VALUE }
            else if (!ruled.enabled) r
            // the user's rules first, the time inside them (the sort is stable)
            else r.map { t -> t to ruled.rank(t.second.unread > 0, meta.chatStatus["${t.first.id}|${t.second.name}"], labelIds(t.first.id, t.second.name).isNotEmpty(), order) }
                .sortedWith(compareBy(ChatSort.BY_RANK) { it.second }).map { it.first } }
        // accounts whose list has not come yet: a compact row with a spinner on top, not a footnote; only the
        // awake ones load, the sleeping ones say so and load on a tap
        val missing = shownAccounts().filter { chats[it.id].isNullOrEmpty() }
        val loading = missing.filter { views.containsKey(it.id) }
        val asleep = missing.filter { !views.containsKey(it.id) && canLoad(it.id) }
        if (asleep.isNotEmpty()) listRows.addView(TextView(this).apply {
            text = if (refreshing.isNotEmpty()) "Обновляются спящие: осталось ${refreshing.size}" else "Спят: ${asleep.size} (нажмите, чтобы обновить)"
            textSize = 12f; setTextColor(muted); setPadding(dp(12), dp(10), dp(12), dp(10))
            contentDescription = "Спят: " + asleep.joinToString(", ") { it.name }
            setOnClickListener { refreshSleeping(asleep.map { it.id }) }
            pressable(this, R_MD)
        })
        if (loading.isNotEmpty() && all.isNotEmpty()) listRows.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(4), dp(12), dp(8))
            addView(android.widget.ProgressBar(context, null, android.R.attr.progressBarStyleSmall).apply {
                isIndeterminate = true
                indeterminateTintList = android.content.res.ColorStateList.valueOf(muted)
            }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { marginEnd = dp(8) })
            addView(TextView(context).apply {
                text = "Загружаются: " + loading.joinToString(", ") { it.name }
                textSize = 12f; setTextColor(muted); maxLines = 2; ellipsize = android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        })
        if (rows.isEmpty()) {
            val hold = "долгим нажатием на чат"
            listRows.addView(when {
                all.isEmpty() -> emptyBox(R.drawable.ic_chats, "Чатов пока нет", "Список появится, когда откроются страницы аккаунтов")
                q.isNotEmpty() -> emptyBox(R.drawable.ic_search, "Ничего не найдено", "Попробуйте другое имя или слово")
                chatFilter == UNREAD -> emptyBox(R.drawable.ic_check, "Непрочитанных нет", "Все сообщения прочитаны")
                chatFilter?.startsWith(LABEL) == true -> emptyBox(R.drawable.ic_chats, "С этой меткой чатов нет", "Метка ставится $hold")
                chatFilter == REMIND -> emptyBox(R.drawable.ic_bell, "Напоминаний нет", "Напоминание ставится $hold")
                chatFilter?.startsWith(STATUS) == true -> emptyBox(R.drawable.ic_chats, "С этим статусом чатов нет", "Статус ставится $hold")
                else -> emptyBox(R.drawable.ic_chats, "Чатов пока нет", "У этого аккаунта в списке пусто")
            })
        }
        // the first hundred; the next ones once the list is scrolled near its end (moreRows)
        val shownKey = "$chatFilter|$q"
        if (shownKey != rowsKey) { rowsKey = shownKey; rowsLimit = ROWS_STEP }
        rowsLeft = rows.size > rowsLimit
        for ((a, c, _) in rows.take(rowsLimit)) listRows.addView(chatRow(a, c), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        // the long-press tip until the user closes it once (a view preference on this phone, not in Store)
        val ui = getSharedPreferences(UI_PREFS, MODE_PRIVATE)
        if (all.isNotEmpty() && !ui.getBoolean(TIP_LONG_PRESS, false)) listRows.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(12), dp(12), 0, 0)
            addView(TextView(context).apply {
                text = "Долгое нажатие на чат: шаблон, статус, напоминание, заметка и метки. Они видны только вам."
                textSize = 12f; setTextColor(muted)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(ImageView(context).apply {
                setImageResource(R.drawable.ic_close); setColorFilter(muted); contentDescription = "Скрыть подсказку"
                setPadding(dp(16), dp(16), dp(16), dp(16))
                setOnClickListener { ui.edit().putBoolean(TIP_LONG_PRESS, true).apply(); fillList() }
            }, LinearLayout.LayoutParams(dp(48), dp(48)))
        })
        listRows.addView(TextView(this).apply {
            text = "Список берётся со страниц Gem Space и никуда не отправляется."
            textSize = 12f; setTextColor(muted); setPadding(dp(12), dp(8), dp(12), 0)
        })
    }

    /** A row like Gem Space's own list: the chat's picture with the account's dot, name, time, last message, unread count. */
    private fun chatRow(a: Account, c: ChatRow): View {
        val fg = ContextCompat.getColor(this, R.color.fg)
        val muted = ContextCompat.getColor(this, R.color.muted)
        val accent = ContextCompat.getColor(this, R.color.accent)
        // small accent text and icons on the page take the darker accentText (4.5:1), the raw accent is 3.3:1 on white
        val accentText = ContextCompat.getColor(this, R.color.accentText)
        val large = resources.configuration.fontScale > 1.15f
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(8), dp(10), dp(8))
            minimumHeight = dp(68)
            tag = "c:${a.id}:${c.name}"
            background = android.graphics.drawable.RippleDrawable(
                android.content.res.ColorStateList.valueOf(ContextCompat.getColor(context, R.color.line)), null,
                GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(Color.WHITE) })
            setOnClickListener {
                val key = "${a.id}|${c.name}"
                if (meta.isDue(key)) { meta.reminders.remove(key); saveMeta() } // the reminder did its job
                closeList()
                backToList = true
                openChat(a.id, c.name)
            }
            setOnLongClickListener { chatActions(a, c.name); true }
        }
        row.addView(chatAvatar(a, c.name, c.avatar), LinearLayout.LayoutParams(dp(54), dp(54)).apply { marginEnd = dp(10) })
        val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        // the top line is the name's: only the note / reminder marks and the time share it
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        top.addView(TextView(this).apply {
            text = c.name; textSize = 16f; typeface = fontHeavy; setTextColor(fg); maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { width = 0 })
        val key = "${a.id}|${c.name}"
        // with a large Android font the marks give their room to the name (the long-press menu lists them too)
        if (!large) {
            fun mark(icon: Int, tint: Int, desc: String) = top.addView(ImageView(this).apply {
                setImageResource(icon); setColorFilter(tint); contentDescription = desc
            }, LinearLayout.LayoutParams(dp(14), dp(14)).apply { marginStart = dp(4) })
            // the reminder with the time it was set for («17:00», «завтра 9:00»), not only a bell
            meta.reminders[key]?.let { at ->
                val due = at <= System.currentTimeMillis()
                mark(R.drawable.ic_bell, if (due) accentText else muted, "Напоминание ${remindText(at)}")
                top.addView(TextView(this).apply {
                    text = remindText(at).removePrefix("сегодня в ").replace(" в ", " ")
                    textSize = 12f; typeface = fontBold; setTextColor(if (due) accentText else muted); maxLines = 1; setPadding(dp(2), 0, 0, 0)
                })
            }
        }
        top.addView(TextView(this).apply {
            text = c.time; textSize = 12f; setTextColor(if (c.unread > 0) accentText else muted); setPadding(dp(8), 0, 0, 0)
            if (c.unread > 0) typeface = fontBold
        })
        texts.addView(top)
        // the second line: status and label as one kind of pill, then the last message
        val bottom = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        fun pill(t: String, color: Int, filled: Boolean) = bottom.addView(TextView(this).apply {
            text = t; textSize = 12f; typeface = fontHeavy; setTextColor(labelInk(color)); maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END; maxWidth = dp(120)
            setPadding(dp(7), dp(2), dp(7), dp(2))
            background = GradientDrawable().apply {
                cornerRadius = dp(R_PILL).toFloat()
                if (filled) setColor((color and 0x00FFFFFF) or 0x33000000)
                else setStroke(dp(1), (labelInk(color) and 0x00FFFFFF) or 0x8C000000.toInt())
            }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
        // with a large Android font the pills shrink to dots (status round, label rounded square),
        // so the last message keeps most of the line; the long-press menu names them
        fun dot(color: Int, round: Boolean, desc: String) = bottom.addView(View(this).apply {
            contentDescription = desc
            background = GradientDrawable().apply {
                if (round) shape = GradientDrawable.OVAL else cornerRadius = dp(2).toFloat()
                setColor(labelInk(color))
            }
        }, LinearLayout.LayoutParams(dp(8), dp(8)).apply { marginEnd = dp(6) })
        val tags = labelIds(a.id, c.name).mapNotNull { id -> store.labels.firstOrNull { it.id == id } }
        if (large) {
            meta.status(key)?.let { st -> dot(st.color, true, "Статус: " + st.name) }
            if (tags.isNotEmpty()) dot(tags[0].color, false, "Метки: " + tags.joinToString(", ") { it.name })
        } else {
            // one readable status pill; a label next to it is a square dot, so the last message keeps its room
            val st = meta.status(key)
            if (st != null) pill("● " + st.name, st.color, false)
            if (tags.isNotEmpty()) {
                if (st != null) dot(tags[0].color, false, "Метки: " + tags.joinToString(", ") { it.name })
                else pill(tags[0].name + (if (tags.size > 1) "  +${tags.size - 1}" else ""), tags[0].color, true)
            }
        }
        bottom.addView(TextView(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            text = c.preview.ifEmpty { if (c.unread > 0) "Новое сообщение" else "" }
            textSize = 14f; setTextColor(muted); maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (c.unread > 0) bottom.addView(TextView(this).apply {
            text = if (c.unread > 999) "999+" else c.unread.toString()
            textSize = 12f; typeface = fontHeavy; setTextColor(Color.WHITE); gravity = Gravity.CENTER
            setPadding(dp(6), dp(2), dp(6), dp(2)); minWidth = dp(20); minHeight = dp(20)
            background = GradientDrawable().apply { cornerRadius = dp(R_PILL).toFloat(); setColor(ContextCompat.getColor(context, R.color.accentFill)) }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(8) })
        texts.addView(bottom, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(2) })
        // the note's first words on a line of their own, read without opening the chat
        meta.notes[key]?.lineSequence()?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let { n ->
            texts.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                contentDescription = "Заметка: $n"
                addView(ImageView(context).apply { setImageResource(R.drawable.ic_text); setColorFilter(muted) }, LinearLayout.LayoutParams(dp(13), dp(13)).apply { marginEnd = dp(4) })
                addView(TextView(context).apply {
                    text = n.take(120); textSize = 13f; setTextColor(muted); maxLines = 1
                    setTypeface(typeface, Typeface.ITALIC); ellipsize = android.text.TextUtils.TruncateAt.END
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(2) })
        }
        row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        return row
    }

    /** The contact's picture (or initials on a colour from the name) with the account's dot, in "Все чаты" and "Входящие" alike. */
    private fun chatAvatar(a: Account, name: String, avatar: String): FrameLayout {
        val ava = FrameLayout(this)
        ava.addView(TextView(this).apply {
            text = Store.initials(name.replace(NOT_WORD, " ").trim().ifEmpty { name })
            textSize = 16f; setTextColor(inkOn(chatColor(name))); typeface = fontHeavy; gravity = Gravity.CENTER
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(chatColor(name)) }
        }, FrameLayout.LayoutParams(dp(50), dp(50)))
        if (avatar.isNotEmpty()) {
            val img = ImageView(this).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                clipToOutline = true
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL }
            }
            ava.addView(img, FrameLayout.LayoutParams(dp(50), dp(50)))
            loadAvatar(avatar, img)
        }
        ava.addView(TextView(this).apply {
            text = Store.initials(a.name).take(1); textSize = 12f; includeFontPadding = false; setTextColor(inkOn(a.color)); typeface = fontHeavy; gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL; setColor(a.color)
                setStroke(dp(2), ContextCompat.getColor(this@MainActivity, R.color.page))
            }
        }, FrameLayout.LayoutParams(dp(21), dp(21), Gravity.END or Gravity.BOTTOM))
        return ava
    }

    /** Chats without a picture get a colour from their name; the account is shown by the dot. */
    private fun chatColor(name: String): Int {
        var h = 0L
        for (ch in name) h = (h * 31 + ch.code) and 0xFFFFFFFFL
        return Color.parseColor(CHAT_COLORS[(h % CHAT_COLORS.size).toInt()])
    }

    /** A picture a page sent as a data URL, decoded here (never fetched), scaled down near [px] with inSampleSize. */
    private fun decodeDataUrl(url: String, px: Int): android.graphics.Bitmap? = try {
        val bytes = android.util.Base64.decode(url.substringAfter(','), android.util.Base64.DEFAULT)
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0 || bounds.outWidth > 4096 || bounds.outHeight > 4096) null
        else {
            var sample = 1
            while (minOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= px) sample *= 2
            android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
        }
    } catch (e: Exception) { null }

    /** An account's own picture (shared/chats.js), decoded once per picture. */
    private fun accountAvatar(a: Account): android.graphics.Bitmap? {
        if (!a.avatar.startsWith("data:image/")) return null
        accountAvatars[a.id]?.let { (url, bmp) -> if (url == a.avatar) return bmp }
        if (a.avatar in avatarsFailed) return null
        val bmp = decodeDataUrl(a.avatar, dp(AVATAR_SIZE))
        if (bmp == null) { avatarsFailed += a.avatar; return null }
        accountAvatars[a.id] = a.avatar to bmp
        return bmp
    }

    /** A chat's picture, a data URL from its page: decoded off the main thread, once for all the rows that show it. */
    private fun loadAvatar(url: String, into: ImageView) {
        into.tag = url
        avatars[url]?.let { into.setImageBitmap(it); return }
        if (!url.startsWith("data:image/") || url in avatarsFailed) return
        avatarWaiters[url]?.let { it += into; return }
        avatarWaiters[url] = mutableListOf(into)
        val px = dp(50)
        avatarPool.execute {
            val bmp = decodeDataUrl(url, px)
            runOnUiThread {
                val waiting = avatarWaiters.remove(url).orEmpty()
                if (isDestroyed) return@runOnUiThread
                if (bmp == null) {
                    if (avatarsFailed.size > 500) avatarsFailed.clear()
                    avatarsFailed += url; return@runOnUiThread
                }
                avatars.put(url, bmp)
                waiting.forEach { if (it.tag == url) it.setImageBitmap(bmp) }
            }
        }
    }

    private fun fillFeed() {
        val fg = ContextCompat.getColor(this, R.color.fg)
        val muted = ContextCompat.getColor(this, R.color.muted)
        val items = shownFeedItems()
        if (items.isNotEmpty()) {
            // a text button in the accent (not a muted header-like line); it empties the whole feed, so it asks first
            addChip(TextView(this).apply {
                text = "Очистить"; textSize = 14f; typeface = fontHeavy
                setTextColor(ContextCompat.getColor(context, R.color.accentText))
                // the text starts at the avatars' edge (chips' 12dp + 2dp = the rows' 4dp + 10dp)
                gravity = Gravity.CENTER_VERTICAL; setPadding(dp(2), 0, dp(12), 0)
                setOnClickListener {
                    HvDialog(this@MainActivity)
                        .setTitle("Очистить «Входящие»?")
                        .setMessage("Пропадёт только этот список. В чатах Gem Space сообщения останутся.")
                        .setPositiveButton("Очистить") { _, _ ->
                            // a group on the strip: only what is shown goes
                            if (store.groups.shown == null) feed.clear(null) else shownAccounts().forEach { feed.clear(it.id) }
                            render(); fillList()
                        }
                        .setNegativeButton("Отмена", null)
                        .show()
                }
            })
        }
        if (items.isEmpty()) {
            listRows.addView(emptyBox(R.drawable.ic_bell, "Новых сообщений нет", if (store.groups.shown == null) "Здесь появятся сообщения всех аккаунтов, как только придут" else "Здесь появятся сообщения аккаунтов этой группы, как только придут"))
        }
        for (item in items) {
            val a = store.find(item.account) ?: continue
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(10), dp(8), dp(10), dp(8))
                tag = "f:${item.key}"
                background = android.graphics.drawable.RippleDrawable(
                    android.content.res.ColorStateList.valueOf(ContextCompat.getColor(context, R.color.line)), null,
                    GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(Color.WHITE) })
                setOnClickListener { closeList(); backToList = true; openFeedItem(item.key) }
            }
            // the same avatar as the chat's row in "Все чаты": the contact, with the account's dot
            val who = item.title.ifEmpty { a.name }
            row.addView(chatAvatar(a, who, ""), LinearLayout.LayoutParams(dp(54), dp(54)).apply { marginEnd = dp(10) })
            val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            top.addView(TextView(this).apply {
                // "● Поддержка": the dot in the account's colour, the name muted like the broadcast list
                val sb = android.text.SpannableStringBuilder("● ").append(a.name)
                sb.setSpan(android.text.style.ForegroundColorSpan(a.color), 0, 1, 0)
                text = sb; textSize = 12f; typeface = fontBold; setTextColor(muted); maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            top.addView(TextView(this).apply { text = feedTime(item.time); textSize = 12f; setTextColor(muted) })
            texts.addView(top)
            texts.addView(TextView(this).apply {
                text = item.title.ifEmpty { a.name }; textSize = 15f; typeface = fontHeavy; setTextColor(fg); maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            if (item.body.isNotEmpty()) texts.addView(TextView(this).apply {
                text = item.body; textSize = 14f; setTextColor(muted); maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            listRows.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        listRows.addView(TextView(this).apply {
            text = "Список собирается из уведомлений, пока Hivo Space работает. Спящие аккаунты сюда не пишут, важные отметьте «Не усыплять». Когда в аккаунте всё прочитано, его сообщения уходят отсюда."
            textSize = 12f; setTextColor(muted); setPadding(dp(12), dp(12), dp(12), 0)
        })
    }

    // ---------- labels on chats, kept in Store on this phone ----------

    private fun labelIds(account: String, name: String): List<String> = store.chatLabels["$account|$name"] ?: emptyList()

    /** The family's small question before something is deleted for good. */
    private fun confirmDelete(title: String, text: String, cancelled: () -> Unit = {}, delete: () -> Unit) {
        val d = HvDialog(this).setTitle(title).setMessage(text)
            .setPositiveButton("Удалить") { _, _ -> delete() }
            .setNegativeButton("Отмена") { _, _ -> cancelled() }.show()
        d.getButton(AlertDialog.BUTTON_POSITIVE)?.setTextColor(ContextCompat.getColor(this, R.color.danger))
    }

    private fun saveLabels() {
        Backup.clean(store.labels, store.chatLabels)
        store.save()
        refreshList()
    }

    /** Long press on a chat: tick its labels, or make a new one. */
    private fun chatLabelsDialog(a: Account, name: String) {
        val key = "${a.id}|$name"
        val names = store.labels.map { dotted(it) }.toTypedArray()
        val checked = store.labels.map { it.id in labelIds(a.id, name) }.toBooleanArray()
        val b = HvDialog(this).setTitle("Метки · $name")
        if (names.isEmpty()) b.setMessage("Меток пока нет. Метки видны только вам, по ним можно отфильтровать «Все чаты».")
        else b.setMultiChoiceItems(names, checked) { _, i, on ->
            val slot = store.chatLabels.getOrPut(key) { mutableListOf() }
            val id = store.labels[i].id
            if (on && id !in slot) slot += id else if (!on) slot.remove(id)
            if (slot.isEmpty()) store.chatLabels.remove(key)
            saveLabels()
        }
        b.setPositiveButton("Готово", null)
            .setNeutralButton("Новая метка…") { _, _ -> editLabel(null, key) }
            .show()
    }

    /** A destructive neutral button ("Удалить", "Убрать напоминание") in the danger colour; the theme keeps
     *  Cancel and other neutral buttons muted and only the positive one in the accent. Call after show(). */
    private fun AlertDialog.dangerNeutral(): AlertDialog {
        getButton(AlertDialog.BUTTON_NEUTRAL)?.apply {
            setTextColor(ContextCompat.getColor(this@MainActivity, R.color.danger))
            // danger and accentText are the same red (the brand accent is red), so weight tells them apart:
            // "Удалить" regular, the positive button keeps the bold
            ResourcesCompat.getFont(this@MainActivity, R.font.nunito_regular)?.let { typeface = it }
        }
        return this
    }

    /** "● Клиенты" with the dot in the label's (or status's) colour, for the pickers' lists. */
    private fun dotted(l: Label): CharSequence {
        val sb = android.text.SpannableStringBuilder("●  ").append(l.name)
        sb.setSpan(android.text.style.ForegroundColorSpan(labelInk(l.color)), 0, 1, 0)
        return sb
    }

    /** The colour choice of a label or status: the row shares the dialog's width in equal 48dp-high cells,
     *  each with a centred 32dp circle, so all eight fit without scrolling; the chosen one ringed. */
    private fun swatches(initial: Int, onPick: (Int) -> Unit): LinearLayout {
        var chosen = initial
        val fg = ContextCompat.getColor(this, R.color.fg)
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(10), 0, 0) }
        fun paint() {
            for (i in 0 until row.childCount) {
                val sw = (row.getChildAt(i) as FrameLayout).getChildAt(0) as ImageView
                val on = Store.COLORS[i] == chosen
                row.getChildAt(i).isSelected = on
                (sw.background as GradientDrawable).setStroke(dp(3), if (on) fg else Color.TRANSPARENT)
                // the ring and a white tick, as on the account sheet's swatches
                sw.setImageResource(if (on) R.drawable.ic_check else 0)
            }
        }
        Store.COLORS.forEach { c ->
            row.addView(FrameLayout(this).apply {
                addView(ImageView(context).apply {
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(c) }
                    setPadding(dp(7), dp(7), dp(7), dp(7)); setColorFilter(inkOn(c))
                }, FrameLayout.LayoutParams(dp(32), dp(32), Gravity.CENTER))
                contentDescription = colorName(c)
                setOnClickListener { chosen = c; paint(); onPick(c) }
            }, LinearLayout.LayoutParams(0, dp(48), 1f))
        }
        paint()
        return row
    }

    /** A label's name and colour; for an existing one also "Удалить". [assignTo] gets a new label at once. */
    private fun editLabel(l: Label?, assignTo: String?) {
        if (l == null && store.labels.size >= Backup.MAX_LABELS) {
            Toast.makeText(this, "Меток не больше ${Backup.MAX_LABELS}", Toast.LENGTH_SHORT).show(); return
        }
        var color = l?.color ?: Store.COLORS[store.labels.size % Store.COLORS.size]
        val input = styleField(EditText(this).apply {
            setText(l?.name ?: ""); hint = "Например, Клиенты или Ждёт оплаты"; isSingleLine = true
            filters = arrayOf(android.text.InputFilter.LengthFilter(30))
        })
        val colorRow = swatches(color) { color = it }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(8), dp(24), 0)
            addView(input); addView(colorRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        val b = HvDialog(this)
            .setTitle(if (l == null) "Новая метка" else "Метка")
            .setView(box)
            .setPositiveButton(if (l == null) "Создать" else "Сохранить") { _, _ ->
                val name = input.text.toString().trim()
                if (name.isEmpty()) return@setPositiveButton
                if (l != null) { l.name = name; l.color = color } else {
                    val id = "l" + System.currentTimeMillis().toString(36)
                    store.labels += Label(id, name, color)
                    if (assignTo != null) store.chatLabels.getOrPut(assignTo) { mutableListOf() }.add(id)
                }
                saveLabels()
            }
            .setNegativeButton("Отмена", null)
        if (l != null) b.setNeutralButton("Удалить") { _, _ ->
            confirmDelete("Удалить метку «${l.name}»?", "Она снимется со всех чатов.") { store.labels.remove(l); saveLabels() }
        }
        b.show().dangerNeutral()
    }

    /** Opens a chat of "Все чаты": switches to its account and clicks the chat's row in the page. */
    private fun openChat(account: String, name: String) {
        if (store.find(account) == null) return
        switchTo(account)
        views[account]?.evaluateJavascript("window.__gemspaceOpenChat && window.__gemspaceOpenChat(${JSONObject.quote(name)})", null)
    }

    // ---------- notes, statuses, reminders and templates (Crm.kt), kept in Store on this phone ----------

    private val meta get() = store.meta

    private fun saveMeta() {
        meta.clean()
        store.save()
        refreshList()
        remindCheck()
        pushMeta()
    }

    /** What each account's page was last given for Gem Space's own menus, to send only changes. */
    private val metaSent = mutableMapOf<String, String>()

    /** When each account sent its broadcast and forwarded messages of the last hour, for the hourly limit (kept in Store). */
    private val sentAt get() = store.sentAt
    /** Accounts whose page is forwarding a message right now (shared/forward.js) and since when it last said so:
     *  never put to sleep. A page that falls silent for 10 minutes or starts loading again is no longer busy. */
    private val busy = mutableMapOf<String, Long>()

    private fun isBusy(id: String): Boolean {
        val at = busy[id] ?: return false
        if (android.os.SystemClock.elapsedRealtime() - at < BUSY_MS) return true
        busy -= id
        return false
    }

    /** One more message sent by [account] (a broadcast or a forward): today's count and the last hour's times. */
    private fun countSent(account: String) {
        val now = System.currentTimeMillis()
        val t = sentAt.getOrPut(account) { mutableListOf() }
        t.removeAll { now - it >= 3_600_000L }
        t += now
        store.sent[account] = store.sentToday(account) + 1
        store.save()
        pushMeta()
    }

    /** The limits a forward started in the page of [id] keeps to (shared/forward.js), the same as on Windows. */
    private fun sendLimits(id: String): JSONObject {
        val s = store.settings
        val now = System.currentTimeMillis()
        val recent = JSONArray()
        sentAt[id].orEmpty().filter { now - it < 3_600_000L }.forEach { recent.put(it) }
        return JSONObject().put("limit", s.bcLimit).put("min", s.bcPauseMin).put("max", s.bcPauseMax).put("today", store.sentToday(id))
            .put("recent", recent).put("hour", BC_HOUR_MAX).put("every", BC_BREAK_EVERY).put("rest_min", BC_BREAK_MIN).put("rest_max", BC_BREAK_MAX)
            .put("warned", s.bcWarned)
    }

    /** Gives each loaded account's page its statuses, reminders, notes and templates (shared/crm.js). */
    private fun pushMeta() {
        for ((id, wv) in views) {
            val json = meta.page(id).put("send", sendLimits(id)).toString()
            if (metaSent[id] == json) continue
            metaSent[id] = json
            wv.evaluateJavascript("window.__hoviMeta && window.__hoviMeta($json)", null)
        }
    }

    /** "сегодня в 18:00", "завтра в 9:00", "28 нояб. в 9:00", as on Windows */
    private fun remindText(at: Long): String {
        val day = { ms: Long -> java.util.Calendar.getInstance().apply { timeInMillis = ms; set(java.util.Calendar.HOUR_OF_DAY, 0); set(java.util.Calendar.MINUTE, 0); set(java.util.Calendar.SECOND, 0); set(java.util.Calendar.MILLISECOND, 0) }.timeInMillis }
        val diff = Math.round((day(at) - day(System.currentTimeMillis())) / 86_400_000.0).toInt()
        val ru = java.util.Locale.forLanguageTag("ru")
        val hm = java.text.SimpleDateFormat("HH:mm", ru).format(java.util.Date(at))
        return when (diff) {
            0 -> "сегодня в $hm"
            1 -> "завтра в $hm"
            -1 -> "вчера в $hm"
            else -> java.text.SimpleDateFormat("d MMM", ru).format(java.util.Date(at)) + " в $hm"
        }
    }

    private fun at9(daysAhead: Int): Long = java.util.Calendar.getInstance().apply {
        add(java.util.Calendar.DAY_OF_YEAR, daysAhead); set(java.util.Calendar.HOUR_OF_DAY, 9); set(java.util.Calendar.MINUTE, 0)
        set(java.util.Calendar.SECOND, 0); set(java.util.Calendar.MILLISECOND, 0)
    }.timeInMillis

    private fun nextMonday9(): Long {
        val dow = java.util.Calendar.getInstance().get(java.util.Calendar.DAY_OF_WEEK) // Sunday = 1, Monday = 2
        val add = ((java.util.Calendar.MONDAY - dow + 7) % 7).let { if (it == 0) 7 else it }
        return at9(add)
    }

    private val remindQuick: List<Pair<String, () -> Long>> get() = listOf(
        "Через 1 час" to { System.currentTimeMillis() + 3_600_000L },
        "Через 3 часа" to { System.currentTimeMillis() + 3 * 3_600_000L },
        "Завтра в 9:00" to { at9(1) },
        "В понедельник в 9:00" to { nextMonday9() },
    )

    /** Long press on a chat of "Все чаты": what to do with it. */
    private fun chatActions(a: Account, name: String) {
        val key = "${a.id}|$name"
        val st = meta.status(key)
        val at = meta.reminders[key]
        val labelNames = labelIds(a.id, name).mapNotNull { id -> store.labels.firstOrNull { it.id == id }?.name }
        val unread = (chats[a.id]?.firstOrNull { it.name == name }?.unread ?: 0) > 0
        // first what is done with one tap: the sender sees «Прочитано», «Отложить» hides it from the unread for an hour
        val first = listOfNotNull(if (unread) "Прочитано" else null, "Отложить на 1 ч")
        val items = arrayOf(
            "Ответить шаблоном",
            if (st != null) "Статус: ${st.name}" else "Статус",
            if (at != null) "Напоминание: ${remindText(at)}" else "Напомнить",
            if (meta.notes[key].isNullOrEmpty()) "Заметка" else "Изменить заметку",
            // the first label by name ("Метки: Ждут оплату +1"), not a bare count
            if (labelNames.isNotEmpty()) "Метки: " + labelNames[0] + (if (labelNames.size > 1) " +${labelNames.size - 1}" else "") else "Метки",
        )
        // «Покинуть группу» / «Удалить чат»; a chat whose kind the page has not told yet gets both
        val kind = chats[a.id]?.firstOrNull { it.name == name }?.kind.orEmpty()
        val gone = if (kind.isNotEmpty()) listOf(kind) else listOf("group", "p2p")
        val all = first.toTypedArray() + items + gone.map { GONE.getValue(it).item }
        HvDialog(this).setTitle(name).setItems(all) { _, at0 ->
            val i = at0 - first.size
            when (i) {
                -1 -> { meta.reminders[key] = System.currentTimeMillis() + 3_600_000L; saveMeta(); remindToast(key) }
                -2 -> markRead(listOf(a.id to name))
                0 -> pickTemplate(a.id, name)
                1 -> statusDialog(key)
                2 -> remindDialog(key, name)
                3 -> noteDialog(key, name, a)
                4 -> chatLabelsDialog(a, name)
                else -> leaveChat(a, name, gone[i - items.size])
            }
        }.setNegativeButton("Отмена", null).show()
    }

    /** «Прочитано» / «Прочитать все» (shared/forward.js, __hoviRead); a sleeping account is left alone. */
    private fun markRead(list: List<Pair<String, String>>) {
        val by = list.groupBy({ it.first }, { it.second })
        var asleep = 0
        for ((id, names) in by) {
            val wv = views[id]
            if (wv == null || id !in pageReady) { asleep++; continue }
            wv.evaluateJavascript("window.__hoviRead && window.__hoviRead(${org.json.JSONArray(names.take(500))})", null)
        }
        if (asleep > 0) Toast.makeText(this, if (by.size == 1) "Аккаунт спит: откройте его, чтобы отметить чаты прочитанными"
            else "Спят аккаунтов: $asleep. Их чаты остались непрочитанными", Toast.LENGTH_LONG).show()
    }

    /** The senders see it, so many at once are asked about. */
    private fun readAll(list: List<Pair<String, String>>) {
        HvDialog(this).setTitle("Прочитать все?")
            .setMessage("Прочитанными станут чаты из этого списка: ${list.size}. Собеседники увидят, что вы прочитали сообщения.")
            .setPositiveButton("Прочитать") { _, _ -> markRead(list) }.setNegativeButton("Отмена", null).show()
    }

    private class Gone(val item: String, val title: String, val ok: String, val text: String)
    private val GONE = mapOf(
        "group" to Gone("Покинуть группу", "Покинуть группу", "Покинуть",
            "Вы выйдете из группы, и она сразу удалится из списка чатов этого аккаунта. Вернуться можно будет только по новому приглашению."),
        "channel" to Gone("Покинуть канал", "Покинуть канал", "Покинуть",
            "Вы отпишетесь от канала, и он сразу удалится из списка чатов этого аккаунта."),
        "p2p" to Gone("Удалить чат", "Удалить чат", "Удалить", "Переписка удалится из списка чатов этого аккаунта."),
    )
    private var goneToken = ""

    /** Asked once more, then the account's page leaves the group (if it is one) and deletes the chat through
     *  Gem Space itself (shared/forward.js, __hoviGone). The answer comes through the bridge ("sent"). */
    private fun leaveChat(a: Account, name: String, kind: String) {
        val g = GONE.getValue(kind)
        HvDialog(this).setTitle("${g.title} «$name»?").setMessage(g.text)
            .setPositiveButton(g.ok) { _, _ ->
                if (store.find(a.id) == null) return@setPositiveButton
                switchTo(a.id)
                var waited = 0
                bcHandler.post(object : Runnable {
                    override fun run() {
                        if (isDestroyed) return
                        val wv = views[a.id] ?: return
                        if (a.id !in pageReady) {
                            if (waited < 30_000) { waited += 500; bcHandler.postDelayed(this, 500) }
                            else Toast.makeText(this@MainActivity, "Страница аккаунта не загрузилась", Toast.LENGTH_LONG).show()
                            return
                        }
                        val token = store.newId()
                        goneToken = token
                        val q = { v: String -> JSONObject.quote(v) }
                        wv.evaluateJavascript(
                            "if (window.__hoviGone) window.__hoviGone(${q(name)}, ${q(kind)}, ${q(token)}); " +
                                "else if (window.__gemspaceSent) window.__gemspaceSent({ token: ${q(token)}, ok: false, error: 'Страница ещё не загрузилась' });", null)
                    }
                })
            }
            .setNegativeButton("Отмена", null)
            .show().getButton(AlertDialog.BUTTON_POSITIVE)?.setTextColor(ContextCompat.getColor(this, R.color.danger))
    }

    /** The page's answer for «Покинуть группу» / «Удалить чат» (bridge "sent"); false when the token is not its. */
    private fun goneResult(token: String, ok: Boolean, error: String): Boolean {
        if (goneToken.isEmpty() || token != goneToken) return false
        goneToken = ""
        Toast.makeText(this, if (ok) "Готово: чат удалён из списка" else error.ifEmpty { "Не получилось" }, Toast.LENGTH_LONG).show()
        return true
    }

    private fun statusDialog(key: String) {
        val cur = meta.chatStatus[key]
        val names = meta.statuses.map { dotted(it) }.toTypedArray()
        val b = HvDialog(this).setTitle("Статус · ${key.substringAfter('|')}")
        if (names.isEmpty()) b.setMessage("Статусов нет. У чата один статус, например «В работе» или «Ждёт оплаты».")
        else b.setSingleChoiceItems(names, meta.statuses.indexOfFirst { it.id == cur }) { d, i ->
            meta.chatStatus[key] = meta.statuses[i].id
            saveMeta(); d.dismiss()
        }
        b.setNeutralButton("Новый статус…") { _, _ -> editStatus(null, key) }
        if (cur != null) b.setNegativeButton("Без статуса") { _, _ -> meta.chatStatus.remove(key); saveMeta() }
        else b.setNegativeButton("Отмена", null)
        b.show()
    }

    /** A status's name and colour; for an existing one also "Удалить". [assignTo] gets a new status at once. */
    private fun editStatus(s: Label?, assignTo: String?) {
        if (s == null && meta.statuses.size >= ChatMeta.MAX_STATUSES) {
            Toast.makeText(this, "Статусов не больше ${ChatMeta.MAX_STATUSES}", Toast.LENGTH_SHORT).show(); return
        }
        var color = s?.color ?: Store.COLORS[meta.statuses.size % Store.COLORS.size]
        val input = styleField(EditText(this).apply {
            setText(s?.name ?: ""); hint = "Например, В работе"; isSingleLine = true
            filters = arrayOf(android.text.InputFilter.LengthFilter(30))
        })
        val colorRow = swatches(color) { color = it }
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(8), dp(24), 0)
            addView(input); addView(colorRow, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        val b = HvDialog(this)
            .setTitle(if (s == null) "Новый статус" else "Статус")
            .setView(box)
            .setPositiveButton(if (s == null) "Создать" else "Сохранить") { _, _ ->
                val name = input.text.toString().trim()
                if (name.isEmpty()) return@setPositiveButton
                if (s != null) { s.name = name; s.color = color } else {
                    val id = "s" + System.currentTimeMillis().toString(36)
                    meta.statuses += Label(id, name, color)
                    if (assignTo != null) meta.chatStatus[assignTo] = id
                }
                saveMeta()
            }
            .setNegativeButton("Отмена", null)
        if (s != null) b.setNeutralButton("Удалить") { _, _ ->
            confirmDelete("Удалить статус «${s.name}»?", "Он снимется со всех чатов.") { meta.statuses.remove(s); saveMeta() }
        }
        b.show().dangerNeutral()
    }

    private fun remindDialog(key: String, name: String) {
        val cur = meta.reminders[key]
        val quick = remindQuick
        val items = (quick.map { it.first } + "Выбрать время…").toTypedArray()
        // a message would hide the list, so the time already set goes into the title
        val b = HvDialog(this).setTitle(if (cur != null) "Напоминание: ${remindText(cur)}" else "Напоминание · $name")
            .setItems(items) { _, i ->
                if (i < quick.size) { meta.reminders[key] = quick[i].second(); saveMeta(); remindToast(key) }
                else pickTime(key)
            }
        // the destructive "Убрать" on the left (neutral, danger colour), "Отмена" in its usual place
        if (cur != null) b.setNeutralButton("Убрать напоминание") { _, _ -> meta.reminders.remove(key); saveMeta() }
        b.setNegativeButton("Отмена", null)
        b.show().dangerNeutral()
    }

    private fun remindToast(key: String) {
        meta.reminders[key]?.let { Toast.makeText(this, "Напомню ${remindText(it)}", Toast.LENGTH_SHORT).show() }
    }

    private fun pickTime(key: String) {
        val c = java.util.Calendar.getInstance().apply { timeInMillis = meta.reminders[key] ?: at9(1) }
        android.app.DatePickerDialog(this, R.style.Theme_Gemspace_Dialog, { _, y, m, d ->
            android.app.TimePickerDialog(this, R.style.Theme_Gemspace_Dialog, picked@{ _, h, min ->
                val at = java.util.Calendar.getInstance().apply { set(y, m, d, h, min, 0); set(java.util.Calendar.MILLISECOND, 0) }.timeInMillis
                if (at < System.currentTimeMillis() - 60_000) { Toast.makeText(this, "Это время уже прошло", Toast.LENGTH_SHORT).show(); return@picked }
                meta.reminders[key] = at; saveMeta(); remindToast(key)
            }, c.get(java.util.Calendar.HOUR_OF_DAY), c.get(java.util.Calendar.MINUTE), true).show()
        }, c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH), c.get(java.util.Calendar.DAY_OF_MONTH)).apply {
            datePicker.minDate = System.currentTimeMillis() - 1000
        }.show()
    }

    private fun noteDialog(key: String, name: String, a: Account) {
        val cur = meta.notes[key].orEmpty()
        val input = styleField(EditText(this).apply {
            setText(cur); setSelection(cur.length)
            hint = "Например: оптовик, скидка 10%, звонить после 15:00"
            minLines = 4; maxLines = 10; gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(android.text.InputFilter.LengthFilter(ChatMeta.NOTE_MAX))
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(8), dp(24), 0)
            addView(input)
            addView(TextView(context).apply {
                text = "Видна только вам, в списке «Все чаты»."; textSize = 12f
                setTextColor(ContextCompat.getColor(context, R.color.muted)); setPadding(0, dp(6), 0, 0)
            })
        }
        val b = HvDialog(this).setTitle("Заметка · $name").setView(box)
            .setPositiveButton("Сохранить") { _, _ ->
                val t = input.text.toString().trim()
                if (t.isEmpty()) meta.notes.remove(key) else meta.notes[key] = t
                saveMeta()
            }
        if (cur.isNotEmpty()) b.setNeutralButton("Удалить") { _, _ -> meta.notes.remove(key); saveMeta() }
        b.setNegativeButton("Отмена", null).show().dangerNeutral()
        input.requestFocus()
    }

    // ---------- templates: put into the message field of a chat, the user sends it ----------

    private fun pickTemplate(account: String?, name: String?) {
        if (meta.templates.isEmpty()) { templatesDialog(); return }
        HvDialog(this).setTitle(if (name != null) "Шаблон · $name" else "Вставить в открытый чат")
            // title and the start of the text, so it is clear what will be inserted
            .setAdapter(templateAdapter(meta.templates, edit = false, textLines = 1)) { _, i -> insertTemplate(meta.templates[i].text, account, name) }
            .setNeutralButton("Изменить шаблоны…") { _, _ -> templatesDialog() }
            .setNegativeButton("Отмена", null).show()
    }

    private var tplToken = ""
    private var tplWaited = 0
    /** a newer template cancels the wait of the one before */
    private var tplGen = 0
    /** the account a template is going into: it is not put to sleep meanwhile */
    private var tplAccount: String? = null

    private fun insertTemplate(text: String, account: String?, name: String?) {
        val id = account ?: store.active ?: return
        if (store.find(id) == null) return
        if (name != null) {
            if (listOpen) closeList()
            backToList = true
        }
        val gen = ++tplGen
        tplToken = ""
        tplAccount = id
        switchTo(id)
        tplWaited = 0
        tplRun(id, name, text, gen)
    }

    private fun tplRun(id: String, name: String?, text: String, gen: Int) {
        if (gen != tplGen || isDestroyed) return
        val wv = views[id]
        if (wv == null) { tplAccount = null; return }
        if (id !in pageReady) {
            // a sleeping account was just woken: its page has to load first
            if (tplWaited < 30_000) { tplWaited += 500; bcHandler.postDelayed({ tplRun(id, name, text, gen) }, 500) }
            else { tplAccount = null; Toast.makeText(this, "Страница аккаунта не загрузилась", Toast.LENGTH_LONG).show() }
            return
        }
        val token = store.newId()
        tplToken = token
        // the page answers within seconds; one that never does no longer keeps the account awake
        bcHandler.postDelayed({ if (tplToken == token) { tplToken = ""; tplAccount = null } }, 30_000)
        val names = JSONArray((chats[id] ?: emptyList()).map { it.name }).toString()
        val q = { v: String -> JSONObject.quote(v) }
        wv.evaluateJavascript(
            "if (window.__gemspaceInsert) window.__gemspaceInsert(${if (name != null) q(name) else "null"}, ${q(text)}, $names, ${q(token)}); " +
                "else if (window.__gemspaceSent) window.__gemspaceSent({ token: ${q(token)}, ok: false, error: 'Страница ещё не загрузилась' });", null)
        wv.requestFocus()
    }

    /** The page's answer for a template (bridge "sent"); false when the token is not a template's. */
    private fun tplResult(token: String, ok: Boolean, error: String): Boolean {
        if (tplToken.isEmpty() || token != tplToken) return false
        tplToken = ""
        tplAccount = null
        if (!ok) Toast.makeText(this, "Шаблон не вставлен: ${dupText(error).ifEmpty { "ошибка" }}", Toast.LENGTH_LONG).show()
        return true
    }

    /** Two chats with the target's name (shared/chats.js answers "E_DUP"): nothing was typed or sent. */
    private fun isDup(error: String) = error.startsWith("E_DUP") || error.startsWith("Два чата с именем")

    /** The page's error for the user: its code E_DUP in words, anything else as it came. */
    private fun dupText(error: String) =
        if (error.startsWith("E_DUP")) error.removePrefix("E_DUP").trimStart(':', ' ').ifEmpty { "два чата с таким именем, откройте нужный и вставьте вручную" } else error

    private fun templatesDialog() {
        val list = meta.templates
        val b = HvDialog(this).setTitle("Шаблоны")
        if (list.isEmpty()) {
            b.setMessage("Готовые ответы для всех аккаунтов. Шаблон вставляется в поле сообщения открытого чата, а отправляете вы сами. {имя} заменится на имя из чата.\n\nВставить: кнопка ⚡ у поля сообщения в Gem Space или долгое нажатие на чат в списке «Все чаты».")
                .setNeutralButton("Добавить примеры") { _, _ ->
                    addTemplateExamples()
                    templatesDialog()
                }
        } else {
            b.setAdapter(templateAdapter(list, edit = true, textLines = 2)) { _, i -> editTemplate(list[i]) }
        }
        b.setPositiveButton("Новый шаблон") { _, _ -> editTemplate(null) }
            .setNegativeButton("Готово", null).show()
    }

    /** Template rows: the title strong, the text muted with an ellipsis (not cut at 60 characters mid-word);
     *  with [edit] a muted pencil at the end shows that a tap opens the template for editing. */
    private fun templateAdapter(list: List<Template>, edit: Boolean, textLines: Int): android.widget.BaseAdapter {
        val fg = ContextCompat.getColor(this, R.color.fg)
        val muted = ContextCompat.getColor(this, R.color.muted)
        return object : android.widget.BaseAdapter() {
            override fun getCount(): Int = list.size
            override fun getItem(i: Int): Any = list[i]
            override fun getItemId(i: Int): Long = i.toLong()
            override fun getView(i: Int, convertView: View?, parent: ViewGroup?): View = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(24), dp(12), dp(24), dp(12))
                val texts = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
                texts.addView(TextView(context).apply {
                    text = list[i].title.ifEmpty { "Без названия" }; textSize = 15f; typeface = fontHeavy; setTextColor(fg)
                    maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END
                })
                texts.addView(TextView(context).apply {
                    text = list[i].text.replace('\n', ' '); textSize = 13f; setTextColor(muted)
                    maxLines = textLines; ellipsize = android.text.TextUtils.TruncateAt.END; setPadding(0, dp(2), 0, 0)
                })
                addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                if (edit) addView(ImageView(context).apply {
                    setImageResource(R.drawable.ic_edit); setColorFilter(muted); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
                }, LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginStart = dp(12) })
            }
        }
    }

    private fun addTemplateExamples() {
        val base = System.currentTimeMillis().toString(36)
        ChatMeta.EXAMPLES.forEachIndexed { i, (title, text) -> meta.templates += Template("t$base$i", title, text) }
        saveMeta()
    }

    private fun editTemplate(t: Template?) {
        if (t == null && meta.templates.size >= ChatMeta.MAX_TEMPLATES) {
            Toast.makeText(this, "Шаблонов не больше ${ChatMeta.MAX_TEMPLATES}", Toast.LENGTH_SHORT).show(); return
        }
        val titleField = styleField(EditText(this).apply {
            setText(t?.title ?: ""); hint = "Название, например Приветствие"; isSingleLine = true
            filters = arrayOf(android.text.InputFilter.LengthFilter(40))
        })
        val textField = styleField(EditText(this).apply {
            setText(t?.text ?: ""); hint = "Здравствуйте, {имя}! …"
            minLines = 4; maxLines = 10; gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(android.text.InputFilter.LengthFilter(ChatMeta.TEMPLATE_MAX))
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(8), dp(24), 0)
            addView(titleField)
            addView(textField, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
            addView(TextView(context).apply {
                text = "{имя} заменится на имя из чата, например «Ирина»."; textSize = 12f
                setTextColor(ContextCompat.getColor(context, R.color.muted)); setPadding(0, dp(6), 0, 0)
            })
        }
        val b = HvDialog(this).setTitle(if (t == null) "Новый шаблон" else "Шаблон").setView(box)
            .setPositiveButton(if (t == null) "Создать" else "Сохранить") { _, _ ->
                val body = textField.text.toString().trim()
                if (body.isEmpty()) { Toast.makeText(this, "Шаблон без текста не сохранён", Toast.LENGTH_SHORT).show(); return@setPositiveButton }
                val head = titleField.text.toString().trim()
                if (t != null) { t.title = head; t.text = body } else meta.templates += Template("t" + System.currentTimeMillis().toString(36), head, body)
                saveMeta()
                templatesDialog()
            }
            .setNegativeButton("Отмена") { _, _ -> templatesDialog() }
        if (t != null) b.setNeutralButton("Удалить") { _, _ ->
            confirmDelete("Удалить шаблон?", "Вернуть его будет нельзя.", { templatesDialog() }) { meta.templates.remove(t); saveMeta(); templatesDialog() }
        }
        b.show().dangerNeutral()
    }

    // ---------- reminders come due: a notification once for each time set, checked while Hivo Space runs ----------

    private val told = HashMap<String, Long>()
    private val remindTick = object : Runnable {
        override fun run() {
            remindCheck()
            if (meta.reminders.isNotEmpty()) refreshList() // a bell turns red when its time comes
            // newer Android no longer sends the low-memory levels of onTrimMemory: ask it here too
            val mi = android.app.ActivityManager.MemoryInfo()
            (getSystemService(ACTIVITY_SERVICE) as? android.app.ActivityManager)?.getMemoryInfo(mi)
            if (mi.lowMemory) sleepSome(all = false)
            bcHandler.postDelayed(this, 20_000)
        }
    }

    private fun remindCheck() {
        if (demo) return // no heads-up notifications over the screenshots
        val now = System.currentTimeMillis()
        for (key in meta.due(told, now)) {
            val at = meta.reminders[key] ?: continue
            told[key] = at
            val acc = store.find(key.substringBefore('|')) ?: continue
            // the note is a message's kind of text: hidden like one when the settings say so
            val note = if (store.settings.notifyPreview) meta.notes[key]?.lineSequence()?.firstOrNull()?.take(120).orEmpty() else ""
            Notifier.reminder(this, acc, key.substringAfter('|'), note)
        }
    }

    // ---------- Рассылка: the user's text to chats they picked, one by one, with random pauses ----------
    // To chats the accounts already list or to people found by phone number (Numbers.kt), within a daily limit per account. Each message
    // goes in the background: the account's page is loaded hidden if it sleeps (never opened, shown or focused)
    // and sends it through Gem Space's own messaging service without opening the chat (shared/forward.js,
    // __hoviSendBg). A page that cannot ("E_NOBG") is opened and types it (shared/chats.js, __gemspaceSend).
    // The page answers through the bridge ("sent").
    /** [visible]: this message goes the visible way (the account opened, the text typed) */
    private class BcItem(val account: String, val name: String) { var status = "wait"; var error = ""; var visible = false }
    private class Bc(val items: List<BcItem>, val text: String, val files: List<BcFile> = emptyList()) {
        /** the page has been given the files for the message in flight: asked again, it is an error */
        var handed = false
        var i = 0; var stop = false; var done = false; var nextAt = 0L; var reason = ""; var fails = 0; var token = ""; var waitedMs = 0
        var sent = 0; var note = ""
        /** tokens the page did not answer in time, and their account: a late "sent" still counts against the limits */
        val late = HashMap<String, String>()
        /** accounts whose chats failed for the account's own sake (bcAccountTrouble), and how often */
        val down = HashMap<String, Int>()
        /** accounts with no new chats left today (Gem Space's own limit) */
        val full = HashSet<String>()
    }
    private var bc: Bc? = null
    private val bcHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private lateinit var bcCard: LinearLayout

    private fun bcPersonal(text: String, name: String): String = Numbers.personal(text, name)

    // ---------- «По номерам»: which phone numbers have a Gem Space account (Numbers.kt) ----------

    /** the check that runs: one number at a time through one account's page */
    private class NumsRun(val account: String) { var x: PhoneNumber? = null; var token = ""; var waitedMs = 0; var fails = 0; var done = 0; var stop = false; var restUntil = 0L }
    private var numsRun: NumsRun? = null
    private var numsReason = ""
    /** what waits for the number on its way before it goes on (a broadcast's start) */
    private var numsThen: (() -> Unit)? = null
    /** redraws «По номерам» while the form shows it */
    private var numsDraw: (() -> Unit)? = null

    /** The accounts that write to numbers: the chosen ones that still exist, else the first. */
    private fun numsAccounts(): List<String> = store.accounts.map { it.id }.filter { it in store.numbers.accounts }.ifEmpty { store.accounts.take(1).map { it.id } }

    private fun numsCheck() {
        val n = store.numbers
        numsReason = if (bc?.done == false) "Идёт рассылка: проверить номера можно после неё." else ""
        val account = numsAccounts().firstOrNull()
        if (numsRun != null || numsReason.isNotEmpty() || account == null) { numsDraw?.invoke(); return }
        n.list.forEach { if (it.state == "err") { it.state = ""; it.error = "" } }
        numsRun = NumsRun(account)
        numsStep()
    }

    /** Ends the check; [then] once the number on its way has its answer. */
    private fun numsHalt(then: (() -> Unit)? = null) {
        val run = numsRun
        if (run == null) { then?.invoke(); return }
        run.stop = true
        numsThen = then
        if (run.token.isEmpty()) numsEnd(run) else numsDraw?.invoke()
    }

    private fun numsEnd(run: NumsRun) {
        if (numsRun !== run) return
        numsRun = null
        store.save()
        numsDraw?.invoke()
        val then = numsThen
        numsThen = null
        then?.invoke()
    }

    private fun numsStep() {
        val run = numsRun ?: return
        run.restUntil = 0
        val x = store.numbers.list.firstOrNull { it.state.isEmpty() }
        if (run.stop || x == null || isDestroyed) { numsEnd(run); return }
        run.x = x
        numsDraw?.invoke()
        val id = run.account
        if (store.find(id) == null) { numsAnswer(run, false, "E_ACCOUNT: Аккаунт удалён"); return }
        // woken hidden, as for a broadcast (bcStep)
        if (!views.containsKey(id)) {
            if (id in crashed || !canLoad(id)) { numsAnswer(run, false, "E_ACCOUNT: Аккаунт не загружается в фоне, откройте его"); return }
            createWebView(id); enforceSleep(); render()
        }
        val wv = views[id]
        if (wv == null || id !in pageReady || id !in chatsSeen) {
            if (run.waitedMs >= 30_000) { run.waitedMs = 0; numsAnswer(run, false, "Страница аккаунта не загрузилась"); return }
            run.waitedMs += 500
            bcHandler.postDelayed({ if (numsRun === run) numsStep() }, 500)
            return
        }
        run.waitedMs = 0
        val token = store.newId()
        run.token = token
        wv.evaluateJavascript(
            "if (window.__hoviPhone) window.__hoviPhone('${x.phone}', '$token'); " +
                "else if (window.__gemspaceSent) window.__gemspaceSent({ token: '$token', ok: false, error: 'Страница ещё не загрузилась' });", null)
        bcHandler.postDelayed({ if (numsRun === run && run.token == token) numsAnswer(run, false, "Страница не ответила") }, 90_000)
    }

    /** The page's answer for a number (bridge "sent"); false when the token is not its. */
    private fun numsResult(token: String, ok: Boolean, error: String): Boolean {
        val run = numsRun ?: return false
        if (run.token.isEmpty() || run.token != token) return false
        numsAnswer(run, ok, error)
        return true
    }

    private fun numsAnswer(run: NumsRun, ok: Boolean, text: String) {
        run.token = ""
        val x = run.x ?: return
        run.x = null
        if (ok && store.numbers.answer(x, text)) { run.fails = 0; run.done++ } else {
            val why = if (ok) "Непонятный ответ страницы" else text
            x.state = "err"; x.error = why.replace(Regex("^[A-Z0-9_]+:\\s*"), "").take(160).ifEmpty { "Не проверено" }
            // Gem Space's own limit or a changed page: asking on would only make it worse
            if (why.startsWith("E_")) { numsReason = "${x.error}. Проверка остановлена."; run.stop = true }
            else if (++run.fails >= 3) { numsReason = "Три ошибки подряд, проверка остановлена: ${x.error}."; run.stop = true }
        }
        store.save()
        if (run.stop || store.numbers.list.none { it.state.isEmpty() }) { numsEnd(run); return }
        val rest = run.done > 0 && run.done % Numbers.REST_EVERY == 0
        val ms = ((if (rest) Numbers.REST_MIN + Math.random() * (Numbers.REST_MAX - Numbers.REST_MIN) else Numbers.GAP_MIN + Math.random() * (Numbers.GAP_MAX - Numbers.GAP_MIN)) * 1000).toLong()
        if (rest) run.restUntil = System.currentTimeMillis() + ms
        numsDraw?.invoke()
        bcHandler.postDelayed({ if (numsRun === run) numsStep() }, ms)
    }

    /** whom the form sends to: 0 = chats, 1 = phone numbers */
    private var bcSource = 0

    /** «По номерам» of the form: the list, the accounts that write, the check. [changed]: what is picked did. */
    private fun numbersPane(sheet: Sheet, box: LinearLayout, changed: () -> Unit) {
        val n = store.numbers
        val muted = ContextCompat.getColor(this, R.color.muted); val fg = ContextCompat.getColor(this, R.color.fg)
        val wrap = { LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(8) } }
        val field = styleField(EditText(this).apply {
            hint = "+7 999 000-10-01; Анна\n89990001002, Пётр"; minLines = 3; maxLines = 7; gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        })
        box.addView(field, wide(12))
        val told = mutedText("В строке один человек: номер, потом имя. Номера России можно писать с 8, +7 или 9, другие страны с «+».")
        fun add(t: String) {
            if (t.isBlank()) { field.requestFocus(); return }
            val r = n.add(t)
            told.text = r.text()
            if (r.added > 0) { field.setText(""); store.save(); numsDraw?.invoke() }
        }
        val clear = sheet.smallButton("Очистить") { numsHalt(); n.list.clear(); numsReason = ""; store.save(); numsDraw?.invoke() }
        box.addView(chipScroll(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(sheet.smallButton("Добавить") { add(field.text.toString()) }, wrap())
            addView(sheet.smallButton("Из файла") {
                try { numsPick.launch(arrayOf("text/*", "application/vnd.ms-excel", "application/octet-stream")) }
                catch (e: ActivityNotFoundException) { Toast.makeText(this@MainActivity, "На телефоне нет приложения для выбора файлов", Toast.LENGTH_LONG).show() }
            }, wrap())
            addView(clear, wrap())
        }), wide(8))
        box.addView(told, wide(4))
        numsPicked = { uri ->
            Thread {
                val got = try {
                    contentResolver.openInputStream(uri)?.use { s ->
                        val out = java.io.ByteArrayOutputStream(); val buf = ByteArray(16384)
                        while (out.size() <= 2 * 1024 * 1024) { val k = s.read(buf); if (k < 0) break; out.write(buf, 0, k) }
                        out.toByteArray()
                    }
                } catch (e: Exception) { null }
                runOnUiThread {
                    if (got == null) told.text = "Не удалось прочитать файл." else if (got.size > 2 * 1024 * 1024) told.text = "Файл больше 2 МБ."
                    // Excel in Russian Windows saves CSV in Windows-1251
                    else add(String(got).let { if ('\uFFFD' in it) String(got, java.nio.charset.Charset.forName("windows-1251")) else it })
                }
            }.start()
        }
        box.addView(sheet.fieldLabel("С каких аккаунтов писать").apply { setPadding(0, dp(14), 0, 0) })
        val accs = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        box.addView(chipScroll(accs), wide())
        val line = mutedText("", 13f)
        val why = mutedText("", 13f).apply { setTextColor(ContextCompat.getColor(context, R.color.accentText)) }
        box.addView(line, wide(6)); box.addView(why, wide(4))
        val go = sheet.smallButton("") { if (numsRun != null) numsHalt() else numsCheck() }
        val all = sheet.smallButton("") {
            val free = n.list.filter { n.free(it) }; val every = free.none { it.off }
            free.forEach { it.off = every }
            store.save(); numsDraw?.invoke()
        }
        box.addView(chipScroll(LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; addView(go, wrap()); addView(all, wrap()) }), wide(4))
        val rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        box.addView(rows, wide())
        box.addView(mutedText("Проверка идёт по одному номеру с паузами, пока Hivo Space работает. Gem Space находит человека, только добавив его в контакты, поэтому Hivo Space сразу убирает его оттуда. «Не найден» значит, что аккаунта нет или человек скрыл номер. У Gem Space есть дневной лимит на новые чаты: когда он кончится, остальные номера этого аккаунта будут пропущены."), wide(8, 12))
        var limit = ROWS_STEP
        numsDraw = {
            val run = numsRun; val on = numsAccounts(); val free = n.list.filter { n.free(it) }; val left = n.left()
            accs.removeAllViews()
            for (a in store.accounts) accs.addView(chip(a.name, 0, a.color, a.id in on) {
                val next = if (a.id in on) on - a.id else on + a.id
                if (next.isNotEmpty()) { n.accounts.clear(); n.accounts += next; store.save(); numsDraw?.invoke() }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)).apply { marginEnd = dp(6) })
            line.visibility = if (n.list.isEmpty()) View.GONE else View.VISIBLE
            line.text = (if (run == null) "" else if (run.restUntil > 0) "Перерыв до ${java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(run.restUntil))}. " else "Проверяю… ") + n.line()
            why.text = numsReason; why.visibility = if (numsReason.isEmpty()) View.GONE else View.VISIBLE
            clear.visibility = if (n.list.isEmpty()) View.GONE else View.VISIBLE
            go.text = if (run != null) "Остановить проверку" else "Проверить номера ($left)"
            go.visibility = if (run != null || left > 0) View.VISIBLE else View.GONE
            all.text = if (free.none { it.off }) "Снять отметки" else "Отметить всех (${free.size})"
            all.visibility = if (free.isEmpty()) View.GONE else View.VISIBLE
            rows.removeAllViews()
            for (x in n.list.take(limit)) rows.addView(android.widget.CheckBox(this).apply {
                val who = x.name.ifEmpty { x.found }; val ok = n.free(x)
                val sb = android.text.SpannableStringBuilder(who.ifEmpty { Numbers.pretty(x.phone) }).append("\n")
                val from = sb.length
                sb.append((if (who.isEmpty()) "" else Numbers.pretty(x.phone) + " · ") + n.say(x, run?.x?.phone.orEmpty()))
                sb.setSpan(android.text.style.ForegroundColorSpan(muted), from, sb.length, 0)
                sb.setSpan(android.text.style.RelativeSizeSpan(0.85f), from, sb.length, 0)
                text = sb; textSize = 15f; minHeight = dp(52); setTextColor(if (ok) fg else muted)
                isChecked = ok && !x.off; isEnabled = ok
                setOnCheckedChangeListener { _, c -> x.off = !c; store.save(); changed() }
            }, wide())
            if (n.list.size > limit) rows.addView(sheet.smallButton("Показать ещё ${minOf(ROWS_STEP, n.list.size - limit)}") { limit += ROWS_STEP; numsDraw?.invoke() }, wide())
            changed()
        }
    }

    private fun numberField(v: Int) = styleField(EditText(this).apply {
        setText(v.toString()); inputType = InputType.TYPE_CLASS_NUMBER; isSingleLine = true; gravity = Gravity.CENTER
        filters = arrayOf(android.text.InputFilter.LengthFilter(3))
    })

    private fun broadcastDialog() {
        if (bc?.done == false) { Toast.makeText(this, "Рассылка уже идёт", Toast.LENGTH_SHORT).show(); return }
        val all = store.accounts.flatMap { a -> (chats[a.id] ?: emptyList()).mapIndexed { i, c -> Triple(a, c, i) } }
            .sortedWith(compareByDescending<Triple<Account, ChatRow, Int>> { it.second.at }.thenBy { it.third })
        if (store.accounts.isEmpty()) { Toast.makeText(this, "Сначала добавьте аккаунт", Toast.LENGTH_LONG).show(); return }
        val muted = ContextCompat.getColor(this, R.color.muted)
        val fg = ContextCompat.getColor(this, R.color.fg)
        val picked = LinkedHashSet<String>()
        // a full-screen sheet like Settings: hero, cards for the text, the chats and the pace,
        // and "Начать · N чатов" fixed under the list, so the count stays in view while ticking
        val sheet = Sheet()
        val panes = sheet.page("Рассылка", emptyList(), 0)
        panes[0].addView(mutedText("Одно сообщение уйдёт по очереди, с паузой: в чаты ваших аккаунтов или новым людям по номеру телефона.", 13f).apply { setPadding(dp(4), dp(4), dp(4), 0) })
        // the order of the family: to whom, the text, the files, the pace; the first is filled in last
        val whoBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        panes[0].addView(whoBox, wide())
        sheet.section("2. Текст сообщения")
        val c1 = sheet.card()
        c1.setPadding(dp(16), dp(16), dp(16), dp(14))
        val textField = styleField(EditText(this).apply {
            hint = "Здравствуйте, {имя}! …"; minLines = 3; maxLines = 8; gravity = Gravity.TOP or Gravity.START
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(android.text.InputFilter.LengthFilter(4000))
        })
        c1.addView(textField)
        // «Шаблоны»: a saved text goes into the field (the same templates as «Ответить шаблоном»)
        if (meta.templates.isNotEmpty()) c1.addView(TextView(this).apply {
            text = "Шаблоны ▾"; textSize = 14f; setTypeface(typeface, Typeface.BOLD)
            setTextColor(ContextCompat.getColor(context, R.color.accentText))
            setPadding(0, dp(4), 0, dp(4)); minHeight = dp(48); gravity = Gravity.CENTER_VERTICAL
            setOnClickListener { v ->
                HvDialog(this@MainActivity).setTitle("Шаблон для рассылки")
                    .setAdapter(templateAdapter(meta.templates, edit = false, textLines = 1)) { _, i -> textField.setText(meta.templates[i].text); textField.setSelection(textField.text.length) }
                    .setNegativeButton("Отмена", null).show()
            }
        })
        // a broadcast cut short by the app ending (bcRestore): its text and the chats not yet sent, ready to go on
        bcResume?.let { (t, keys, _) ->
            textField.setText(t)
            picked += keys.filter { k -> all.any { (a, c, _) -> "${a.id}|${c.name}" == k } }
        }
        // helpers start at the field's edge, in line with the field and its label
        c1.addView(TextView(this).apply { text = "{имя} заменится на имя из чата, например «Ирина»."; textSize = 12f; setTextColor(muted); setPadding(0, dp(6), 0, 0) })
        // photos and files: copied to the app's folder as they are picked (BcFiles), so the broadcast keeps them
        val files = ArrayList(bcResume?.third.orEmpty())
        val fileList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val fileHint = TextView(this).apply { textSize = 12f; setTextColor(muted); setPadding(0, dp(2), 0, 0) }
        var filesChanged: () -> Unit = {}
        fun drawFiles() {
            fileList.removeAllViews()
            for (f in files.toList()) fileList.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; minimumHeight = dp(48)
                addView(TextView(context).apply { text = f.name; textSize = 15f; setTextColor(fg); isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.MIDDLE },
                    LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                addView(TextView(context).apply { text = BcFiles.sizeText(f.size); textSize = 12f; setTextColor(muted); setPadding(dp(10), 0, dp(4), 0) })
                addView(TextView(context).apply {
                    text = "Убрать"; textSize = 14f; typeface = fontHeavy; setTextColor(ContextCompat.getColor(context, R.color.accentText))
                    minHeight = dp(48); gravity = Gravity.CENTER_VERTICAL; setPadding(dp(10), 0, 0, 0); contentDescription = "Убрать «${f.name}»"
                    setOnClickListener { files.remove(f); drawFiles(); filesChanged() }
                })
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            val n = files.size
            fileHint.visibility = if (n == 0) View.GONE else View.VISIBLE
            fileHint.text = if (n < 2) "Текст уйдёт подписью к файлу."
                else "Сначала уйдёт текст, потом $n ${plural(n, "файл", "файла", "файлов")}. В лимитах это ${n + 1} ${plural(n + 1, "сообщение", "сообщения", "сообщений")} на чат."
        }
        sheet.section("3. Фото и документы")
        val cf = sheet.card().apply { setPadding(dp(16), dp(8), dp(16), dp(12)) }
        cf.addView(fileList)
        cf.addView(sheet.smallButton("Добавить фото или файл") {
            if (files.size >= BcFiles.MAX_FILES) { Toast.makeText(this, "Не больше ${BcFiles.MAX_FILES} файлов в сообщении", Toast.LENGTH_SHORT).show(); return@smallButton }
            try { bcPick.launch(arrayOf("*/*")) } catch (e: ActivityNotFoundException) { Toast.makeText(this, "На телефоне нет приложения для выбора файлов", Toast.LENGTH_LONG).show() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) })
        cf.addView(fileHint)
        bcPicked = { uris ->
            Thread {
                for (uri in uris) try {
                    val name = contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                        ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }.orEmpty()
                    val f = contentResolver.openInputStream(uri)?.use { BcFiles.add(bcDir, store.newId(), name, contentResolver.getType(uri).orEmpty(), it, files.toList()) }
                    if (f != null) java.util.concurrent.CountDownLatch(1).let { l ->
                        runOnUiThread { files += f; drawFiles(); filesChanged(); l.countDown() }
                        l.await(5, java.util.concurrent.TimeUnit.SECONDS) // the next file is measured together with this one
                    }
                } catch (e: Exception) {
                    runOnUiThread { Toast.makeText(this, e.message ?: "Не удалось прочитать файл", Toast.LENGTH_LONG).show() }
                }
            }.start()
        }
        sheet.into = whoBox
        val who = sheet.section("1. Кому отправить")
        val whoCard = sheet.card()
        sheet.into = panes[0]
        val c2 = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val cn = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        var sourceChanged: () -> Unit = {}
        fun showSource() { c2.visibility = if (bcSource == 0) View.VISIBLE else View.GONE; cn.visibility = if (bcSource == 1) View.VISIBLE else View.GONE }
        whoCard.addView(segmented(listOf("Из чатов", "По номерам"), bcSource) { bcSource = it; showSource(); sourceChanged() },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { topMargin = dp(12) })
        whoCard.addView(c2, wide()); whoCard.addView(cn, wide())
        showSource()
        if (all.isEmpty()) c2.addView(mutedText("Список чатов ещё не загрузился.", 13f), wide(12))
        val quick = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        c2.addView(chipScroll(quick),
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(4) })
        val checks = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        c2.addView(checks)
        val selRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val shownText = TextView(this).apply { textSize = 12f; setTextColor(muted) }
        val allIn = TextView(this).apply { textSize = 14f; setTypeface(typeface, Typeface.BOLD); setTextColor(ContextCompat.getColor(context, R.color.accentText)); minHeight = dp(48); gravity = Gravity.CENTER_VERTICAL; setPadding(dp(8), 0, 0, 0) }
        selRow.addView(shownText, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        selRow.addView(allIn)
        c2.addView(selRow, c2.indexOfChild(checks))
        lateinit var start: TextView
        var paintQuick: () -> Unit = {}
        var fillChecks: () -> Unit = {}
        var syncing = false
        // a chip shows the chats of a status or a label (or all); they are then ticked one by one or all at once
        var filter = "all"
        fun inFilter(a: Account, c: ChatRow): Boolean = when {
            filter == "all" -> true
            filter.startsWith("s:") -> meta.chatStatus["${a.id}|${c.name}"] == filter.drop(2)
            else -> filter.drop(2) in labelIds(a.id, c.name)
        }
        fun count() {
            val byNum = bcSource == 1
            val k = if (byNum) store.numbers.picked().size else picked.size
            who.text = if (k == 0) "1. КОМУ ОТПРАВИТЬ" else "1. КОМУ ОТПРАВИТЬ · ВЫБРАНО $k"
            start.text = if (byNum) { if (k == 0) "Проверьте номера" else "Начать · $k ${plural(k, "номер", "номера", "номеров")}" }
                else if (k == 0) "Выберите чаты" else "Начать · $k ${plural(k, "чат", "чата", "чатов")}"
            // looks ready only when it is: at least one chat and some text
            val ready = k > 0 && (textField.text.isNotBlank() || files.isNotEmpty())
            start.isEnabled = ready
            start.alpha = if (ready) 1f else 0.45f
        }
        fun sync() {
            syncing = true
            for (i in 0 until checks.childCount) (checks.getChildAt(i) as? android.widget.CheckBox)?.let { it.isChecked = it.tag in picked }
            syncing = false
            count(); paintQuick()
        }
        fun shownKeys() = all.filter { (a, c, _) -> inFilter(a, c) }.map { (a, c, _) -> "${a.id}|${c.name}" }
        fun paintSel() {
            val keys = shownKeys().toSet(); val sel = keys.count { it in picked }; val every = keys.isNotEmpty() && sel == keys.size
            shownText.text = "Показано ${keys.size}" + if (sel > 0) ", отмечено $sel" else ""
            allIn.text = if (every) "Снять отметки" else "Отметить всех (${keys.size})"
            allIn.visibility = if (keys.isEmpty()) View.GONE else View.VISIBLE
            allIn.setOnClickListener { if (every) picked.removeAll(keys) else picked.addAll(keys); sync() }
            fillChecks()
        }
        fun keys(f: (Account, ChatRow) -> Boolean) = all.filter { (a, c, _) -> f(a, c) }.map { (a, c, _) -> "${a.id}|${c.name}" }
        // only the rows on show are made, a hundred at a time: accounts may bring thousands of chats
        fun checkRow(a: Account, c: ChatRow): View {
            val key = "${a.id}|${c.name}"
            return android.widget.CheckBox(this).apply {
                tag = key
                isChecked = key in picked // a resumed broadcast (bcResume); before the listener, so it counts nothing twice
                minHeight = dp(48)
                textSize = 15f; setTextColor(fg)
                val sb = android.text.SpannableStringBuilder(c.name).append("  ")
                meta.status(key)?.let { st ->
                    val f0 = sb.length
                    sb.append("●\u00A0${st.name}  ")
                    sb.setSpan(android.text.style.ForegroundColorSpan(labelInk(st.color)), f0, sb.length - 2, 0)
                    sb.setSpan(android.text.style.RelativeSizeSpan(0.85f), f0, sb.length, 0)
                }
                val from = sb.length
                sb.append("●\u00A0${a.name}")
                sb.setSpan(android.text.style.ForegroundColorSpan(a.color), from, from + 1, 0)
                sb.setSpan(android.text.style.ForegroundColorSpan(muted), from + 1, sb.length, 0)
                sb.setSpan(android.text.style.RelativeSizeSpan(0.85f), from, sb.length, 0)
                text = sb
                setOnCheckedChangeListener { v, on ->
                    if (on) picked += v.tag as String else picked -= v.tag as String
                    if (!syncing) { count(); paintQuick() }
                }
            }
        }
        var drawn = ""
        var limit = ROWS_STEP
        fillChecks = {
            if (!drawn.startsWith("$filter|")) limit = ROWS_STEP
            if (drawn != "$filter|$limit") {
                drawn = "$filter|$limit"
                checks.removeAllViews()
                val rows = all.filter { (a, c, _) -> inFilter(a, c) }
                val lp = { LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT) }
                for ((a, c, _) in rows.take(limit)) checks.addView(checkRow(a, c), lp())
                if (rows.size > limit) checks.addView(sheet.smallButton("Показать ещё ${minOf(ROWS_STEP, rows.size - limit)}") { limit += ROWS_STEP; fillChecks() }, lp())
            }
        }
        paintQuick = {
            quick.removeAllViews()
            fun quickChip(f: String, t: String, dot: Int?, group: List<String>) {
                if (group.isEmpty() && f != "all" && f != filter) return
                quick.addView(chip(t, group.size, dot, f == filter) { filter = f; sync() },
                    LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)).apply { marginEnd = dp(6) })
            }
            quickChip("all", "Все чаты", null, keys { _, _ -> true })
            for (st in meta.statuses) quickChip("s:${st.id}", st.name, st.color, keys { a, c -> meta.chatStatus["${a.id}|${c.name}"] == st.id })
            for (l in store.labels) quickChip("l:${l.id}", l.name, l.color, keys { a, c -> l.id in labelIds(a.id, c.name) })
            if (picked.isNotEmpty()) quick.addView(chip("Снять все", 0, null, false) { picked.clear(); sync() },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48)))
            paintSel()
        }
        val s = store.settings
        val pMin = numberField(s.bcPauseMin); val pMax = numberField(s.bcPauseMax); val lim = numberField(s.bcLimit)
        sheet.section("4. Пауза и лимит")
        val c3 = sheet.card()
        c3.setPadding(dp(16), dp(14), dp(16), dp(14))
        c3.addView(sheet.fieldLabel("Пауза между сообщениями, с"))
        c3.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            addView(pMin, LinearLayout.LayoutParams(dp(76), ViewGroup.LayoutParams.WRAP_CONTENT))
            addView(TextView(context).apply { text = "–"; setTextColor(muted); setPadding(dp(8), 0, dp(8), 0) })
            addView(pMax, LinearLayout.LayoutParams(dp(76), ViewGroup.LayoutParams.WRAP_CONTENT))
        })
        // the helper under the fields, in line with the advice of the risk warning
        c3.addView(TextView(this).apply { text = "Случайная в этих пределах, не меньше $BC_PAUSE_FLOOR. Советуем от 30. Кроме того, не больше $BC_HOUR_MAX в час и перерыв после каждых $BC_BREAK_EVERY."; textSize = 12f; setTextColor(muted); setPadding(0, dp(6), 0, 0) })
        c3.addView(sheet.fieldLabel("Сообщений в сутки на аккаунт").apply { setPadding(0, dp(16), 0, dp(8)) })
        val usedToday = store.accounts.filter { store.sentToday(it.id) > 0 }.joinToString(", ") { "${it.name} ${store.sent[it.id]}" }
        c3.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            addView(lim, LinearLayout.LayoutParams(dp(76), ViewGroup.LayoutParams.WRAP_CONTENT))
            if (usedToday.isNotEmpty()) addView(TextView(context).apply { text = "сегодня: $usedToday"; textSize = 12f; setTextColor(muted); setPadding(dp(10), 0, 0, 0) },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        })
        start = sheet.primary("Начать", sticky = true) {
            val body = textField.text.toString().trim()
            if (body.isEmpty() && files.isEmpty()) { textField.error = "Напишите текст или добавьте файл"; textField.requestFocus(); return@primary }
            val byNum = bcSource == 1
            if (if (byNum) store.numbers.picked().isEmpty() else picked.isEmpty()) { Toast.makeText(this, if (byNum) "Проверьте и отметьте номера" else "Выберите хотя бы один чат", Toast.LENGTH_SHORT).show(); return@primary }
            s.bcPauseMin = pMin.text.toString().toIntOrNull() ?: 25
            s.bcPauseMax = pMax.text.toString().toIntOrNull() ?: 70
            s.bcLimit = lim.text.toString().toIntOrNull() ?: 50
            s.clampBroadcast()
            store.save()
            // one account after another (newest chats first within each), so each sleeping account is woken once
            val place = store.accounts.mapIndexed { k, a -> a.id to k }.toMap()
            val order = if (byNum) store.numbers.items(numsAccounts()).map { (a, name) -> BcItem(a, name) }
                else all.map { (a, c, _) -> BcItem(a.id, c.name) }.filter { "${it.account}|${it.name}" in picked }
                .sortedBy { place[it.account] ?: Int.MAX_VALUE }
            sheet.dismiss()
            // a number on its way keeps its page busy: the broadcast starts after its answer
            val go = { numsHalt { if (bc?.done != false) { bc = Bc(order, body, files.toList()); bcResume = null; BcFiles.keep(bcDir, files); bcPersist(); renderBc(); bcStep() } } }
            if (s.bcWarned) go() else bcWarn(go)
        }
        textField.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(t: CharSequence?, st: Int, c: Int, n: Int) {}
            override fun onTextChanged(t: CharSequence?, st: Int, b: Int, c: Int) {}
            override fun afterTextChanged(e: android.text.Editable?) { count() }
        })
        filesChanged = { count() }
        sourceChanged = { count() }
        numbersPane(sheet, cn) { count() }
        sheet.dialog.setOnDismissListener { numsDraw = null; numsPicked = null }
        numsDraw?.invoke()
        drawFiles()
        count()
        paintQuick()
        sheet.show()
    }

    /** where the photos and files of a broadcast lie, by their ids */
    private val bcDir get() = java.io.File(filesDir, "bcast")

    /** Shown once, before the first broadcast. */
    private fun bcWarn(start: () -> Unit) {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(8), dp(24), 0) }
        box.addView(TextView(this).apply {
            textSize = 14f
            // bullets with a hanging indent: a wrapped line starts under the text, not under the "•"
            val bullets = listOf(
                "пишите тем, кто ждёт сообщения от вас, а не всем подряд;",
                "ставьте паузу не меньше 30 секунд и небольшой дневной лимит;",
                "Hivo Space сам держит не больше $BC_HOUR_MAX сообщений в час с аккаунта и делает перерыв после каждых $BC_BREAK_EVERY;",
                "меняйте текст, {имя} делает сообщения разными;",
                "сначала попробуйте на одном-двух своих чатах.")
            val indent = paint.measureText("• ").toInt()
            val sb = android.text.SpannableStringBuilder("Правила Gem Space запрещают автоматические и массовые рассылки. Если Gem Space сочтёт рассылку спамом, он может заблокировать аккаунт без предупреждения.\n\nЧтобы снизить риск:")
            for (b in bullets) {
                sb.append("\n")
                val from = sb.length
                sb.append("• ").append(b)
                sb.setSpan(android.text.style.LeadingMarginSpan.Standard(0, indent), from, sb.length, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            text = sb
        })
        val ok = android.widget.CheckBox(this).apply { text = "Понимаю риск. Ответственность за рассылку на мне"; setPadding(dp(8), dp(8), 0, dp(8)) }
        // the box's glyph has its own inset: pull it back so the box lines up with the text above
        box.addView(ok, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8); marginStart = -dp(6) })
        val dlg = HvDialog(this)
            .setTitle("Риск блокировки")
            .setView(ScrollView(this).apply { addView(box) })
            .setPositiveButton("Продолжить") { _, _ -> store.settings.bcWarned = true; store.save(); start() }
            .setNegativeButton("Отмена", null)
            .create()
        dlg.setOnShowListener {
            val b = dlg.getButton(AlertDialog.BUTTON_POSITIVE)
            b.isEnabled = false
            ok.setOnCheckedChangeListener { _, on -> b.isEnabled = on }
        }
        dlg.show()
    }

    private fun bcSkip(run: Bc, it: BcItem, why: String) {
        it.status = "skip"; it.error = why; run.i++
        bcPersist()
        renderBc()
        bcHandler.post { if (bc === run) bcStep() }
    }

    private fun bcStep() {
        val run = bc ?: return
        if (run.stop || run.i >= run.items.size) { bcFinish(run); return }
        val it = run.items[run.i]
        if (store.find(it.account) == null) { bcSkip(run, it, "Аккаунт удалён"); return }
        if ((run.down[it.account] ?: 0) >= BC_DOWN_AFTER) { bcSkip(run, it, "Аккаунт недоступен: вышел из Gem Space, удалён или закрыт"); return }
        val tel = Numbers.isTel(it.name)
        if (tel && it.account in run.full) { bcSkip(run, it, "Дневной лимит Gem Space на новые чаты"); return }
        // a list not known yet (the app just started, the page still loading) is no reason to skip: the page checks it
        if (!tel && chats[it.account]?.let { list -> list.none { c -> c.name == it.name } } == true) { bcSkip(run, it, "Чата нет в списке аккаунта"); return }
        if (store.sentToday(it.account) >= store.settings.bcLimit) { bcSkip(run, it, "Дневной лимит аккаунта"); return }
        // the account's hourly limit, broadcasts and forwards together
        val wait = hourWait(sentAt[it.account].orEmpty(), System.currentTimeMillis())
        if (wait > 0) {
            run.note = "лимит $BC_HOUR_MAX в час, продолжу в " + java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(java.util.Date(System.currentTimeMillis() + wait))
            run.nextAt = System.currentTimeMillis() + wait
            renderBc()
            bcHandler.postDelayed({ if (bc === run) { run.nextAt = 0; run.note = ""; if (run.stop) bcFinish(run) else bcStep() } }, wait)
            return
        }
        it.status = "sending"
        renderBc()
        // a page that may not be loaded hidden (it went down again and again, or an old WebView) is opened
        if (!it.visible && (it.account in crashed || !canLoad(it.account))) {
            if (run.files.isNotEmpty() || tel) { bcSkip(run, it, (if (tel) "По номеру можно писать" else "Файлы уходят") + " только в фоне, а этот аккаунт так не загружается"); return }
            it.visible = true
        }
        if (it.visible) switchTo(it.account)
        else if (!views.containsKey(it.account)) {
            // woken hidden, under the open account (createWebView): the open account, focus and screen stay as they are
            createWebView(it.account)
            enforceSleep()
            render()
        }
        // in the background the page also needs its chat list: Gem Space's stores are filled then
        val ready = it.account in pageReady && (it.visible || it.account in chatsSeen)
        if (!ready && views.containsKey(it.account)) {
            if (run.waitedMs < 30_000) {
                run.waitedMs += 500
                bcHandler.postDelayed({ if (bc === run && !run.stop) bcStep() else if (bc === run) bcFinish(run) }, 500)
                return
            }
            run.waitedMs = 0
            run.token = store.newId()
            bcResult(it.account, run.token, false, "Страница аккаунта не загрузилась", skip = true)
            return
        }
        run.waitedMs = 0
        val token = store.newId()
        run.token = token
        val wv = views[it.account]
        if (wv == null) { bcResult(it.account, token, false, "Аккаунт не загружен"); return }
        // written down before it goes: an app that ends now does not send this chat the text again (bcRestore)
        bcPersist()
        run.handed = false
        bcSend(run, it, wv, token)
    }

    private fun bcSend(run: Bc, it: BcItem, wv: WebView, token: String) {
        val q = { v: String -> JSONObject.quote(v) }
        val (send, missing) = if (it.visible) "__gemspaceSend" to "Страница ещё не загрузилась" else "__hoviSendBg" to "E_NOBG"
        val files = if (it.visible) "" else ", " + BcFiles.toJson(run.files)
        wv.evaluateJavascript(
            "if (window.$send) window.$send(${q(it.name)}, ${q(bcPersonal(run.text, it.name))}, ${q(token)}$files); " +
                "else if (window.__gemspaceSent) window.__gemspaceSent({ token: ${q(token)}, ok: false, error: '$missing' });", null)
        // visible: the page waits up to 20 s for its chat list, then opens the chat, types and sends; in the
        // background it waits up to 15 s for the chat in Gem Space's stores, then Gem Space confirms within 45 s
        // (longer with files, which are uploaded first)
        bcHandler.postDelayed({
            if (bc === run && run.token == token) { run.late[token] = it.account; bcResult(it.account, token, false, "Страница не ответила", skip = true) }
        }, if (it.visible) 60_000L else BcFiles.patienceMs(run.files))
    }

    /** The page has not got the files yet ("E_FILES": a new broadcast, or a page loaded anew): they are handed over,
     *  part by part, and the message is asked for again. */
    private fun bcHand(run: Bc, it: BcItem) {
        run.handed = true
        val token = store.newId()
        run.token = token
        val wv = views[it.account]
        if (wv == null) { bcResult(it.account, token, false, "Аккаунт не загружен"); return }
        Thread {
            val pace = java.util.concurrent.Semaphore(2) // no more than two parts wait in memory
            var error = ""
            try {
                for (f in run.files) BcFiles.parts(bcDir, f) { js ->
                    val go = pace.tryAcquire(30, java.util.concurrent.TimeUnit.SECONDS) && bc === run && run.token == token
                    if (go) runOnUiThread { if (bc === run && run.token == token) wv.evaluateJavascript(js) { pace.release() } }
                    go
                }
            } catch (e: Exception) { error = e.message ?: "Файл не читается" }
            runOnUiThread {
                if (bc !== run || run.token != token) return@runOnUiThread
                if (error.isEmpty()) bcSend(run, it, wv, token) else bcResult(it.account, token, false, error)
            }
        }.start()
    }

    /** The page's answer for the message in flight (bridge "sent"). [skip]: nothing went wrong with the chat
     *  itself (the page did not load or answer in time): the chat is skipped, it is not one of the three errors. */
    private fun bcResult(account: String, token: String, ok: Boolean, error: String, skip: Boolean = false) {
        val run = bc ?: return
        // the page sent it after all, past the timeout: the daily and hourly limits must still see it
        if (token.isNotEmpty() && token != run.token && run.late[token] == account) {
            run.late.remove(token)
            if (ok) countSent(account)
            return
        }
        if (run.token.isEmpty() || run.token != token) return
        val it = run.items.getOrNull(run.i) ?: return
        if (it.account != account) return
        run.token = ""
        if (!ok && !run.handed && error.startsWith("E_FILES")) { bcHand(run, it); return }
        // the page cannot send in the background: the same chat again, opened and typed (bcStep); nobody types a file
        val tel = Numbers.isTel(it.name)
        if (!ok && !tel && !it.visible && run.files.isEmpty() && error.startsWith("E_NOBG")) {
            it.visible = true
            bcHandler.post { if (bc === run) bcStep() }
            return
        }
        // two chats with this name: the page typed nothing, the chat is skipped
        val dup = !ok && isDup(error)
        // Gem Space's server refused it (spam filter, limits...) or did not confirm it (it may have gone out):
        // the run stops at once, as the forward does (shared/forward.js)
        // the account went away (signed out, removed, put to sleep...): skipped, the other accounts go on
        val gone = !ok && !dup && bcAccountTrouble(error)
        if (gone) run.down[account] = (run.down[account] ?: 0) + 1
        // a new person who takes no messages from strangers, or the account has no new chats left today
        val one = !ok && Numbers.aboutOne(error)
        if (Numbers.noNewChats(error)) run.full += account
        // sent, or it may have gone out: never a second time to the same number
        if (ok || error.startsWith("TIMEOUT") || error.startsWith("GONE") || error == "Страница не ответила") store.numbers.wrote(it.name, System.currentTimeMillis())
        val refused = !ok && !one && !skip && !dup && !gone && Regex("^((E_[A-Z0-9_]+|TIMEOUT)\\b|Файл «)").containsMatchIn(error)
        if (ok) {
            it.status = "ok"; run.fails = 0; run.sent++
            // several files are several messages, and the limits count messages
            repeat(BcFiles.messages(run.text, run.files)) { countSent(account) }
            // a number's chat has its own name in Gem Space, by which its answers come
            val chat = if (tel) error else it.name
            if (run.text.isNotBlank() && chat.isNotEmpty()) store.repeatBook.sentByUs(store.repeat, account, chat, bcPersonal(run.text, it.name), System.currentTimeMillis())
        } else if (skip || dup || gone || one) {
            it.status = "skip"; it.error = (if (dup) dupText(error) else error.replace(Regex("^(GONE|E_[A-Z]+): "), "")).take(200)
            // it may have gone out before the page went away
            if (error.startsWith("GONE")) countSent(account)
        } else if (refused) {
            it.status = "err"; it.error = error.replace(Regex("^[A-Z0-9_]+:\\s*"), "").take(200)
            if (error.startsWith("TIMEOUT")) countSent(account)
            run.stop = true; run.reason = "${it.error}. Рассылка остановлена" + if (error.startsWith("Файл «")) "." else ", чтобы не рисковать аккаунтом."
        } else {
            it.status = "err"; it.error = error.take(200).ifEmpty { "Не отправлено" }
            if (++run.fails >= 3) { run.stop = true; run.reason = "Три ошибки подряд, рассылка остановлена. Похоже, Gem Space поменял страницу или аккаунт недоступен." }
        }
        run.i++
        bcPersist()
        if (run.stop || run.i >= run.items.size) { bcFinish(run); return }
        val s = store.settings
        // a page that did not answer may still have sent it: the usual pause then too
        var ms = if (ok || (skip && run.late.containsKey(token)) || error.startsWith("GONE")) ((s.bcPauseMin + Math.random() * (s.bcPauseMax - s.bcPauseMin)) * 1000).toLong() else 3000L
        // a longer break after every few messages, as a person would take
        if (ok && run.sent % BC_BREAK_EVERY == 0) {
            ms += ((BC_BREAK_MIN + Math.random() * (BC_BREAK_MAX - BC_BREAK_MIN)) * 1000).toLong()
            run.note = "перерыв после ${run.sent} сообщений"
        }
        run.nextAt = System.currentTimeMillis() + ms
        renderBc()
        bcHandler.postDelayed({ if (bc === run) { run.nextAt = 0; run.note = ""; bcStep() } }, ms)
    }

    private fun bcFinish(run: Bc) {
        if (run.done) return
        run.items.forEach { if (it.status == "wait" || it.status == "sending") { it.status = "skip"; it.error = "Остановлено" } }
        run.done = true; run.nextAt = 0
        if (bc === run) bcPersist()
        if (run.files.isNotEmpty()) BcFiles.keep(bcDir, emptyList())
        renderBc()
        val ok = run.items.count { it.status == "ok" }
        Toast.makeText(this, "Рассылка закончена: отправлено $ok из ${run.items.size}", Toast.LENGTH_LONG).show()
    }

    /** The broadcast as it is, kept in Store after each message (none once it is over, stopped or closed): an app
     *  that ends (killed, crashed, updated, the phone restarted) picks it up where it stopped (bcRestore). */
    private fun bcPersist() {
        val run = bc
        val v = if (run == null || run.done) "" else JSONObject().put("v", 1).put("text", run.text).put("files", BcFiles.toJson(run.files)).put("items", JSONArray().apply {
            run.items.forEach { put(JSONObject().put("account", it.account).put("name", it.name).put("status", it.status).put("error", it.error)) }
        }).toString()
        if (v == store.broadcast) return
        store.broadcast = v
        store.save()
    }

    /** the text and the chats not yet sent of a broadcast cut short, picked in the form until one starts */
    private var bcResume: Triple<String, Set<String>, List<BcFile>>? = null

    /** A broadcast cut short by the app ending goes on by itself, after the usual pause (the last message may have
     *  gone out just before) and once the pages had time to load. The chats already done are not written to again,
     *  and the one on its way when the app ended is skipped, as it may have gone out (never sent twice). */
    private fun bcRestore() {
        val raw = store.broadcast.takeIf { it.isNotEmpty() } ?: run { BcFiles.keep(bcDir, emptyList()); return }
        val o = try { JSONObject(raw) } catch (e: Exception) { null }
        val arr = o?.optJSONArray("items")
        val text = o?.optString("text").orEmpty()
        val files = BcFiles.fromJson(o?.optJSONArray("files")).filter { java.io.File(bcDir, it.id).length() == it.size }
        BcFiles.keep(bcDir, files)
        val items = if (o == null || arr == null || o.optInt("v") != 1 || (text.isEmpty() && files.isEmpty())) emptyList()
            else (0 until arr.length()).mapNotNull { i -> arr.optJSONObject(i) }
                .map { j -> BcItem(j.optString("account"), j.optString("name")).apply { status = j.optString("status", "wait"); error = j.optString("error") } }
                .filter { it.account.isNotEmpty() && it.name.isNotEmpty() }
        for (it in items) if (it.status == "sending") {
            store.numbers.wrote(it.name, System.currentTimeMillis()); it.status = "skip"; it.error = "Приложение закрылось во время отправки, сообщение могло уйти"
        }
        val first = items.indexOfFirst { it.status == "wait" }
        if (first < 0) { store.broadcast = ""; store.save(); return }
        val run = Bc(items, text, files).apply { i = first }
        bc = run
        bcPersist()
        val wait = maxOf(30, store.settings.bcPauseMin) * 1000L
        run.note = "продолжаю после перезапуска"
        run.nextAt = System.currentTimeMillis() + wait
        updateKeepAlive()
        renderBc()
        bcHandler.postDelayed({
            if (bc === run) { run.nextAt = 0; run.note = ""; if (run.stop) bcFinish(run) else bcStep() }
        }, wait)
    }

    private val bcTick = object : Runnable {
        override fun run() { if ((bc?.nextAt ?: 0L) > 0L) renderBc() }
    }

    /** The progress card on top of "Все чаты": counts, countdown, Стоп, and each chat's result. */
    private fun renderBc() {
        // the dot on the bar's «Рассылка» tile follows the run
        val live = bc?.done == false
        if (live != shownBcLive) { shownBcLive = live; if (::strip.isInitialized) render() }
        val run = bc
        bcHandler.removeCallbacks(bcTick)
        // a finished or closed card fades out with what it showed
        if (run == null || feedTab != "all") { setShown(bcCard, false); return }
        bcCard.removeAllViews()
        val wasHiding = hiding.remove(bcCard)
        if (wasHiding) bcCard.animate().cancel() // a fade-out still running must not hide it at its end
        if (bcCard.visibility != View.VISIBLE || wasHiding) {
            // the progress card slides in over the list when a broadcast starts
            bcCard.alpha = 0f; bcCard.translationY = -dp(10).toFloat()
            bcCard.animate().alpha(1f).translationY(0f).setDuration(250)
                .setInterpolator(EASE_STANDARD).start()
        }
        bcCard.visibility = View.VISIBLE
        val fg = ContextCompat.getColor(this, R.color.fg)
        val muted = ContextCompat.getColor(this, R.color.muted)
        val accent = ContextCompat.getColor(this, R.color.accent)
        val ok = run.items.count { it.status == "ok" }
        val bad = run.items.count { it.status == "err" }
        val skip = run.items.count { it.status == "skip" }
        val left = if (run.nextAt > 0) ((run.nextAt - System.currentTimeMillis()) / 1000).coerceAtLeast(0) else 0
        val line = if (run.done) "Готово: отправлено $ok из ${run.items.size}" + (if (bad > 0) ", ошибок $bad" else "") + (if (skip > 0) ", пропущено $skip" else "")
            else "Отправлено $ok из ${run.items.size}" + (if (bad > 0) ", ошибок $bad" else "") + (if (run.note.isNotEmpty()) " · ${run.note}" else "") +
                (if (left >= 120) " · следующее через ${(left + 59) / 60} мин" else if (left > 0) " · следующее через $left с" else " · отправляется…")
        bcCard.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                addView(TextView(context).apply { text = "Рассылка"; typeface = fontHeavy; textSize = 14f; setTextColor(fg) })
                addView(TextView(context).apply { text = line; textSize = 12f; setTextColor(muted) })
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(10) })
            addView(TextView(context).apply {
                text = if (run.done) "Закрыть" else "Стоп"; typeface = fontHeavy; textSize = 13f
                setTextColor(if (run.done) fg else accent); setPadding(dp(14), dp(8), dp(14), dp(8))
                background = GradientDrawable().apply { cornerRadius = dp(16).toFloat(); setStroke(dp(1), ContextCompat.getColor(context, R.color.line)) }
                pressable(this, 16)
                setOnClickListener {
                    if (run.done) { bc = null; bcResume = null; bcPersist(); renderBc() } else {
                        run.stop = true; run.reason = "Остановлено вами"
                        if (run.token.isEmpty()) bcFinish(run) else renderBc()
                    }
                }
            })
        })
        val done = (ok + bad + skip).toFloat() / run.items.size
        bcCard.addView(LinearLayout(this).apply {
            background = GradientDrawable().apply { cornerRadius = dp(2).toFloat(); setColor(ContextCompat.getColor(context, R.color.line)) }
            addView(View(context).apply { background = GradientDrawable().apply { cornerRadius = dp(2).toFloat(); setColor(accent) } },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, done.coerceAtLeast(0.001f)))
            addView(View(context), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, (1f - done).coerceAtLeast(0.001f)))
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(4)).apply { topMargin = dp(8); bottomMargin = dp(4) })
        if (run.reason.isNotEmpty()) bcCard.addView(TextView(this).apply { text = run.reason; textSize = 12f; setTextColor(accent) })
        // a few chats around the one on its way (or the ones that did not get it), all of them behind the button:
        // the card must not push the list off the screen
        val part = if (run.done) run.items.filter { it.status == "err" || it.status == "skip" }.take(BC_ROWS)
            else run.items.drop((run.i - 2).coerceIn(0, (run.items.size - BC_ROWS).coerceAtLeast(0))).take(BC_ROWS)
        for (it in part) bcCard.addView(TextView(this).apply {
            text = bcLine(it)
            textSize = 13f; isSingleLine = true; ellipsize = android.text.TextUtils.TruncateAt.END
            setTextColor(when (it.status) { "err" -> accent; "sending" -> fg; "ok" -> fg; else -> muted })
            setPadding(0, dp(2), 0, dp(2))
        })
        if (part.size < run.items.size) bcCard.addView(TextView(this).apply {
            text = "Все чаты рассылки: ${run.items.size}"; textSize = 13f; typeface = fontHeavy
            setTextColor(ContextCompat.getColor(context, R.color.accentText)); minHeight = dp(48); gravity = Gravity.CENTER_VERTICAL
            setOnClickListener {
                HvDialog(this@MainActivity).setTitle("Чаты рассылки").setItems(run.items.map { bcLine(it) }.toTypedArray(), null)
                    .setPositiveButton("Закрыть", null).show()
            }
            pressable(this, R_MD)
        })
        if (run.nextAt > 0) bcHandler.postDelayed(bcTick, 1000)
    }

    private fun bcLine(it: BcItem): String {
        val mark = when (it.status) { "ok" -> "✓"; "err" -> "!"; "skip" -> "–"; "sending" -> "…"; else -> "  " }
        return "$mark  ${Numbers.title(it.name)}" + if (it.error.isNotEmpty()) ": ${it.error}" else ""
    }

    /** A row of choices with a sliding accent pill under the chosen one. */
    private fun segmented(labels: List<String>, current: Int, onPick: (Int) -> Unit): FrameLayout {
        // white text on the chosen one: the darker fill
        val accent = ContextCompat.getColor(this, R.color.accentFill)
        val muted = ContextCompat.getColor(this, R.color.muted)
        val frame = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                // capsules, as the glass capsule at the bottom
                cornerRadius = dp(R_PILL).toFloat(); setColor(ContextCompat.getColor(context, R.color.page))
                setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
            }
            setPadding(dp(3), dp(3), dp(3), dp(3))
        }
        val pill = View(this).apply { background = GradientDrawable().apply { cornerRadius = dp(R_PILL).toFloat(); setColor(accent) } }
        frame.addView(pill, FrameLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT))
        val rowL = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        frame.addView(rowL, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        var chosen = current.coerceAtLeast(0)
        fun paint(animate: Boolean) {
            val cell = rowL.getChildAt(chosen) ?: return
            if (pill.layoutParams.width != cell.width) pill.layoutParams = pill.layoutParams.apply { width = cell.width }
            if (animate) pill.animate().translationX(cell.left.toFloat()).setDuration(300)
                .setInterpolator(EASE_SPATIAL).start()
            else pill.translationX = cell.left.toFloat()
            for (i in 0 until rowL.childCount) (rowL.getChildAt(i) as TextView).setTextColor(if (i == chosen) Color.WHITE else muted)
        }
        labels.forEachIndexed { i, v ->
            rowL.addView(TextView(this).apply {
                text = v; textSize = 13f; typeface = fontHeavy; gravity = Gravity.CENTER
                maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END; setPadding(dp(4), 0, dp(4), 0)
                setOnClickListener { chosen = i; paint(true); onPick(i) }
                pressable(this, R_PILL)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f))
        }
        rowL.addOnLayoutChangeListener { _, l, _, r, _, oldL, _, oldR, _ -> if (r - l != oldR - oldL) rowL.post { paint(false) } }
        return frame
    }

    private fun openFeedItem(key: Long) {
        val item = feed.take(key) ?: return
        if (store.find(item.account) == null) { render(); return }
        switchTo(item.account)
        if (item.nid.isNotEmpty() && item.nid.all { it.isLetterOrDigit() }) {
            views[item.account]?.evaluateJavascript("window.__gemspaceOpen && window.__gemspaceOpen('${item.nid}')", null)
        }
    }

    /** Accounts dragged along the strip; an old WebView keeps one login for the first account only: that one stays first. */
    private val stripDrag by lazy {
        fun account(v: View) = (v.tag as? String)?.let(store::find)
        StripDrag(
            strip,
            movable = { v -> account(v)?.let { multiProfile || store.accounts.firstOrNull() !== it } == true },
            onMenu = { v -> account(v)?.let { accountMenu(v, it) } },
            onDrop = { v, target ->
                val a = account(v)
                val to = store.accounts.indexOf(account(target))
                if (a != null && to >= 0) {
                    store.accounts.remove(a)
                    store.accounts.add(to.coerceAtMost(store.accounts.size), a)
                    store.save()
                }
            },
            onEnd = ::render,
        )
    }

    private fun render() {
        if (isDestroyed || stripDrag.active) return
        strip.removeAllViews()
        settingsAccounts?.invoke()
        val accent = ContextCompat.getColor(this@MainActivity, R.color.accent)
        // Входящие, Все чаты, Рассылка and Автоответы live in the capsule at the bottom (renderDock); the strip has the accounts
        val onStrip = shownAccounts()
        if (store.groups.list.isNotEmpty() && store.accounts.isNotEmpty()) strip.addView(groupTile())
        for (a in onStrip) {
            // while "Все чаты" is open, its tile is the chosen one
            val active = a.id == store.active && !listOpen
            val tile = tileFrame(a.name).apply {
                setOnClickListener { backToList = false; if (listOpen) closeList(); switchTo(a.id) }
                tag = a.id
                stripDrag.attach(this)
            }
            if (active) {
                // the ring goes around the avatar, so the avatar keeps its size and position;
                // Hivo family: the current account is ringed in honey in every Hivo app
                tile.addView(View(this).apply {
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setStroke(dp(2), ContextCompat.getColor(this@MainActivity, R.color.honey)) }
                    if (shownActive != a.id) {
                        alpha = 0f; scaleX = 0.7f; scaleY = 0.7f
                        animate().alpha(1f).scaleX(1f).scaleY(1f).setDuration(200).setInterpolator(EASE_SPATIAL).start()
                    }
                }, FrameLayout.LayoutParams(dp(RING_SIZE), dp(RING_SIZE), Gravity.CENTER_HORIZONTAL or Gravity.TOP).apply {
                    topMargin = dp(AVATAR_TOP - (RING_SIZE - AVATAR_SIZE) / 2)
                })
            }
            // a sleeping account: greyed colour and a moon, the initials stay fully opaque and readable
            val sleeping = (!views.containsKey(a.id) || a.id in patrolVisits) && !active
            val fill = if (sleeping) asleep(a.color) else a.color
            tile.addView(TextView(this).apply {
                text = tileInitials(a.name)
                textSize = 15f
                setTextColor(inkOn(fill))
                typeface = fontHeavy
                gravity = Gravity.CENTER
                background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(fill) }
            }, iconParams())
            // the account's own Gem Space picture over its initials; one that does not decode leaves the initials
            accountAvatar(a)?.let { bmp ->
                tile.addView(ImageView(this).apply {
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    clipToOutline = true
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL }
                    if (sleeping) colorFilter = android.graphics.ColorMatrixColorFilter(android.graphics.ColorMatrix().apply { setSaturation(0.35f) })
                    setImageBitmap(bmp)
                }, iconParams())
            }
            if (sleeping) tile.addView(ImageView(this).apply {
                setImageResource(R.drawable.ic_moon)
                setColorFilter(ContextCompat.getColor(context, R.color.muted))
                setPadding(dp(3), dp(3), dp(3), dp(3))
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL; setColor(ContextCompat.getColor(context, R.color.bar))
                    setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
                }
            }, FrameLayout.LayoutParams(dp(18), dp(18), Gravity.START or Gravity.TOP).apply {
                leftMargin = avatarRightPx() - dp(14)
                topMargin = dp(AVATAR_TOP + AVATAR_SIZE - 16)
            })
            tile.addView(tileLabel(a.name, active), labelParams())
            // badge on the avatar's top right corner, the same place on every tile
            val n = counted(a)
            // TalkBack reads what the tile shows, not only the name
            tile.contentDescription = buildString {
                append(a.name)
                if (active) append(", открыт")
                if (n > 0) append(", непрочитанных: $n") else if (a.id in attention) append(", новые сообщения")
                if (sleeping) append(if (a.id in crashed) ", страница падала" else ", спит")
            }
            val avatarRight = avatarRightPx()
            if (n > 0) {
                val badge = TextView(this).apply {
                    maxLines = 1
                    text = if (n > 99) "99+" else n.toString()
                    textSize = 12f
                    includeFontPadding = false
                    setTextColor(Color.WHITE)
                    typeface = fontHeavy
                    gravity = Gravity.CENTER
                    setPadding(dp(4), 0, dp(4), 0)
                    minWidth = dp(18)
                    if (n > (shownUnread[a.id] ?: n)) {
                        scaleX = 0.3f; scaleY = 0.3f
                        animate().scaleX(1f).scaleY(1f).setDuration(300).setInterpolator(EASE_SPATIAL).start()
                    }
                    background = GradientDrawable().apply {
                        cornerRadius = dp(9).toFloat(); setColor(ContextCompat.getColor(context, R.color.accentFill))
                        setStroke(dp(2), ContextCompat.getColor(context, R.color.bar))
                    }
                }
                // a wide one («12», «99+») moves left so it ends inside its tile: the room to its right is about one digit
                val any = View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED)
                badge.measure(any, any)
                tile.addView(badge, FrameLayout.LayoutParams(badge.measuredWidth, dp(18), Gravity.START or Gravity.TOP).apply {
                    leftMargin = minOf(avatarRight - dp(12), tileW() - badge.measuredWidth)
                    topMargin = dp(AVATAR_TOP - 4)
                })
            } else if (a.id in attention) {
                tile.addView(View(this).apply {
                    background = GradientDrawable().apply {
                        shape = GradientDrawable.OVAL; setColor(accent)
                        setStroke(dp(2), ContextCompat.getColor(context, R.color.bar))
                    }
                }, FrameLayout.LayoutParams(dp(12), dp(12), Gravity.START or Gravity.TOP).apply {
                    leftMargin = avatarRight - dp(10)
                    topMargin = dp(AVATAR_TOP - 1)
                })
            }
            if (a.id !in shownTiles) {
                tile.alpha = 0f
                tile.translationX = -dp(12).toFloat()
                tile.animate().alpha(1f).translationX(0f).setDuration(250).setInterpolator(EASE_STANDARD).start()
            }
            strip.addView(tile)
        }
        // with no accounts the welcome screen has its own big button, and the feed has nothing to show
        if (store.accounts.isNotEmpty()) strip.addView(toolTile(R.drawable.ic_add, "Добавить") { editAccount(null) })
        renderDock()
        shownUnread.clear()
        store.accounts.forEach { shownUnread[it.id] = counted(it) }
        shownTiles.clear()
        onStrip.forEach { shownTiles += it.id }
        shownActive = if (listOpen) null else store.active
        val showWelcome = store.accounts.isEmpty()
        if (showWelcome && welcome.visibility != View.VISIBLE) {
            welcome.alpha = 0f
            welcome.animate().alpha(1f).setDuration(250).setInterpolator(EASE_STANDARD).start()
            // logo, title and features rise one after another
            for (i in 0 until welcomeContent.childCount) {
                val v = welcomeContent.getChildAt(i)
                v.alpha = 0f
                v.translationY = dp(14).toFloat()
                v.animate().alpha(1f).translationY(0f).setStartDelay(40L * i.coerceAtMost(8)).setDuration(300)
                    .setInterpolator(EASE_STANDARD).start()
            }
        }
        welcome.visibility = if (showWelcome) View.VISIBLE else View.GONE
        for ((id, wv) in views) {
            if (id == store.active) {
                if (shownPage != id || wv.visibility != View.VISIBLE) {
                    // the newly opened account slides in over the previous one from the side of its account on the
                    // strip (the family `slide` preset: 48 dp, 300 ms, ease-slide) and fades in
                    val ids = store.accounts.map { it.id }
                    val from = ids.indexOf(shownPage)
                    val to = ids.indexOf(id)
                    val dir = if (from < 0 || to < 0 || from == to) 0 else if (to > from) 1 else -1
                    wv.animate().cancel()
                    wv.alpha = 0f
                    wv.translationX = dir * dp(48).toFloat()
                    wv.visibility = View.VISIBLE
                    wv.bringToFront()
                    wv.animate().alpha(1f).translationX(0f).setDuration(if (dir == 0) 200L else 300L)
                        .setInterpolator(EASE_SLIDE).withEndAction {
                        for ((other, v) in views) if (other != store.active) v.visibility = View.GONE
                    }.start()
                }
            } else if (id != shownPage) {
                wv.visibility = View.GONE
            }
        }
        shownPage = store.active
        if (store.accounts.isEmpty() && listOpen) { listOpen = false; listPanel.visibility = View.GONE }
        // the open account's page went down several times: it waits for a tap instead of loading again
        val down = store.active?.takeIf { it in crashed && !views.containsKey(it) && store.find(it) != null }
        crashNote.visibility = if (down != null && !listOpen) View.VISIBLE else View.GONE
        if (down != null) crashNote.bringToFront()
        if (listOpen) listPanel.bringToFront()
        updateLoading()
        // the welcome screen has only the settings tile in the bar: the bar takes the page's colour, so the
        // light theme shows no empty grey band above the white page
        val barColor = ContextCompat.getColor(this, if (store.accounts.isEmpty()) R.color.page else R.color.bar)
        if (shownBar != barColor) {
            shownBar = barColor
            appRoot.setBackgroundColor(barColor)
            paintBars(window, barColor)
            // the navigation bar continues the page under the capsule, not the account bar's grey
            if (night || Build.VERSION.SDK_INT >= 27) window.navigationBarColor = ContextCompat.getColor(this, R.color.page)
        }
        postKeepAliveText()
    }

    private var keepAliveAt = 0L
    private val keepAliveRun = Runnable {
        keepAliveAt = android.os.SystemClock.uptimeMillis()
        Notifier.updateKeepAlive(this, views.size, store.accounts.size, store.accounts.sumOf { counted(it) })
    }

    /** The keep-alive notification follows the counts, at most once in 2 s (it is posted only when they change). */
    private fun postKeepAliveText() {
        bcHandler.removeCallbacks(keepAliveRun)
        val wait = keepAliveAt + 2000 - android.os.SystemClock.uptimeMillis()
        if (wait <= 0) keepAliveRun.run() else bcHandler.postDelayed(keepAliveRun, wait)
    }

    private var shownBar = 0

    /** Shows the loading line while the open account's page loads, above the page. */
    private fun updateLoading() {
        val id = store.active
        val show = !listOpen && id != null && id in loadingPages && views.containsKey(id)
        pageProgress.visibility = if (show) View.VISIBLE else View.GONE
        if (show) pageProgress.bringToFront()
    }

    /** The app's tick after the words of a menu item that is on. */
    private fun ticked(text: String, on: Boolean): CharSequence {
        val s = android.text.SpannableStringBuilder(text)
        if (on) ContextCompat.getDrawable(this, R.drawable.ic_check)?.mutate()?.let { d ->
            d.setBounds(0, 0, dp(18), dp(18))
            d.setTint(ContextCompat.getColor(this, R.color.accentText))
            s.append("   ")
            s.setSpan(android.text.style.ImageSpan(d, android.text.style.DynamicDrawableSpan.ALIGN_BOTTOM), s.length - 1, s.length, 0)
        }
        return s
    }

    // ---------- «Группы аккаунтов» (Groups.kt) ----------

    /** The accounts on the strip and in the common lists: every one, or those of the picked group. */
    private fun shownAccounts(): List<Account> = store.accounts.filter { store.groups.shows(it.id) }

    /** New messages of those accounts. */
    private fun shownFeedItems(): List<FeedItem> = feed.items().filter { store.find(it.account) != null && store.groups.shows(it.account) }

    private fun groupsChanged() { store.save(); render(); refreshList() }

    /** The folder in front of the accounts: the picked group's name and colour, and the menu that picks another. */
    private fun groupTile(): View {
        val g = store.groups.shown
        val rest = if (g == null) 0 else store.accounts.filter { it.id !in g.accounts }.sumOf { counted(it) }
        return toolTile(R.drawable.ic_folder, g?.name ?: "Группы") {}.apply {
            if (g != null) (getChildAt(0) as ImageView).setColorFilter(g.color)
            // unread messages in the accounts the group leaves out
            if (rest > 0) addView(View(context).apply {
                background = GradientDrawable().apply {
                    shape = GradientDrawable.OVAL; setColor(ContextCompat.getColor(context, R.color.accent))
                    setStroke(dp(2), ContextCompat.getColor(context, R.color.bar))
                }
            }, FrameLayout.LayoutParams(dp(12), dp(12), Gravity.START or Gravity.TOP).apply { leftMargin = avatarRightPx() - dp(10); topMargin = dp(AVATAR_TOP - 1) })
            contentDescription = if (g == null) "Группы аккаунтов" else "Группа «${g.name}», показаны только её аккаунты" + if (rest > 0) ", непрочитанных в остальных: $rest" else ""
            setOnClickListener { groupMenu(this) }
            setOnLongClickListener { groupMenu(this); true }
        }
    }

    private fun groupMenu(anchor: View) {
        val m = PopupMenu(this, anchor)
        val groups = store.groups
        m.menu.add(0, 0, 0, ticked("Все аккаунты", groups.shown == null))
        groups.list.forEachIndexed { i, g -> m.menu.add(0, i + 1, i + 1, ticked(g.name, g === groups.shown)) }
        m.menu.add(1, 100, 100, "Настроить группы…")
        if (Build.VERSION.SDK_INT >= 28) m.menu.setGroupDividerEnabled(true)
        m.setOnMenuItemClickListener {
            if (it.itemId == 100) openSettings("groups") else {
                groups.current = groups.list.getOrNull(it.itemId - 1)?.id ?: ""
                groupsChanged()
            }
            true
        }
        m.show()
    }

    /** «Группа…» of an account: into one of them, or out of any. */
    private fun pickGroup(a: Account) {
        val groups = store.groups
        if (groups.list.isEmpty()) { openSettings("groups"); return }
        val names = listOf("Без группы") + groups.list.map { it.name }
        HvDialog(this).setTitle("Группа аккаунта «${a.name}»")
            .setSingleChoiceItems(names.toTypedArray(), groups.list.indexOf(groups.of(a.id)) + 1) { d, i ->
                groups.put(a.id, groups.list.getOrNull(i - 1)?.id ?: ""); groupsChanged(); d.dismiss()
            }
            .setNeutralButton("Настроить") { _, _ -> openSettings("groups") }
            .setNegativeButton("Отмена", null).show()
    }

    /** The settings' «Группы аккаунтов»: the groups, and the button that makes one. */
    private fun groupsCard(sheet: Sheet) {
        val card = sheet.card()
        fun paint() {
            card.removeAllViews()
            val groups = store.groups.list
            sheet.row(card, R.drawable.ic_folder, "Группы", "Например, «Работа» и «Личное». В строке аккаунтов, во «Входящих» и «Всех чатах» остаются аккаунты выбранной группы, остальные работают как обычно",
                if (groups.size < Groups.MAX) sheet.smallButton("Добавить") { editGroup(null) { paint() } } else null)
            for (g in groups) {
                val rules = if (!g.notify) "без уведомлений" else if (g.quiet) "тихо с ${g.quietFrom} до ${g.quietTo}" else null
                val names = g.accounts.mapNotNull { store.find(it)?.name }
                val sub = listOfNotNull(if (names.isEmpty()) "пока без аккаунтов" else names.joinToString(", "), rules).joinToString(" · ")
                sheet.row(card, R.drawable.ic_folder, g.name, sub, sheet.smallButton("Изменить") { editGroup(g) { paint() } }).apply {
                    (getChildAt(0) as ImageView).setColorFilter(g.color)
                    setOnClickListener { editGroup(g) { paint() } }
                }
            }
        }
        paint()
    }

    /** One group: its name, colour, accounts, notifications and quiet hours. Nothing is kept until «Сохранить». */
    private fun editGroup(g: Group?, done: () -> Unit) {
        val groups = store.groups
        val sheet = Sheet()
        var color = g?.color ?: (Store.COLORS.firstOrNull { c -> groups.list.none { it.color == c } } ?: Store.COLORS[0])
        val icon = FrameLayout(this)
        val tile = sheet.avatar(color, "")
        icon.addView(tile, FrameLayout.LayoutParams(dp(72), dp(72)))
        val folder = ImageView(this).apply { setImageResource(R.drawable.ic_folder); setColorFilter(inkOn(color)) }
        icon.addView(folder, FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER))
        sheet.hero(icon, g?.name ?: "Новая группа", "Аккаунт может быть только в одной группе")
        val card = sheet.card().apply { setPadding(dp(16), dp(16), dp(16), dp(12)) }
        card.addView(sheet.fieldLabel("Название"))
        val name = styleField(EditText(this).apply {
            setText(g?.name ?: ""); hint = "Например, Работа"; isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(android.text.InputFilter.LengthFilter(Groups.NAME_MAX))
        })
        card.addView(name)
        card.addView(sheet.fieldLabel("Цвет").apply { setPadding(0, dp(16), 0, 0) })
        card.addView(swatches(color) { c ->
            color = c
            (tile.background as GradientDrawable).setColor(c); folder.setColorFilter(inkOn(c)); sheet.pop(icon)
        })
        // the accounts one under another: their names may be long
        val inside = LinkedHashSet<String>(g?.accounts ?: emptyList())
        if (store.accounts.isNotEmpty()) {
            sheet.section("Аккаунты")
            val ca = sheet.card()
            for (a in store.accounts) {
                val other = groups.of(a.id)?.takeIf { it !== g }
                val sw = sheet.toggle(ca, R.drawable.ic_folder, a.name, other?.let { "Сейчас в группе «${it.name}»" }, a.id in inside)
                val row = sw.parent as LinearLayout
                row.removeViewAt(0)
                row.addView(TextView(this).apply {
                    text = tileInitials(a.name); textSize = 13f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(inkOn(a.color))
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(a.color) }
                }, 0, LinearLayout.LayoutParams(dp(36), dp(36)))
                sw.setOnCheckedChangeListener { _, on -> if (on) inside += a.id else inside -= a.id }
            }
        }
        sheet.section("Уведомления")
        val cn = sheet.card()
        val notify = sheet.toggle(cn, R.drawable.ic_bell, "Уведомления", "О новых сообщениях в аккаунтах группы", g?.notify ?: true)
        var from = g?.quietFrom ?: "22:00"
        var to = g?.quietTo ?: "08:00"
        val quiet = sheet.toggle(cn, R.drawable.ic_moon, "Свои тихие часы", "Вместо общих тихих часов", g?.quiet ?: false)
        val hours = quietTimes(sheet, { from }, { from = it }, { to }, { to = it })
        cn.addView(hours)
        fun sync() {
            (quiet.parent as View).visibility = if (notify.isChecked) View.VISIBLE else View.GONE
            setShown(hours, notify.isChecked && quiet.isChecked)
        }
        sync()
        notify.setOnCheckedChangeListener { _, _ -> sync() }
        quiet.setOnCheckedChangeListener { _, _ -> sync() }
        sheet.primary(if (g == null) "Создать" else "Сохранить", sticky = true) {
            val n = name.text.toString().trim()
            val group = g ?: Group("g" + System.currentTimeMillis().toString(36), "Группа ${groups.list.size + 1}", color).also { groups.list += it }
            if (n.isNotEmpty()) group.name = n
            group.color = color
            group.notify = notify.isChecked
            group.quiet = quiet.isChecked
            group.quietFrom = from; group.quietTo = to
            for (a in store.accounts) if (a.id in inside) groups.put(a.id, group.id) else group.accounts.remove(a.id)
            groupsChanged(); done(); sheet.dismiss()
        }
        if (g != null) sheet.ghost("Удалить группу", sticky = true) {
            confirmDelete("Удалить группу «${g.name}»?", "Её аккаунты останутся, но без группы.") { groups.remove(g); groupsChanged(); done(); sheet.dismiss() }
        }
        sheet.show()
    }

    /** «С … до …» under a «тихие часы» switch: two buttons that open the clock. */
    private fun quietTimes(sheet: Sheet, from: () -> String, setFrom: (String) -> Unit, to: () -> String, setTo: (String) -> Unit) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(48), 0, 0, dp(12))
        fun time(before: String, get: () -> String, set: (String) -> Unit) {
            addView(TextView(context).apply { text = before; textSize = 14f; setTextColor(ContextCompat.getColor(context, R.color.fg)); setPadding(if (childCount > 0) dp(12) else 0, 0, dp(8), 0) })
            addView(sheet.smallButton(get()) {}.apply {
                contentDescription = "$before ${get()}"
                setOnClickListener {
                    val at = parseHm(get()) ?: 0
                    android.app.TimePickerDialog(this@MainActivity, { _, h, m ->
                        set(hm(h * 60 + m)); text = get(); contentDescription = "$before ${get()}"
                    }, at / 60, at % 60, true).show()
                }
            })
        }
        time("С", from, setFrom)
        time("до", to, setTo)
    }

    private fun accountMenu(anchor: View, a: Account) {
        // androidx PopupMenu, styled by the theme's popupMenuStyle: card fill, R_MD corners, a hairline
        val m = PopupMenu(this, anchor)
        if (a.phone.isNotEmpty()) m.menu.add(0, 10, 0, "Скопировать ${a.phoneText()}")
        m.menu.add(0, 1, 0, "Изменить…")
        m.menu.add(0, 2, 1, "Перезагрузить")
        if (views.containsKey(a.id) && a.id != store.active) m.menu.add(0, 3, 2, "Усыпить сейчас")
        // a state, shown as the app's tick after the words (not a stock square checkbox), rather than a command
        // that flips its wording
        m.menu.add(0, 4, 3, ticked("Не усыплять", a.pinned)).setContentDescription(if (a.pinned) "Не усыплять, включено" else "Не усыплять, выключено")
        m.menu.add(0, 8, 3, ticked("Только личные сообщения", a.personalOnly)).setContentDescription(if (a.personalOnly) "Только личные сообщения, включено" else "Только личные сообщения, выключено")
        m.menu.add(0, 9, 3, store.groups.of(a.id)?.let { "Группа: ${it.name}" } ?: "Группа…")
        val i = store.accounts.indexOf(a)
        // an old WebView keeps one login for the first account only: that one stays first
        val fixed = if (multiProfile) 0 else 1
        // to the place of the next tile on the strip: a group may hide the accounts between them
        val near = shownAccounts().map { store.accounts.indexOf(it) }
        val left = near.lastOrNull { it < i && it >= fixed }
        val right = near.firstOrNull { it > i }
        if (left != null && i > fixed) m.menu.add(0, 5, 4, "Переместить влево")
        if (right != null && i >= fixed) m.menu.add(0, 6, 5, "Переместить вправо")
        // the destructive item apart, in the danger colour
        m.menu.add(1, 7, 6, android.text.SpannableString("Удалить аккаунт…").apply {
            setSpan(android.text.style.ForegroundColorSpan(ContextCompat.getColor(this@MainActivity, R.color.danger)), 0, length, 0)
        })
        if (Build.VERSION.SDK_INT >= 28) m.menu.setGroupDividerEnabled(true)
        // the long press has the tile shrunk to 0.92, which lifts its bottom and the menu into the neighbours'
        // labels; the menu is placed from the full-size tile (plus the style's vertical offset)
        anchor.animate().cancel(); anchor.scaleX = 1f; anchor.scaleY = 1f
        m.setOnMenuItemClickListener {
            when (it.itemId) {
                1 -> editAccount(a)
                2 -> views[a.id]?.reload() ?: switchTo(a.id)
                3 -> { sleep(a.id); render() }
                4 -> { a.pinned = !a.pinned; store.save(); if (a.pinned) wakeHidden(a.id); enforceSleep(); render() }
                5, 6 -> {
                    store.accounts.removeAt(i)
                    store.accounts.add(((if (it.itemId == 5) left else right) ?: i).coerceIn(0, store.accounts.size), a)
                    store.save(); render()
                }
                7 -> confirmRemove(a)
                8 -> { a.personalOnly = !a.personalOnly; store.save(); render() }
                9 -> pickGroup(a)
                10 -> {
                    getSystemService(android.content.ClipboardManager::class.java)
                        .setPrimaryClip(android.content.ClipData.newPlainText("Номер", a.phoneText()))
                    // Android 13 and later says itself that it was copied
                    if (Build.VERSION.SDK_INT < 33) Toast.makeText(this, "Номер скопирован", Toast.LENGTH_SHORT).show()
                }
            }
            true
        }
        m.show()
    }

    private fun editAccount(a: Account?) {
        if (a == null && store.accounts.size >= MAX_ACCOUNTS) { Toast.makeText(this, "Не больше $MAX_ACCOUNTS аккаунтов", Toast.LENGTH_LONG).show(); return }
        if (a == null && !multiProfile && store.accounts.isNotEmpty()) {
            // in the sheets' look, in plain words, with the way out as the main button
            val sheet = Sheet()
            val icon = FrameLayout(this).apply {
                addView(sheet.avatar(ContextCompat.getColor(context, R.color.card), "").apply {
                    (background as GradientDrawable).setStroke(dp(1), ContextCompat.getColor(context, R.color.line))
                }, FrameLayout.LayoutParams(dp(72), dp(72)))
                addView(ImageView(context).apply {
                    setImageResource(R.drawable.ic_refresh); setColorFilter(ContextCompat.getColor(context, R.color.accent))
                }, FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER))
            }
            sheet.hero(icon, "Обновите WebView",
                "Чтобы добавить второй аккаунт, обновите «Android System WebView» в Google Play, затем откройте Hivo Space снова.")
            sheet.primary("Открыть Google Play") {
                sheet.dismiss()
                openExternal(Uri.parse("market://details?id=com.google.android.webview"))
            }
            sheet.ghost("Позже") { sheet.dismiss() }
            sheet.show()
            return
        }
        val sheet = Sheet()
        var color = a?.color ?: Store.COLORS[store.accounts.size % Store.COLORS.size]
        val ava = sheet.avatar(color, a?.let { tileInitials(it.name) } ?: "+", round = true)
        sheet.hero(ava, if (a == null) "Новый аккаунт" else a.name,
            if (a == null) "Откроется веб-версия Gem Space, войдите так же, как в браузере" else "Название и цвет в панели аккаунтов")
        val card = sheet.card()
        card.setPadding(dp(16), dp(16), dp(16), dp(16))
        card.addView(sheet.fieldLabel("Название"))
        val name = EditText(this).apply {
            hint = "Например, Продажи"; setText(a?.name ?: ""); textSize = 16f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            filters = arrayOf(android.text.InputFilter.LengthFilter(40))
            setTextColor(ContextCompat.getColor(context, R.color.fg))
            setHintTextColor(ContextCompat.getColor(context, R.color.muted))
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = sheet.field(false)
            setOnFocusChangeListener { _, f -> background = sheet.field(f) }
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(t: CharSequence?, s: Int, c: Int, n: Int) {}
                override fun onTextChanged(t: CharSequence?, s: Int, b: Int, c: Int) {}
                override fun afterTextChanged(e: android.text.Editable?) {
                    val v = e.toString().trim()
                    ava.text = if (v.isEmpty()) "+" else tileInitials(v)
                }
            })
        }
        card.addView(name)
        card.addView(sheet.fieldLabel("Цвет").apply { setPadding(0, dp(16), 0, dp(8)) })
        val colors = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun paint() {
            for (k in 0 until colors.childCount) {
                val c = Store.COLORS[k]
                val sw = colors.getChildAt(k) as ImageView
                // the 34dp circle in the middle of the 48dp-high touch target; the padding goes after the inset background
                sw.background = android.graphics.drawable.InsetDrawable(GradientDrawable().apply {
                    shape = GradientDrawable.OVAL; setColor(c)
                    if (c == color) setStroke(dp(3), ContextCompat.getColor(this@MainActivity, R.color.fg))
                }, 0, dp(7), 0, dp(7))
                sw.setPadding(dp(7), dp(14), dp(7), dp(14))
                sw.setImageResource(if (c == color) R.drawable.ic_check else 0)
                sw.setColorFilter(inkOn(c))
                sw.isSelected = c == color
            }
        }
        Store.COLORS.forEach { c ->
            colors.addView(ImageView(this).apply {
                contentDescription = colorName(c)
                setOnClickListener {
                    color = c; paint()
                    (ava.background as GradientDrawable).setColor(c); ava.setTextColor(inkOn(c))
                    sheet.pop(ava); sheet.pop(this)
                }
            }, LinearLayout.LayoutParams(0, dp(48), 1f).apply { marginEnd = dp(6) })
        }
        paint()
        card.addView(colors)
        var pin: androidx.appcompat.widget.SwitchCompat? = null
        if (a != null) {
            val c2 = sheet.card()
            pin = sheet.toggle(c2, R.drawable.ic_bolt, "Не усыплять", "Аккаунт всегда загружен и присылает уведомления", a.pinned)
        }
        sheet.primary(if (a == null) "Добавить и войти" else "Сохранить") {
            val n = name.text.toString().trim()
            if (a == null) {
                if (store.accounts.size >= MAX_ACCOUNTS) { Toast.makeText(this, "Не больше $MAX_ACCOUNTS аккаунтов", Toast.LENGTH_LONG).show(); return@primary }
                val acc = Account(store.newId(), n.ifEmpty { "Аккаунт ${store.accounts.size + 1}" }, color)
                // every account counts personal chats only («для всех аккаунтов»): so does a new one
                acc.personalOnly = store.accounts.isNotEmpty() && store.accounts.all { it.personalOnly }
                store.accounts += acc
                // it joins the group on the strip: it would not be seen there otherwise
                store.groups.put(acc.id, store.groups.current)
                store.save()
                switchTo(acc.id)
            } else {
                if (n.isNotEmpty()) a.name = n
                a.color = color
                a.pinned = pin?.isChecked ?: a.pinned
                store.save(); enforceSleep(); render()
            }
            sheet.dismiss()
        }
        sheet.ghost("Отмена") { sheet.dismiss() }
        sheet.show()
        if (a == null) name.requestFocus()
    }

    private fun confirmRemove(a: Account) = confirmDelete("Удалить аккаунт «${a.name}»?",
        "Аккаунт исчезнет из Hivo Space, его данные на телефоне будут стёрты. Сам аккаунт Gem Space останется, войти в него можно снова.") { remove(a) }

    /** Minutes since midnight on the phone's clock. */
    private fun clockMinute(): Int = java.time.LocalTime.now().let { it.hour * 60 + it.minute }

    /** «Сортировка чатов»: the switch, and the rules, each switched on or off and moved up or down. */
    private fun sortCard(sheet: Sheet) {
        val cfg = store.settings.chatSort
        val card = sheet.card()
        val on = sheet.toggle(card, R.drawable.ic_sort, "Сортировать «Все чаты» по правилам", "Выключено: сверху чаты с самыми новыми сообщениями", cfg.enabled)
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = if (cfg.enabled) View.VISIBLE else View.GONE }
        card.addView(box)
        fun saved() { store.save(); if (listOpen) fillList() }
        fun paint() {
            box.removeAllViews()
            cfg.rules.forEachIndexed { i, item ->
                fun mover(icon: Int, to: Int, what: String) = ImageView(this).apply {
                    setImageResource(icon); setPadding(dp(10), dp(10), dp(10), dp(10))
                    setColorFilter(ContextCompat.getColor(context, R.color.fg))
                    contentDescription = "$what правило «${item.rule.title}»"
                    isEnabled = to in cfg.rules.indices; alpha = if (isEnabled) 1f else 0.3f
                    setOnClickListener { cfg.move(i, to); saved(); paint() }
                    pressable(this, R_MD)
                }
                val sw = sheet.toggle(box, R.drawable.ic_sort, item.rule.title, item.rule.hint, item.on)
                sw.setOnCheckedChangeListener { _, v -> item.on = v; saved() }
                // the arrows stand in the place of the icon tile, so the texts keep the width of the other rows
                (sw.parent as LinearLayout).apply {
                    removeViewAt(0)
                    addView(LinearLayout(context).apply {
                        orientation = LinearLayout.VERTICAL
                        addView(mover(R.drawable.ic_up, i - 1, "Поднять"), LinearLayout.LayoutParams(dp(40), dp(40)))
                        addView(mover(R.drawable.ic_down, i + 1, "Опустить"), LinearLayout.LayoutParams(dp(40), dp(40)))
                    }, 0)
                }
            }
        }
        paint()
        on.setOnCheckedChangeListener { _, v -> cfg.enabled = v; saved(); setShown(box, v) }
    }

    /** The settings' «Блокировка»: sets, changes and removes the password, and how soon the app locks itself. */
    private fun lockCard(sheet: Sheet) {
        val card = sheet.card()
        fun paint() {
            card.removeAllViews()
            val about = "Экран с паролем при запуске, по кнопке в «Функциях» и когда вас долго нет. Аккаунты при этом работают, а уведомления приходят без имён и текста. Данные Gem Space в телефоне блокировка не шифрует"
            if (!lock.on) {
                sheet.row(card, R.drawable.ic_lock, "Пароль на Hivo Space", about, sheet.smallButton("Задать") {
                    passwordDialog("Пароль на Hivo Space", "Сохранить", fresh = true, { new, _ -> lock.set(new, "") }) { paint(); render(); lockChanged() }
                })
                return
            }
            sheet.row(card, R.drawable.ic_lock, "Пароль на Hivo Space", about, null)
            sheet.row(card, R.drawable.ic_clock, "Автоблокировка", "Через сколько времени без Hivo Space на экране", null)
            card.addView(pickField("Автоблокировка", LOCK_AUTO, Lock.AUTO_MINUTES.indexOf(lock.auto)) { lock.auto = Lock.AUTO_MINUTES[it] },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginStart = dp(48); bottomMargin = dp(14) })
            sheet.row(card, R.drawable.ic_edit, "Сменить пароль", null, sheet.smallButton("Сменить") {
                passwordDialog("Сменить пароль", "Сохранить", fresh = true, { new, cur -> lock.set(new, cur) }) { toast("Пароль изменён") }
            })
            sheet.row(card, R.drawable.ic_close, "Выключить блокировку", null, sheet.smallButton("Выключить") {
                passwordDialog("Выключить блокировку?", "Выключить", fresh = false, { _, cur -> lock.off(cur) }) { paint(); render(); lockChanged() }
            })
            sheet.row(card, R.drawable.ic_shield, "Заблокировать сейчас", null, sheet.smallButton("Закрыть") { lockNow() })
        }
        paint()
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()

    /** Asks for the current password (when one is set) and, with [fresh], for a new one twice. [send] gets (new,
     *  current) off the main thread (the hash takes a moment) and says what is wrong; the dialog stays open then. */
    private fun passwordDialog(title: String, ok: String, fresh: Boolean, send: (String, String) -> String?, done: () -> Unit) {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(24), dp(8), dp(24), 0) }
        fun field(name: String) = styleField(EditText(this).apply {
            hint = name
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            typeface = fontBold
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            filters = arrayOf(android.text.InputFilter.LengthFilter(128))
        }).also { box.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(50)).apply { bottomMargin = dp(10) }) }
        val current = if (lock.on) field("Текущий пароль") else null
        val new = if (fresh) field(if (current != null) "Новый пароль" else "Пароль") else null
        val again = if (fresh) field("Повторите пароль") else null
        val note = TextView(this).apply {
            textSize = 13f
            minHeight = dp(20)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        fun say(text: String, bad: Boolean) {
            note.text = text
            note.setTextColor(ContextCompat.getColor(this, if (bad) R.color.danger else R.color.muted))
        }
        say(if (fresh) "Забытый пароль не восстановить: придётся удалить Hivo Space с телефона и установить заново." else "", false)
        box.addView(note)
        val d = HvDialog(this).setTitle(title).setView(box).setPositiveButton(ok, null).setNegativeButton("Отмена", null).show()
        d.window?.setSoftInputMode(android.view.WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
        val button = d.getButton(AlertDialog.BUTTON_POSITIVE)
        button.setOnClickListener {
            val cur = current?.text?.toString().orEmpty()
            val pass = new?.text?.toString().orEmpty()
            when {
                current != null && cur.isEmpty() -> { say("Введите текущий пароль", true); current.requestFocus() }
                new != null && pass.codePointCount(0, pass.length) < Lock.MIN_LENGTH -> { say("Не короче ${Lock.MIN_LENGTH} символов", true); new.requestFocus() }
                again != null && again.text.toString() != pass -> { say("Пароли не совпадают", true); again.requestFocus() }
                else -> {
                    button.isEnabled = false
                    say("Проверяем…", false)
                    Thread {
                        val error = send(pass, cur)
                        runOnUiThread {
                            if (isDestroyed) return@runOnUiThread
                            button.isEnabled = true
                            if (error != null) say(Lock.words(error), true) else { d.dismiss(); done() }
                        }
                    }.start()
                }
            }
        }
        (current ?: new)?.requestFocus()
    }

    private fun openSettings(jump: String? = null) {
        val s = store.settings
        val sheet = Sheet()
        // the family header, as in Hivo WA, Hivo Max and Hivogram: «⬢ Настройки» next to the close button
        sheet.page("Настройки", emptyList(), 0, hex = true)
        // the family's order: the accounts, the app itself, chats and answers, the net
        sheet.section("Аккаунты")
        val accountsCard = sheet.card()
        drawSettingsAccounts(sheet, accountsCard)
        val redraw = { drawSettingsAccounts(sheet, accountsCard) }
        settingsAccounts = redraw
        val groupsSection = sheet.section("Группы аккаунтов")
        groupsCard(sheet)
        sheet.section("Общие")
        val c1 = sheet.card()
        val notif = sheet.toggle(c1, R.drawable.ic_bell, "Уведомления", "О новых сообщениях во всех аккаунтах", s.notifications)
        val quietOn = sheet.toggle(c1, R.drawable.ic_moon, "Тихие часы", "В это время нет уведомлений о новых сообщениях. Счётчики и «Входящие» работают, напоминания приходят", s.quiet)
        val quietBox = quietTimes(sheet, { s.quietFrom }, { s.quietFrom = it; store.save() }, { s.quietTo }, { s.quietTo = it; store.save() })
            .apply { visibility = if (s.quiet) View.VISIBLE else View.GONE }
        c1.addView(quietBox)
        quietOn.setOnCheckedChangeListener { _, on -> s.quiet = on; store.save(); setShown(quietBox, on) }
        val preview = sheet.toggle(c1, R.drawable.ic_text, "Текст сообщения", "Показывать в уведомлении, а не только имя", s.notifyPreview)
        val keep = sheet.toggle(c1, R.drawable.ic_bolt, "Работать в фоне", "Значок в шторке, уведомления не теряются", s.keepAlive)
        val onlyAll = sheet.toggle(c1, R.drawable.ic_chats, "Только личные сообщения",
            "У всех аккаунтов счётчик и уведомления только от личных чатов, без групп и каналов. Для одного аккаунта: долгое нажатие на него",
            store.accounts.isNotEmpty() && store.accounts.all { it.personalOnly })
        onlyAll.setOnCheckedChangeListener { _, on -> store.accounts.forEach { it.personalOnly = on }; store.save() }
        // switches apply at once (Material): every change is saved right away, so × and Back lose nothing;
        // unloading pages and redrawing the strip wait for the sheet to close
        notif.setOnCheckedChangeListener { _, on ->
            s.notifications = on; store.save(); updateKeepAlive()
            // Android 13+: the switch alone shows nothing while the app may not post notifications
            if (on && Build.VERSION.SDK_INT >= 33 && !hasPerm(Manifest.permission.POST_NOTIFICATIONS)) {
                notifAskedFromSettings = true
                askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        preview.setOnCheckedChangeListener { _, on -> s.notifyPreview = on; store.save() }
        keep.setOnCheckedChangeListener { _, on -> s.keepAlive = on; store.save(); updateKeepAlive() }
        // text size: part of «Общие», as in Hivo WA and Hivo Max
        val c4 = sheet.card()
        var scale = s.uiScale
        val seg = sheet.segmented(listOf(80, 90, 100, 110, 125, 150), scale) {
            scale = it
            if (s.uiScale != scale) {
                s.uiScale = scale
                views.values.forEach { w -> w.settings.textZoom = scale }
                store.save()
            }
        }
        sheet.row(c4, R.drawable.ic_size, "Размер текста в чатах", "Страницы Gem Space. Панель аккаунтов следует размеру шрифта Android", null)
        c4.addView(seg, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { bottomMargin = dp(14) })
        // the items of the capsule's «Функции» menu; each can be hidden, as «Все чаты» and «Поиск» on the desktop
        val cb = sheet.card()
        sheet.row(cb, R.drawable.ic_grid, "Меню «Функции»", "Какие кнопки в нём показывать", null)
        fun barToggle(icon: Int, title: String, sub: String, on: Boolean, set: (Boolean) -> Unit) =
            sheet.toggle(cb, icon, title, sub, on).setOnCheckedChangeListener { _, v -> set(v); store.save(); render() }
        barToggle(R.drawable.ic_bell, "Входящие", "Новые сообщения всех аккаунтов одним списком", s.showInbox) { s.showInbox = it }
        barToggle(R.drawable.ic_megaphone, "Рассылка", "Одно сообщение в выбранные чаты. Рассылка остаётся и в «Все чаты»", s.showBcast) { s.showBcast = it }
        barToggle(R.drawable.ic_bot, "Автоответы", "Готовый текст или ИИ, пока вас нет", s.showAuto) { s.showAuto = it }
        barToggle(R.drawable.ic_repeat, "Автоповтор", "Ещё одно сообщение тем, кто не ответил", s.showRepeat) { s.showRepeat = it }
        val lockSection = sheet.section("Блокировка")
        lockCard(sheet)
        sheet.section("Спящий режим")
        val c2 = sheet.card()
        val sleepOn = sheet.toggle(c2, R.drawable.ic_moon, "Усыплять неактивные аккаунты", "Давно не открытые аккаунты выгружаются и не присылают уведомлений", s.sleepEnabled)
        var max = s.maxAwake.coerceIn(1, 30)
        // the check summary below follows the number of accounts in memory
        var onMax: () -> Unit = {}
        val value = TextView(this).apply {
            text = max.toString(); textSize = 15f; typeface = fontHeavy; gravity = Gravity.CENTER
            setTextColor(ContextCompat.getColor(context, R.color.fg))
        }
        fun stepBtn(t: String, d: Int) = TextView(this).apply {
            text = t; textSize = 17f; typeface = fontHeavy; gravity = Gravity.CENTER
            contentDescription = if (d < 0) "Меньше аккаунтов в памяти" else "Больше аккаунтов в памяти"
            setTextColor(ContextCompat.getColor(context, R.color.fg))
            setOnClickListener {
                max = (max + d).coerceIn(1, 30); value.text = max.toString(); sheet.pop(value)
                s.maxAwake = max; store.save(); onMax()
            }
            pressable(this, R_MD)
        }
        val stepper = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = sheet.field(false)
            addView(stepBtn("−", -1), LinearLayout.LayoutParams(dp(48), dp(48)))
            addView(value, LinearLayout.LayoutParams(dp(30), dp(48)))
            addView(stepBtn("+", 1), LinearLayout.LayoutParams(dp(48), dp(48)))
        }
        // at large font scales the 126dp stepper leaves the title ~110dp; it goes under the row then
        val bigFont = resources.configuration.fontScale > 1.15f
        val maxRow = sheet.row(c2, R.drawable.ic_layers, "Аккаунтов в\u00A0памяти", "Открытый и «Не усыплять» не считаются",
            if (bigFont) null else stepper)
        if (bigFont) c2.addView(stepper, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            gravity = Gravity.START; marginStart = dp(48); bottomMargin = dp(14)
        })
        fun syncMax() { maxRow.animate().alpha(if (sleepOn.isChecked) 1f else 0.45f).setDuration(200).setInterpolator(EASE_STANDARD).start(); stepper.isEnabled = sleepOn.isChecked
            if (bigFont) stepper.animate().alpha(if (sleepOn.isChecked) 1f else 0.45f).setDuration(200).setInterpolator(EASE_STANDARD).start()
            for (i in 0 until stepper.childCount) stepper.getChildAt(i).isEnabled = sleepOn.isChecked }
        // «Проверять спящие» and how often: «Авто» by the number of sleeping accounts, or own values
        val patrolOn = sheet.toggle(c2, R.drawable.ic_eye, "Проверять спящие", "Ненадолго будит спящие аккаунты по очереди, чтобы обновить счётчики и показать новые сообщения", s.patrol)
        val paceRow = sheet.row(c2, R.drawable.ic_refresh, "Как часто проверять", "Подбирается по числу аккаунтов и памяти телефона", null)
        val paceHint = (paceRow.getChildAt(1) as LinearLayout).getChildAt(1) as TextView
        val paceBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(0, 0, 0, dp(14)) }
        c2.addView(paceBox)
        val own = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; visibility = if (s.patrolPace == "custom") View.VISIBLE else View.GONE }
        val sum = TextView(this).apply {
            textSize = 13f; setTextColor(ContextCompat.getColor(context, R.color.muted)); setPadding(dp(12), dp(10), dp(12), dp(10))
            background = sheet.field(false); setLineSpacing(0f, 1.15f)
        }
        fun syncSum() {
            val asleep = (store.accounts.size - s.maxAwake).coerceAtLeast(0)
            val p = patrolPlan(s, asleep, false)
            val each = maxOf(p.againMin.toDouble(), Math.ceil(asleep / p.slots.toDouble()) * minOf(p.visitSec, 15) / 60.0)
            val gb = String.format(java.util.Locale.US, "%.1f", p.slots * 0.3).replace('.', ',')
            sum.text = if (asleep == 0) "Сейчас все аккаунты загружены, проверять нечего."
                else "$asleep спящих проверяются примерно раз в\u00A0${Math.round(each)}\u00A0мин, по ${p.slots} за раз. Проверка берёт до\u00A0$gb\u00A0ГБ памяти и не идёт, когда телефону её не хватает."
            paceHint.text = if (s.patrolPace == "custom") "Свои значения" else "Подбирается по числу аккаунтов и памяти телефона"
        }
        val paceSeg = segmented(listOf("Авто", "Свои"), if (s.patrolPace == "custom") 1 else 0) {
            s.patrolPace = if (it == 1) "custom" else "auto"; store.save()
            setShown(own, it == 1)
            syncSum()
        }
        paceBox.addView(paceSeg, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { bottomMargin = dp(10) })
        fun ownStep(label: String, unit: String, get: () -> Int, set: (Int) -> Unit, lo: Int, hi: Int) {
            val v = TextView(this).apply { text = get().toString(); textSize = 15f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(ContextCompat.getColor(context, R.color.fg)) }
            fun btn(t: String, d: Int) = TextView(this).apply {
                text = t; textSize = 17f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(ContextCompat.getColor(context, R.color.fg))
                contentDescription = "$label: " + if (d < 0) "меньше" else "больше"
                setOnClickListener { set((get() + d).coerceIn(lo, hi)); v.text = get().toString(); sheet.pop(v); store.save(); syncSum() }
                pressable(this, R_MD)
            }
            val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(2), 0, dp(2)) }
            r.addView(TextView(this).apply { text = label; textSize = 14f; typeface = fontHeavy; setTextColor(ContextCompat.getColor(context, R.color.fg)) },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            r.addView(LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; background = sheet.field(false)
                addView(btn("−", -1), LinearLayout.LayoutParams(dp(48), dp(48)))
                addView(v, LinearLayout.LayoutParams(dp(34), dp(48)))
                addView(btn("+", 1), LinearLayout.LayoutParams(dp(48), dp(48)))
            })
            r.addView(TextView(this).apply { text = unit; textSize = 13f; setTextColor(ContextCompat.getColor(context, R.color.muted)); setPadding(dp(8), 0, 0, 0) },
                LinearLayout.LayoutParams(dp(42), ViewGroup.LayoutParams.WRAP_CONTENT))
            own.addView(r)
        }
        ownStep("Раз в", "мин", { s.patrolEvery }, { s.patrolEvery = it }, 1, 60)
        ownStep("Будить сразу", "акк.", { s.patrolSlots }, { s.patrolSlots = it }, 1, 4)
        ownStep("Держать до", "сек", { s.patrolVisit }, { s.patrolVisit = it }, 10, 120)
        paceBox.addView(own, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) })
        paceBox.addView(sum)
        syncSum()
        onMax = { syncSum() }
        fun syncPatrol() {
            val on = sleepOn.isChecked && patrolOn.isChecked
            (patrolOn.parent as View).animate().alpha(if (sleepOn.isChecked) 1f else 0.45f).setDuration(200).setInterpolator(EASE_STANDARD).start()
            patrolOn.isEnabled = sleepOn.isChecked
            listOf(paceRow, paceBox).forEach { it.animate().alpha(if (on) 1f else 0.45f).setDuration(200).setInterpolator(EASE_STANDARD).start() }
            fun enable(v: View) { v.isEnabled = on; if (v is ViewGroup) for (i in 0 until v.childCount) enable(v.getChildAt(i)) }
            enable(paceBox)
        }
        patrolOn.setOnCheckedChangeListener { _, on -> s.patrol = on; store.save(); syncPatrol() }
        sleepOn.setOnCheckedChangeListener { _, on -> s.sleepEnabled = on; store.save(); syncMax(); syncPatrol() }
        syncMax(); syncPatrol()
        // where the big screens of «Функции» are set up
        sheet.section("Чаты и ответы")
        val cl = sheet.card()
        fun link(icon: Int, title: String, sub: String, act: () -> Unit) = sheet.row(cl, icon, title, sub, sheet.chevron()).apply { setOnClickListener { act() }; pressable(this, R_MD) }
        val autoSub = { "обычные: " + (if (!store.night.enabled) "выключены" else if (store.night.from == store.night.to) "круглосуточно" else "с ${store.night.from} до ${store.night.to}") + " · ИИ: " + if (store.ai.enabled) "включён" else "выключен" }
        link(R.drawable.ic_bot, "Автоответы", autoSub()) { sheet.dismiss(); autoPage() }
        link(R.drawable.ic_repeat, "Автоповтор", if (store.repeat.enabled) "включён" else "выключен") { sheet.dismiss(); repeatPage() }
        link(R.drawable.ic_megaphone, "Рассылка", "пауза ${s.bcPauseMin}–${s.bcPauseMax} с, ${s.bcLimit} в сутки") { sheet.dismiss(); openBroadcast() }
        link(R.drawable.ic_text, "Шаблоны", if (meta.templates.isEmpty()) "готовые тексты для ответов" else "сохранено: ${meta.templates.size}") { templatesDialog() }
        val sortSection = sheet.section("Сортировка чатов")
        sortCard(sheet)
        val proxySection = sheet.section("Прокси")
        proxyCard(sheet)
        sheet.section("Резервная копия")
        val c5 = sheet.card()
        sheet.row(c5, R.drawable.ic_save, "Аккаунты, настройки и метки",
            "Аккаунты, метки, статусы, заметки, напоминания, шаблоны, Автоответы и Автоповтор. Входы и ключ ИИ в файл не попадают: на новом телефоне их нужно ввести заново", null)
        val btns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, 0, 0, dp(14)) }
        btns.addView(sheet.smallButton("Сохранить в файл") { backupSave.launch("Hivo Space ${java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date())}.json") }.apply { gravity = Gravity.CENTER },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        btns.addView(sheet.smallButton("Восстановить") { sheet.dismiss(); backupOpen.launch(arrayOf("application/json", "application/octet-stream", "text/plain")) }.apply { gravity = Gravity.CENTER },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        c5.addView(btns)
        sheet.section("Обновления")
        val c3 = sheet.card()
        val check = sheet.smallButton("Проверить") { Updater.checkNow(this) }
        sheet.row(c3, R.drawable.ic_download, "Версия ${BuildConfig.VERSION_NAME}",
            "Проверяется сама при запуске. Внутри обычная веб-версия Gem Space, Hivo Space её не изменяет", check)
        sheet.dialog.setOnDismissListener {
            if (settingsAccounts === redraw) settingsAccounts = null
            enforceSleep()
            updateKeepAlive()
            render()
        }
        sheet.show(when (jump) { "sort" -> sortSection; "lock" -> lockSection; "groups" -> groupsSection; "proxy" -> proxySection; else -> null })
    }

    // ---------- the pages «Автоответы» and «Автоповтор»: the tabs, cards and words of Hivo WA, Hivo Max and Windows ----------

    /** [settingsAccounts]: the settings' own list of accounts, drawn again when they change.
     *  [moduleRefresh]: draws the open page's lists and states again (a new entry of the journal); null while none is open */
    private var settingsAccounts: (() -> Unit)? = null
    private var moduleRefresh: (() -> Unit)? = null
    /** «Обычные» or «ИИ», as it was left */
    private var autoKind = -1

    private fun mutedText(t: String, size: Float = 12f) = TextView(this).apply {
        text = t; textSize = size; setTextColor(ContextCompat.getColor(context, R.color.muted)); setLineSpacing(0f, 1.12f)
    }

    /** A word that acts, in the accent («Не повторять»), 48dp high to the touch. */
    private fun linkText(t: String, act: () -> Unit) = TextView(this).apply {
        text = t; textSize = 14f; typeface = fontHeavy; setTextColor(ContextCompat.getColor(context, R.color.accentText))
        minHeight = dp(40); gravity = Gravity.CENTER_VERTICAL
        setOnClickListener { act() }
    }

    private fun wide(top: Int = 0, bottom: Int = 0) = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(top); bottomMargin = dp(bottom) }

    /** An account's round picture (or its initials on its colour), 36dp. */
    private fun accountFace(a: Account): View = accountAvatar(a)?.let { bmp ->
        ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP; clipToOutline = true
            background = GradientDrawable().apply { shape = GradientDrawable.OVAL }
            setImageBitmap(bmp)
        }
    } ?: TextView(this).apply {
        text = tileInitials(a.name); textSize = 13f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(inkOn(a.color))
        background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(a.color) }
    }

    /** A dot and a word of a state: [ink] 0 = a hollow dot (off). */
    private fun stateText(t: String, dot: Int) = TextView(this).apply {
        text = t; textSize = 13f; setTextColor(ContextCompat.getColor(context, R.color.muted))
        val d = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            if (dot == 0) setStroke(dp(1), ContextCompat.getColor(this@MainActivity, R.color.switchOff)) else setColor(dot)
            setBounds(0, 0, dp(8), dp(8))
        }
        setCompoundDrawablesRelative(d, null, null, null); compoundDrawablePadding = dp(6)
    }

    private val greenInk get() = Color.parseColor(if (night) "#4CC38A" else "#1F7F45")

    /** The accounts of a module: a row with the picture, what it does there and a switch. Switching one on while the
     *  whole thing is off starts it in that account alone. */
    private inner class ModuleAccounts(
        val sheet: Sheet, val card: LinearLayout, val off: MutableSet<String>, val on: () -> Boolean, val enable: (Boolean) -> Unit,
        /** what it does in the account when on there: the words and the dot's colour */
        val state: (String) -> Pair<String, Int>, val texts: MutableMap<String, String>? = null, val changed: () -> Unit,
    ) {
        private val opened = HashSet<String>()
        private var drawing = false

        fun draw() {
            // a text being typed stays: the rows are drawn again when it is left
            if (card.findFocus() is EditText) return
            drawing = true
            card.removeAllViews()
            if (store.accounts.isEmpty()) card.addView(mutedText("Сначала добавьте аккаунт.", 13f).apply { setPadding(0, dp(14), 0, dp(14)) })
            for (a in store.accounts) {
                val live = on() && a.id !in off
                val (word, dot) = when { !on() -> "выключен" to 0; !live -> "не отвечает в этом аккаунте" to 0; else -> state(a.id) }
                val sw = sheet.switchOf(live)
                sw.contentDescription = a.name
                val r = sheet.row(card, accountFace(a), a.name, null, sw)
                val mid = r.getChildAt(1) as LinearLayout
                mid.addView(stateText(if (!live && texts == null && off === store.repeat.off) "выключен" else word, dot))
                r.setOnClickListener { sw.toggle() }
                if (texts != null && live) {
                    val f = styleField(EditText(this@MainActivity).apply {
                        setText(texts[a.id].orEmpty()); hint = "Пусто — уходит общий текст"; minLines = 2; maxLines = 5; gravity = Gravity.TOP or Gravity.START
                        contentDescription = "Свой текст: ${a.name}"
                        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                        filters = arrayOf(android.text.InputFilter.LengthFilter(1000))
                        visibility = if (a.id in opened || !texts[a.id].isNullOrBlank()) View.VISIBLE else View.GONE
                    })
                    onTyped(f) { v -> if (v.isBlank()) texts.remove(a.id) else texts[a.id] = v; store.save() }
                    mid.addView(linkText(if (texts[a.id].isNullOrBlank()) "Свой текст" else "Свой текст ✓") {
                        if (a.id in opened) opened -= a.id else opened += a.id
                        setShown(f, f.visibility != View.VISIBLE)
                    })
                    card.addView(f, wide(bottom = 12))
                }
                sw.setOnCheckedChangeListener { _, v ->
                    if (drawing) return@setOnCheckedChangeListener
                    card.findFocus()?.clearFocus()
                    if (v && !on()) { off.clear(); off += store.accounts.map { it.id }.filter { it != a.id }; enable(true) }
                    else if (v) off -= a.id else off += a.id
                    store.save()
                    // after the switch has slid
                    bcHandler.postDelayed({ if (!isDestroyed) changed() }, 180)
                }
            }
            drawing = false
        }
    }

    private fun onTyped(f: EditText, set: (String) -> Unit) = f.addTextChangedListener(object : android.text.TextWatcher {
        override fun beforeTextChanged(t: CharSequence?, st: Int, c: Int, n: Int) {}
        override fun onTextChanged(t: CharSequence?, st: Int, b: Int, c: Int) {}
        override fun afterTextChanged(e: android.text.Editable?) { set(e?.toString().orEmpty()) }
    })

    private fun areaField(v: String, hint: String, lines: Int, max: Int) = styleField(EditText(this).apply {
        setText(v); this.hint = hint; minLines = lines; maxLines = lines + 4; gravity = Gravity.TOP or Gravity.START
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        filters = arrayOf(android.text.InputFilter.LengthFilter(max))
    })

    private fun lineField(v: String, hint: String, max: Int) = styleField(EditText(this).apply {
        setText(v); this.hint = hint; isSingleLine = true; filters = arrayOf(android.text.InputFilter.LengthFilter(max))
    })

    private fun accountsOn(off: Set<String>) = store.accounts.count { it.id !in off }

    private fun dayTime(t: Long): String {
        val d = java.time.Instant.ofEpochMilli(t).atZone(java.time.ZoneId.systemDefault())
        val day = when (java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.now(), d.toLocalDate()).toInt()) {
            0 -> "сегодня"; -1 -> "вчера"; 1 -> "завтра"
            else -> d.format(java.time.format.DateTimeFormatter.ofPattern("d MMM", java.util.Locale.forLanguageTag("ru")))
        }
        return "$day в " + "%d:%02d".format(d.hour, d.minute)
    }

    /** A chat of a list: its name and a time, the account, [lines] under them, and a word that acts. */
    private fun chatLine(card: LinearLayout, chat: String, time: String, account: String, tag: Pair<String, Int>?, note: String, act: Pair<String, () -> Unit>? = null) {
        if (card.childCount > 0) card.addView(View(this).apply { setBackgroundColor(ContextCompat.getColor(context, R.color.line)) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
        card.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(0, dp(12), 0, if (act == null) dp(12) else dp(2))
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(TextView(context).apply { text = chat; textSize = 15f; typeface = fontHeavy; setTextColor(ContextCompat.getColor(context, R.color.fg)) }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                if (time.isNotEmpty()) addView(mutedText(time).apply { setPadding(dp(10), dp(2), 0, 0) })
            })
            val a = store.find(account)
            addView(stateText(a?.name ?: "Удалённый аккаунт", a?.color ?: 0).apply { setPadding(0, dp(2), 0, 0) })
            if (tag != null) addView(TextView(context).apply { text = tag.first; textSize = 13f; setTextColor(tag.second); setPadding(0, dp(2), 0, 0) })
            if (note.isNotEmpty()) addView(mutedText(note, 13f).apply { setPadding(0, dp(2), 0, 0) })
            if (act != null) addView(linkText(act.first, act.second), LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        })
    }

    private fun emptyLine(card: LinearLayout, t: String) = card.addView(mutedText(t, 13f).apply { setPadding(0, dp(14), 0, dp(14)) })

    private fun journalLines(card: LinearLayout, list: List<JournalEntry>, empty: String) {
        card.removeAllViews()
        for (e in list) {
            val ink = when (e.what) {
                "plain", "ai", "repeat" -> greenInk
                "repeat_off" -> ContextCompat.getColor(this, R.color.muted)
                else -> ContextCompat.getColor(this, R.color.accentText)
            }
            chatLine(card, e.chat, dayTime(e.at), e.account, JOURNAL_TAGS[e.what].orEmpty() to ink, e.text)
        }
        if (list.isEmpty()) emptyLine(card, empty)
    }

    /** The tab «Журнал» of either page; returns what draws it. */
    private fun journalPane(sheet: Sheet, repeat: Boolean, empty: String): () -> Unit {
        val card = sheet.card()
        val clear = linkText("Очистить журнал") {
            HvDialog(this).setTitle("Очистить журнал?").setPositiveButton("Очистить") { _, _ -> store.journal.clear(repeat); store.save(); moduleRefresh?.invoke() }
                .setNegativeButton("Отмена", null).show()
        }.apply { gravity = Gravity.CENTER }
        sheet.into.addView(clear, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))
        return {
            val list = store.journal.list.filter { it.repeat == repeat }
            journalLines(card, list, empty)
            clear.visibility = if (list.isEmpty()) View.GONE else View.VISIBLE
        }
    }

    private fun autoPage(tab: Int = 0, kind: Int = autoKind) {
        val nc = store.night
        val ac = store.ai
        val sheet = Sheet()
        val panes = sheet.page("Автоответы", listOf("Настройки", "Чаты", "Журнал"), tab)
        var show: () -> Unit = {}
        val muted = ContextCompat.getColor(this, R.color.muted)
        val warn = ContextCompat.getColor(this, R.color.accentText)
        autoKind = if (kind in 0..1) kind else if (ac.enabled && !nc.enabled) 1 else 0

        // «Настройки»
        sheet.into = panes[0]
        val c0 = sheet.card().apply { setPadding(dp(16), dp(14), dp(16), dp(14)) }
        val plain = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val smart = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val kinds = segmented(listOf("Обычные", "ИИ"), autoKind) {
            autoKind = it
            plain.visibility = if (it == 0) View.VISIBLE else View.GONE; smart.visibility = if (it == 1) View.VISIBLE else View.GONE
            show()
        }
        c0.addView(kinds, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))
        val kindNote = mutedText("", 13f).apply { setPadding(0, dp(10), 0, 0) }
        c0.addView(kindNote)
        panes[0].addView(plain, wide()); panes[0].addView(smart, wide())
        plain.visibility = if (autoKind == 0) View.VISIBLE else View.GONE; smart.visibility = if (autoKind == 1) View.VISIBLE else View.GONE

        // «Обычные»
        sheet.into = plain
        val c1 = sheet.card()
        val nightSw = sheet.toggle(c1, 0, "Включить автоответ", "", nc.enabled)
        val nightSum = ((nightSw.parent as LinearLayout).getChildAt(0) as LinearLayout).getChildAt(1) as TextView
        c1.addView(sheet.fieldLabel("Что ответить клиенту").apply { setPadding(0, dp(6), 0, dp(8)) })
        val textF = areaField(nc.text.takeIf { it != NIGHT_TEXT && it != DAY_TEXT && it.isNotBlank() } ?: nightDefault(nc), "", 3, 1000)
        c1.addView(textF, wide())
        val textHelp = mutedText("").apply { setPadding(0, dp(8), 0, dp(14)) }
        c1.addView(textHelp)
        sheet.section("Когда отвечать")
        val c2 = sheet.card().apply { setPadding(dp(16), dp(14), dp(16), dp(2)) }
        fun always() = nc.from == nc.to
        var lastHours = if (always()) "19:00" to "09:00" else nc.from to nc.to
        lateinit var hours: View
        fun hoursSet() {
            // the same time twice means the whole day: the other choice says so
            if (always()) { store.save(); sheet.dismiss(); autoPage() } else { lastHours = nc.from to nc.to; store.save(); show() }
        }
        c2.addView(segmented(listOf("По времени", "Круглосуточно"), if (always()) 1 else 0) {
            val was = nightDefault(nc)
            if (it == 1) { nc.from = "00:00"; nc.to = "00:00" } else { nc.from = lastHours.first; nc.to = lastHours.second }
            if (textF.text.isBlank() || textF.text.toString().trim() == was) textF.setText(nightDefault(nc))
            setShown(hours, it == 0); store.save(); show()
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)))
        hours = quietTimes(sheet, { if (always()) lastHours.first else nc.from }, { nc.from = it; hoursSet() }, { if (always()) lastHours.second else nc.to }, { nc.to = it; hoursSet() })
            .apply { visibility = if (always()) View.GONE else View.VISIBLE; setPadding(0, dp(12), 0, 0) }
        c2.addView(hours)
        fun away(v: Int) = if (v == 0) "отвечать всегда" else if (v == 60) "1 ч" else "$v мин"
        sheet.row(c2, 0, "Отвечать, если меня нет", "Сколько времени Hivo Space не открыт на экране.", null)
        c2.addView(pickField("Отвечать, если меня нет", NIGHT_AWAY.map(::away), NIGHT_AWAY.indexOf(nc.awayMin)) { nc.awayMin = NIGHT_AWAY[it]; store.save(); show() }, wide(bottom = 14))
        sheet.section("В каких аккаунтах")
        val enableNight: (Boolean) -> Unit = { on: Boolean -> nc.enabled = on; if (on && accountsOn(nc.off) == 0) nc.off.clear() }
        val nightAcc = ModuleAccounts(sheet, sheet.card(), nc.off, { nc.enabled }, enableNight,
            { if (aiCovers(ac, it, store.aiKey.isNotEmpty())) "здесь отвечает ИИ" to greenInk else "включён" to greenInk }, nc.texts) { show(); render() }
        sheet.section("Кому ответил")
        val answered = sheet.card()

        // «ИИ»
        sheet.into = smart
        val a1 = sheet.card()
        val aiSw = sheet.toggle(a1, 0, "Включить ответы ИИ", "", ac.enabled)
        val aiSum = ((aiSw.parent as LinearLayout).getChildAt(0) as LinearLayout).getChildAt(1) as TextView
        a1.addView(mutedText("Отвечает людям, которые сами написали вам в личный чат, по вашей базе знаний. Если не знает ответа или человек просит живого специалиста, один раз пишет текст передачи и замолкает в этом чате на 12 часов.", 13f).apply { setPadding(0, 0, 0, dp(14)) })
        sheet.section("Аккаунты")
        val enableAi: (Boolean) -> Unit = { on: Boolean -> ac.enabled = on; if (on && accountsOn(ac.off) == 0) ac.off.clear() }
        val hasKey = { store.aiKey.isNotEmpty() || Ai.Provider.of(ac.provider)?.keyless == true }
        val aiAcc = ModuleAccounts(sheet, sheet.card(), ac.off, { ac.enabled }, enableAi,
            { if (!hasKey()) "нет ключа" to ContextCompat.getColor(this, R.color.accent) else "отвечает · сегодня ${store.aiSentToday(it)} из ${ac.dailyLimit}" to greenInk }) { show(); render() }
        sheet.section("Сервис ИИ")
        val a2 = sheet.card().apply { setPadding(dp(16), dp(14), dp(16), dp(14)) }
        a2.addView(sheet.fieldLabel("Ключ API"))
        val keyF = lineField("", "", 400).apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD; typeface = ResourcesCompat.getFont(context, R.font.nunito) }
        a2.addView(keyF, wide())
        a2.addView(sheet.fieldLabel("Сервис").apply { setPadding(0, dp(14), 0, dp(8)) })
        val provBox = FrameLayout(this)
        a2.addView(provBox, wide())
        val baseF = lineField(ac.baseUrl, "Адрес сервера, например http://192.168.1.5:11434/v1", 300)
        a2.addView(baseF, wide(8))
        a2.addView(sheet.fieldLabel("Модель").apply { setPadding(0, dp(14), 0, dp(8)) })
        if (ac.model.isBlank()) ac.model = Ai.Provider.of(ac.provider)?.defaultModel.orEmpty()
        val modelF = lineField(ac.model, "Название модели", 200)
        a2.addView(modelF, wide())
        val aiStatus = mutedText(if (aiProblem.isNotEmpty()) "В последний раз ИИ не ответил: $aiProblem" else "", 13f).apply { if (aiProblem.isNotEmpty()) setTextColor(warn) }
        fun syncKey() { keyF.hint = if (store.aiKey.isNotEmpty()) "Ключ сохранён, можно заменить" else Ai.Provider.of(ac.provider)?.keyHint.orEmpty(); setShown(baseF, Ai.Provider.of(ac.provider)?.ownBase == true) }
        fun syncProv() {
            val list = Ai.Provider.entries
            provBox.removeAllViews()
            provBox.addView(pickField("Сервис", list.map { it.title }, list.indexOfFirst { it.id == ac.provider }) { i ->
                // the model of the old service means nothing to the new one
                val old = Ai.Provider.of(ac.provider)?.defaultModel
                ac.provider = list[i].id
                if (ac.model.isBlank() || ac.model == old) { ac.model = list[i].defaultModel; modelF.setText(ac.model) }
                syncKey(); store.save(); show()
            })
        }
        syncProv(); syncKey()
        fun saveKey() {
            val k = keyF.text.toString().trim()
            if (k.isEmpty()) return
            store.aiKey = runCatching { Secret.seal(k) }.getOrDefault("")
            keyF.setText("")
            // a pasted key tells which service it is from
            Ai.detect(k).firstOrNull()?.let {
                if (it.id != ac.provider) {
                    val old = Ai.Provider.of(ac.provider)?.defaultModel
                    ac.provider = it.id
                    if (ac.model.isBlank() || ac.model == old) { ac.model = it.defaultModel; modelF.setText(ac.model) }
                    syncProv()
                }
            }
            syncKey(); store.save(); show()
        }
        a2.addView(sheet.smallButton("Проверить") {
            saveKey()
            val provider = Ai.Provider.of(ac.provider) ?: return@smallButton
            val key = aiKeyPlain(); val base = ac.baseUrl
            aiStatus.text = "Проверяю…"; aiStatus.setTextColor(muted)
            aiPool.execute {
                val r = runCatching { AiNet.listModels(provider, base, key) }
                bcHandler.post {
                    if (isDestroyed) return@post
                    r.onSuccess { models ->
                        if (models.isEmpty()) { aiStatus.text = "Ключ подошёл, но список моделей пуст: впишите модель сами"; return@onSuccess }
                        aiStatus.text = "Ключ подошёл, моделей: ${models.size}"; aiProblem = ""
                        val ids = models.map { m -> m.id + (if (m.recommended) " ★" else "") + (if (m.free) " · бесплатно" else "") }
                        HvDialog(this).setTitle("Модель").setItems(ids.toTypedArray()) { _, i -> modelF.setText(models[i].id) }.show()
                    }.onFailure { e -> aiStatus.text = Ai.explain(e.message ?: "Ошибка") }
                }
            }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(8) })
        a2.addView(aiStatus)
        sheet.section("Что и как отвечать")
        val a3 = sheet.card().apply { setPadding(dp(16), dp(14), dp(16), dp(14)) }
        fun area(title: String, v: String, hint: String, lines: Int, max: Int, first: Boolean = false, set: (String) -> Unit) {
            a3.addView(sheet.fieldLabel(title).apply { if (!first) setPadding(0, dp(14), 0, dp(8)) })
            a3.addView(areaField(v, hint, lines, max).also { f -> onTyped(f) { set(it.trim()) } }, wide())
        }
        area("Персона и инструкции", ac.persona, "Ты Анна, помощник магазина «Сад и дом». Отвечай дружелюбно, на «вы».", 3, 4000, true) { ac.persona = it }
        area("База знаний", ac.knowledge, "Часы работы: пн–сб 9:00–20:00.\nДоставка по городу — 300 ₽, бесплатно от 5000 ₽.", 4, 20000) { ac.knowledge = it }
        area("Текст при передаче человеку", ac.handoffText, Ai.HANDOFF_TEXT, 2, 1000) { ac.handoffText = it.ifEmpty { Ai.HANDOFF_TEXT } }
        sheet.section("Пауза и лимит")
        val a4 = sheet.card()
        sheet.row(a4, 0, "Пауза перед ответом", "Ждёт, не допишет ли человек ещё сообщение.", null)
        a4.addView(pickField("Пауза перед ответом", AI_PAUSES.map { "$it с" }, AI_PAUSES.indexOf(ac.pauseS)) { ac.pauseS = AI_PAUSES[it]; store.save() }, wide(bottom = 14))
        val limF = numberField(ac.dailyLimit).apply { filters = arrayOf(android.text.InputFilter.LengthFilter(4)) }
        onTyped(limF) { v -> v.toIntOrNull()?.let { ac.dailyLimit = it.coerceIn(1, 1000) } }
        sheet.row(a4, 0, "Ответов в сутки на аккаунт", "Дальше бот молчит до следующих суток.", limF)
        limF.layoutParams = limF.layoutParams.apply { width = dp(76) }
        sheet.row(a4, 0, "Отвечать, если меня нет", "Сколько времени Hivo Space не открыт на экране.", null)
        a4.addView(pickField("Отвечать, если меня нет", AI_AWAY.map(::away), AI_AWAY.indexOf(ac.awayMin)) { ac.awayMin = AI_AWAY[it]; store.save() }, wide(bottom = 14))
        smart.addView(mutedText("Ключ хранится зашифрованным только на этом телефоне. Ответы идут в пределах дневного и часового лимита рассылки.").apply { setPadding(dp(4), 0, dp(4), dp(10)) })
        sheet.into = panes[0]
        sheet.card().addView(mutedText("Важно: автоответ работает, пока Hivo Space запущен. Чтобы Android не закрыл его, оставьте включённым «Работать в фоне» в настройках.", 13f).apply { setPadding(0, dp(12), 0, dp(12)) })

        // «Чаты»
        sheet.into = panes[1]
        sheet.section("Бот молчит")
        val quiet = sheet.card()
        sheet.section("Бот отвечает")
        val talks = sheet.card()
        // «Журнал»
        sheet.into = panes[2]
        val drawLog = journalPane(sheet, false, "Пока пусто: здесь появятся ответы бота, передачи человеку и готовые тексты.")

        fun lists() {
            val now = System.currentTimeMillis()
            val log = store.journal.list.filter { !it.repeat }
            journalLines(answered, log.filter { it.what == "plain" }.take(8), "Пока никому: здесь появятся последние ответы.")
            val held = store.aiHandoff.filter { now - it.value < AI_HANDOFF_MS }
            quiet.removeAllViews(); talks.removeAllViews()
            for ((k, t) in held) chatLine(quiet, k.substringAfter('|'), "", k.substringBefore('|'), null,
                if (t >= AI_STOPPED) "остановлен вами" else "передан человеку до " + dayTime(t + AI_HANDOFF_MS).substringAfter(" в "),
                "Вернуть боту" to { store.aiHandoff.remove(k); store.save(); lists() })
            if (held.isEmpty()) emptyLine(quiet, "Таких чатов нет.")
            val live = log.filter { it.what == "ai" && now - it.at < 86_400_000L && "${it.account}|${it.chat}" !in held }.distinctBy { "${it.account}|${it.chat}" }
            for (e in live) chatLine(talks, e.chat, "", e.account, null, "последний ответ " + dayTime(e.at),
                "Не отвечать" to { store.aiHandoff["${e.account}|${e.chat}"] = AI_STOPPED; store.save(); lists() })
            if (live.isEmpty()) emptyLine(talks, "За сутки бот никому не отвечал.")
            drawLog()
            sheet.tab(1, if (held.isEmpty()) "Чаты" else "Чаты · ${held.size}")
        }
        fun textSays() {
            val typed = textF.text.toString()
            val odd = always() && ("{до}" in typed || "{с}" in typed)
            textHelp.setTextColor(if (odd) warn else muted)
            textHelp.text = if (odd) "Ответ круглосуточный, поэтому времени в нём нет: уберите из текста {до} и {с}."
                else (if (always()) "" else "{до} и {с} заменятся на время. ") + "Так увидит клиент: «${nightText(nc, "", typed)}»"
        }
        var painting = false
        show = {
            painting = true
            nightSw.isChecked = nc.enabled; aiSw.isChecked = ac.enabled
            painting = false
            val names = (kinds.getChildAt(1) as LinearLayout)
            (names.getChildAt(0) as TextView).text = if (nc.enabled) "Обычные · вкл" else "Обычные"
            (names.getChildAt(1) as TextView).text = if (ac.enabled) "ИИ · вкл" else "ИИ"
            kindNote.text = when {
                nc.enabled && ac.enabled -> "Включены оба: там, где включён ИИ, отвечает он, в остальных аккаунтах уходит готовый текст."
                autoKind == 0 -> "Клиенту, который написал вам в личный чат, уходит ваш готовый текст, один раз за ночь или за сутки. Без ИИ и без ключа."
                else -> "ИИ сам отвечает на вопросы клиентов по вашей базе знаний. Нужен ключ сервиса ИИ."
            }
            nightSum.text = when {
                !nc.enabled -> "Выключен"
                accountsOn(nc.off) == 0 -> "Включён, но не выбран ни один аккаунт"
                else -> (if (always()) "Круглосуточно" else "С ${nc.from} до ${nc.to}") + if (nc.awayMin > 0) ", когда вас нет ${away(nc.awayMin)}" else ""
            }
            textSays()
            aiSum.text = when {
                !ac.enabled -> "Выключены: никто не получает ответов от ИИ"
                !hasKey() -> "Включены, но нет ключа: вставьте его в «Сервис ИИ»"
                accountsOn(ac.off) == 0 -> "Включены, но не выбран ни один аккаунт"
                else -> "Включены, аккаунтов: ${accountsOn(ac.off)}"
            }
            nightAcc.draw(); aiAcc.draw()
        }
        nightSw.setOnCheckedChangeListener { _, on -> if (!painting) { enableNight(on); store.save(); show(); render() } }
        aiSw.setOnCheckedChangeListener { _, on -> if (!painting) { enableAi(on); store.save(); show(); render() } }
        onTyped(textF) { nc.text = it.trim().ifEmpty { NIGHT_TEXT }; textSays() }
        onTyped(baseF) { ac.baseUrl = it.trim() }
        onTyped(modelF) { ac.model = it.trim() }
        keyF.setOnFocusChangeListener { _, has -> keyF.background = fieldBg(has); if (!has) saveKey() }
        show(); lists()
        val refresh = { show(); lists() }
        moduleRefresh = refresh
        sheet.dialog.setOnDismissListener {
            if (moduleRefresh === refresh) moduleRefresh = null
            saveKey(); store.save(); render()
        }
        sheet.show()
    }

    private fun repeatPage(tab: Int = 0) {
        val rc = store.repeat
        val sheet = Sheet()
        val panes = sheet.page("Автоповтор", listOf("Настройки", "Ждут повтора", "Журнал"), tab)
        val spans = mapOf(12 to "через 12 ч", 24 to "через сутки", 36 to "через 36 ч", 48 to "через 2 суток", 72 to "через 3 суток")
        var show: () -> Unit = {}
        sheet.into = panes[0]
        val c1 = sheet.card()
        val sw = sheet.toggle(c1, 0, "Включить автоповтор", "", rc.enabled)
        val sum = ((sw.parent as LinearLayout).getChildAt(0) as LinearLayout).getChildAt(1) as TextView
        c1.addView(mutedText("Клиент не ответил на ваше сообщение? Через заданное время Hivo Space один раз отправит в этот чат сообщение ещё раз. Если клиент ответил или вы написали ему сами, повтор отменяется.", 13f).apply { setPadding(0, 0, 0, dp(14)) })
        sheet.section("Аккаунты")
        val enable: (Boolean) -> Unit = { on ->
            if (on && !rc.enabled) rc.enabledAt = System.currentTimeMillis()
            rc.enabled = on; if (on && accountsOn(rc.off) == 0) rc.off.clear()
        }
        val accs = ModuleAccounts(sheet, sheet.card(), rc.off, { rc.enabled }, enable, { id ->
            val w = store.repeatBook.waiting.values.count { it.account == id }
            (if (w > 0) "ждут повтора: $w" else "ждёт новых сообщений") to greenInk
        }) { show(); render() }
        sheet.section("Когда и что отправлять")
        val c2 = sheet.card()
        sheet.row(c2, 0, "Повторить, если нет ответа", null, null)
        c2.addView(pickField("Повторить, если нет ответа", REPEAT_AFTER.map { spans[it] ?: "через $it ч" }, REPEAT_AFTER.indexOf(rc.afterH)) { rc.afterH = REPEAT_AFTER[it]; store.save(); moduleRefresh?.invoke() }, wide(bottom = 14))
        sheet.row(c2, 0, "Что отправить", null, null)
        val textF = areaField(rc.text, "Текст напоминания", 2, 1000).apply { visibility = if (rc.what == "own") View.VISIBLE else View.GONE; contentDescription = "Текст напоминания" }
        c2.addView(pickField("Что отправить", listOf("то же сообщение", "свой текст"), if (rc.what == "own") 1 else 0) { rc.what = if (it == 1) "own" else "same"; store.save(); setShown(textF, it == 1) }, wide(bottom = 14))
        c2.addView(textF, wide(bottom = 14))
        onTyped(textF) { rc.text = it.trim().ifEmpty { REPEAT_TEXT } }
        sheet.toggle(c2, 0, "Не отправлять ночью", "Если время повтора выпало на 21:00–09:00, повтор уйдёт в 09:00.", rc.night).setOnCheckedChangeListener { _, on -> rc.night = on; store.save() }
        val limF = numberField(rc.dailyLimit)
        onTyped(limF) { v -> v.toIntOrNull()?.let { rc.dailyLimit = it.coerceIn(1, 150) } }
        sheet.row(c2, 0, "Повторов в сутки на аккаунт", "Остальные ждут следующих суток.", limF)
        limF.layoutParams = limF.layoutParams.apply { width = dp(76) }
        sheet.section("Как это работает")
        val c3 = sheet.card()
        emptyLine(c3, "Повтор только один на чат. Считаются первые сообщения: из «Рассылки» и те, что вы сами написали в личный чат, где клиент ещё не писал. Только отправленные после включения автоповтора.")
        emptyLine(c3, "Важно: повтор уходит, пока Hivo Space запущен. Чтобы Android не закрыл его, оставьте включённым «Работать в фоне» в настройках.")

        sheet.into = panes[1]
        panes[1].addView(mutedText("Чаты, где клиент пока не ответил на ваше сообщение.", 13f).apply { setPadding(dp(4), dp(4), dp(4), dp(10)) })
        val waits = sheet.card()
        sheet.into = panes[2]
        val drawLog = journalPane(sheet, true, "Пока пусто: здесь появятся отправленные и отменённые повторы.")

        var painting = false
        show = {
            painting = true; sw.isChecked = rc.enabled; painting = false
            sum.text = when {
                !rc.enabled -> "Выключен: повторы никому не отправляются"
                accountsOn(rc.off) == 0 -> "Включён, но не выбран ни один аккаунт"
                else -> "Повтор ${spans[rc.afterH]}, если клиент не ответил"
            }
            accs.draw()
        }
        sw.setOnCheckedChangeListener { _, on -> if (!painting) { enable(on); store.save(); show(); render() } }
        val refresh = {
            show()
            val list = store.repeatBook.waiting.values.sortedBy { it.at }
            waits.removeAllViews()
            for (t in list) chatLine(waits, t.chat, dayTime(t.at + rc.afterH * 3_600_000L), t.account, null, "Вы, ${dayTime(t.at)}: ${t.text.take(160)}",
                "Не повторять" to { store.repeatBook.finish(t.account, t.chat); journal("repeat_off", t.account, t.chat, "Отменили вы") })
            if (list.isEmpty()) emptyLine(waits, "Сейчас никто не ждёт повтора.")
            sheet.tab(1, if (list.isEmpty()) "Ждут повтора" else "Ждут · ${list.size}")
            drawLog()
        }
        refresh()
        moduleRefresh = refresh
        sheet.dialog.setOnDismissListener {
            if (moduleRefresh === refresh) moduleRefresh = null
            store.save(); render()
        }
        sheet.show()
    }

    /** «Рассылка» from «Функции» or the settings: the run's progress card lives over «Все чаты», so the list opens under the sheet. */
    private fun openBroadcast() {
        if (!listOpen || feedTab != "all") { feedTab = "all"; if (listOpen) { listShown.clear(); fillList(); render() } else openList() }
        broadcastDialog()
    }

    /** «Аккаунты» of the settings: every account with its menu, and «Добавить аккаунт». */
    private fun drawSettingsAccounts(sheet: Sheet, card: LinearLayout) {
        card.removeAllViews()
        for (a in store.accounts) {
            val up = views.containsKey(a.id) && a.id !in patrolVisits
            val sub = listOf(if (up) "загружен" else "спит", if (a.gemName.isEmpty()) "" else "В Gem Space: ${a.gemName}",
                a.phoneText().ifEmpty { "Откройте, чтобы увидеть номер" }).filter { it.isNotEmpty() }.joinToString("\n")
            val r = sheet.row(card, accountFace(a), a.name, sub, sheet.chevron())
            r.setOnClickListener { accountMenu(r, a) }
            pressable(r, R_MD)
        }
        val add = sheet.row(card, R.drawable.ic_add, "Добавить аккаунт", null, null)
        add.setOnClickListener { editAccount(null) }
        pressable(add, R_MD)
    }

    /** «Прокси»: one for the whole app (Proxy.kt); the saved password never comes back to the field. */
    private fun proxyCard(sheet: Sheet) {
        val card = sheet.card()
        val row = sheet.row(card, R.drawable.ic_shield, "Прокси для всех аккаунтов", proxy.note(), null)
        val state = (row.getChildAt(1) as LinearLayout).getChildAt(1) as TextView
        val field = styleField(EditText(this).apply {
            hint = "socks5://логин:пароль@1.2.3.4:1080"; isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            contentDescription = "Адрес прокси"
        })
        card.addView(field, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        lateinit var off: TextView
        fun sync() { state.text = proxy.note(); setShown(off, proxy.spec != null) }
        var busy = false
        fun set(text: String, force: Boolean) {
            if (busy || demo) return
            busy = true
            if (text.isNotEmpty() && !force) state.text = "Проверяю прокси…"
            // the proxy is tried over the net first: off the main thread
            kotlin.concurrent.thread(isDaemon = true, name = "proxy-check") {
                val err = proxy.set(text, force)
                bcHandler.post {
                    busy = false
                    if (isDestroyed) return@post
                    if (err == null) {
                        field.setText("")
                        applyProxy { sync() }
                        Toast.makeText(this, if (text.isEmpty()) "Прокси выключен" else "Прокси сохранён: аккаунты перезагружаются через него", Toast.LENGTH_LONG).show()
                    } else if (err.startsWith(Proxy.UNREACHABLE)) {
                        // the address is fine, the proxy just does not reach Gem Space now: the user may keep it anyway
                        HvDialog(this).setTitle("Сохранить прокси всё равно?").setMessage("$err. Пока прокси не заработает, Gem Space не загрузится.")
                            .setPositiveButton("Сохранить") { _, _ -> set(text, true) }.setNegativeButton("Отмена", null).show()
                    } else Toast.makeText(this, err, Toast.LENGTH_LONG).show()
                    sync()
                }
            }
        }
        val btns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(8), 0, dp(6)) }
        btns.addView(sheet.smallButton("Сохранить") { field.text.toString().trim().let { if (it.isNotEmpty()) set(it, false) } },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(8) })
        off = sheet.smallButton("Выключить") { set("", false) }.apply { visibility = if (proxy.spec != null) View.VISIBLE else View.GONE }
        btns.addView(off)
        card.addView(btns)
        card.addView(TextView(this).apply {
            text = "HTTP и SOCKS5, с логином и без. На Android прокси один на всё приложение. Если он не отвечает, Gem Space не загрузится: напрямую аккаунты не выходят."
            textSize = 12f; setTextColor(ContextCompat.getColor(context, R.color.muted)); setPadding(0, 0, 0, dp(14))
        })
    }

    /** A full-screen sheet in the welcome screen's look: hero on top, cards of rows, big buttons. Children rise one after another. */
    private inner class Sheet {
        val dialog = androidx.appcompat.app.AppCompatDialog(this@MainActivity, R.style.Theme_Gemspace_Sheet)
        val col = LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(28))
        }
        /** where the next section, card or button goes: [col], or a tab of [page] */
        var into: LinearLayout = col
        private val bar = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; visibility = View.GONE }
        private var tabs: FrameLayout? = null
        private val fg = ContextCompat.getColor(this@MainActivity, R.color.fg)
        private val muted = ContextCompat.getColor(this@MainActivity, R.color.muted)
        private val accent = ContextCompat.getColor(this@MainActivity, R.color.accent)
        private val cardColor = ContextCompat.getColor(this@MainActivity, R.color.card)
        private val line = ContextCompat.getColor(this@MainActivity, R.color.line)
        private val page = ContextCompat.getColor(this@MainActivity, R.color.page)

        /** Buttons that stay under the scrolling content (primary/ghost with sticky = true); hidden while empty. */
        lateinit var scroll: ScrollView

        val foot = LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), 0, dp(20), dp(8))
            setBackgroundColor(page)
            visibility = View.GONE
        }

        init {
            // the close button is the first row of the content, so it scrolls away with the hero
            // instead of lying over the cards
            col.addView(FrameLayout(this@MainActivity).apply {
                addView(ImageView(this@MainActivity).apply {
                    setImageResource(R.drawable.ic_close); setColorFilter(muted)
                    contentDescription = "Закрыть"
                    setPadding(dp(12), dp(12), dp(12), dp(12))
                    setOnClickListener { dismiss() }
                    pressable(this, R_PILL)
                }, FrameLayout.LayoutParams(dp(48), dp(48), Gravity.END or Gravity.TOP))
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { marginEnd = -dp(14) })
            val root = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL }
            scroll = ScrollView(this@MainActivity).apply { isFillViewport = true; addView(col) }
            root.addView(bar)
            root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            // a hairline over the sticky footer while content still scrolls under it, so the list reads as
            // scrolling on rather than cut off; INVISIBLE (not GONE) keeps the layout still
            val footLine = View(this@MainActivity).apply { setBackgroundColor(line); visibility = View.INVISIBLE }
            root.addView(footLine, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
            root.addView(foot, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            fun syncLine() {
                val v = if (foot.visibility == View.VISIBLE && scroll.canScrollVertically(1)) View.VISIBLE else View.INVISIBLE
                if (footLine.visibility != v) footLine.visibility = v
            }
            scroll.setOnScrollChangeListener { _, _, _, _, _ -> syncLine() }
            scroll.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> syncLine() }
            ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
                val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
                v.setPadding(b.left, b.top, b.right, b.bottom); insets
            }
            dialog.setContentView(root)
            dialog.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            paintBars(dialog.window, page)
        }

        /** A page of the capsule, as in the whole family: the title, the close button and the tabs stay on top, one
         *  column per tab scrolls under them. [hex]: the family's honey hexagon before the title (the settings). */
        fun page(title: String, names: List<String>, at: Int, hex: Boolean = false): List<LinearLayout> {
            val row = col.getChildAt(0) as FrameLayout
            col.removeView(row)
            col.setPadding(dp(20), dp(4), dp(20), dp(28))
            row.addView(LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                if (hex) addView(ImageView(this@MainActivity).apply { setImageResource(R.drawable.ic_hex); importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO },
                    LinearLayout.LayoutParams(dp(22), dp(22)).apply { marginEnd = dp(10) })
                addView(TextView(this@MainActivity).apply { text = title; textSize = 24f; typeface = fontHeavy; setTextColor(fg); ViewCompat.setAccessibilityHeading(this, true) })
            }, FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(48), Gravity.START or Gravity.CENTER_VERTICAL))
            bar.visibility = View.VISIBLE
            bar.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { marginStart = dp(20); marginEnd = dp(6); topMargin = dp(8); bottomMargin = dp(6) })
            val panes = List(maxOf(1, names.size)) { i ->
                LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; visibility = if (i == at) View.VISIBLE else View.GONE }
                    .also { col.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)) }
            }
            if (names.isNotEmpty()) {
                val t = this@MainActivity.segmented(names, at) { n ->
                    panes.forEachIndexed { i, p -> p.visibility = if (i == n) View.VISIBLE else View.GONE }
                    scroll.scrollTo(0, 0)
                    panes[n].alpha = 0f; panes[n].translationY = dp(8).toFloat()
                    panes[n].animate().alpha(1f).translationY(0f).setDuration(200).setInterpolator(EASE_STANDARD).start()
                }
                tabs = t
                bar.addView(t, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { marginStart = dp(20); marginEnd = dp(20); bottomMargin = dp(10) })
            }
            bar.addView(View(this@MainActivity).apply { setBackgroundColor(line) }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
            // a single column: what opens a section of it (show(from)) looks for the section in the scrolling column itself
            if (panes.size == 1) { col.removeView(panes[0]); into = col; return listOf(col) }
            into = panes[0]
            return panes
        }

        /** The words of a tab, with its count. */
        fun tab(i: Int, name: String) { ((tabs?.getChildAt(1) as? LinearLayout)?.getChildAt(i) as? TextView)?.text = name }

        fun chevron() = ImageView(this@MainActivity).apply {
            setImageResource(R.drawable.ic_down); setColorFilter(muted); rotation = -90f; layoutParams = LinearLayout.LayoutParams(dp(20), dp(20))
        }

        /** The hero's 72dp tile: round for an account (as in the strip), a rounded square for an icon. */
        fun avatar(color: Int, text: String, round: Boolean = false) = TextView(this@MainActivity).apply {
            this.text = text; textSize = 24f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(inkOn(color))
            background = GradientDrawable().apply { if (round) shape = GradientDrawable.OVAL else cornerRadius = dp(22).toFloat(); setColor(color) }
        }

        fun hero(icon: View, title: String, sub: String) {
            val box = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL; setPadding(0, 0, 0, dp(14))
            }
            box.addView(icon, LinearLayout.LayoutParams(dp(72), dp(72)))
            icon.scaleX = 0.6f; icon.scaleY = 0.6f
            icon.animate().scaleX(1f).scaleY(1f).setDuration(300).setInterpolator(EASE_SPATIAL).start()
            box.addView(TextView(this@MainActivity).apply {
                text = title; textSize = 24f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(fg); setPadding(0, dp(16), 0, 0)
            })
            box.addView(TextView(this@MainActivity).apply {
                text = sub; textSize = 14f; typeface = fontBold; gravity = Gravity.CENTER; setTextColor(muted); setPadding(dp(8), dp(6), dp(8), 0)
            })
            col.addView(box)
        }

        fun section(t: String): TextView = label(t).apply { setPadding(dp(4), dp(14), 0, dp(8)) }.also { into.addView(it) }

        fun label(t: String) = TextView(this@MainActivity).apply {
            text = t.uppercase(); textSize = 12f; typeface = fontHeavy; letterSpacing = 0.04f; setTextColor(muted); setPadding(0, 0, 0, dp(8))
        }

        /** A field's label inside a card: sentence case, so it does not stack a second caps overline under section(). */
        fun fieldLabel(t: String) = TextView(this@MainActivity).apply {
            text = t; textSize = 14f; typeface = fontHeavy; setTextColor(fg); setPadding(0, 0, 0, dp(8))
        }

        fun card(): LinearLayout = LinearLayout(this@MainActivity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(2), dp(16), dp(2))
            background = GradientDrawable().apply { cornerRadius = dp(R_LG).toFloat(); setColor(cardColor); setStroke(dp(1), line) }
        }.also { into.addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }) }

        fun field(focused: Boolean) = fieldBg(focused)

        /** A row of a card: icon tile, title and subtitle, and an optional control at the end. A row without one
         *  passes null: a bare View there would take all the width and squeeze the text to one letter a line. */
        fun row(card: LinearLayout, icon: Int, title: String, sub: String?, trailing: View?): LinearLayout =
            row(card, if (icon == 0) null else iconTile(icon), title, sub, trailing)

        fun row(card: LinearLayout, face: View?, title: String, sub: String?, trailing: View?): LinearLayout {
            if (card.childCount > 0) card.addView(View(this@MainActivity).apply { setBackgroundColor(line) },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)))
            val r = LinearLayout(this@MainActivity).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(12), 0, dp(12))
            }
            if (face != null) r.addView(face, LinearLayout.LayoutParams(dp(36), dp(36)))
            val txt = LinearLayout(this@MainActivity).apply { orientation = LinearLayout.VERTICAL; setPadding(if (face != null) dp(12) else 0, 0, dp(12), 0) }
            txt.addView(TextView(this@MainActivity).apply { text = title; textSize = 15f; typeface = fontHeavy; setTextColor(fg) })
            if (sub != null) txt.addView(TextView(this@MainActivity).apply { text = sub; textSize = 13f; setTextColor(muted) })
            r.addView(txt, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            if (trailing != null) r.addView(trailing)
            card.addView(r)
            return r
        }

        fun toggle(card: LinearLayout, icon: Int, title: String, sub: String?, on: Boolean): androidx.appcompat.widget.SwitchCompat {
            val sw = switchOf(on)
            row(card, icon, title, sub, sw).setOnClickListener { sw.toggle() }
            return sw
        }

        fun switchOf(on: Boolean) = androidx.appcompat.widget.SwitchCompat(this@MainActivity).apply {
                // the thumb sits inside a filled 56x28 track (not the old overhanging disc), so on the white
                // card the control is outlined by its track in both states. The 20dp disc is a layer inset 4dp
                // in a clear 28dp oval: an InsetDrawable reports its inset as padding, which SwitchCompat takes
                // off the track (a 36x20 track with the disc flush to its end); a LayerDrawable's padding is 0
                thumbDrawable = android.graphics.drawable.LayerDrawable(arrayOf<android.graphics.drawable.Drawable>(
                    GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.TRANSPARENT); setSize(dp(28), dp(28)) },
                    GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.WHITE); setSize(dp(20), dp(20)) }
                )).apply { setLayerInset(1, dp(4), dp(4), dp(4), dp(4)) }
                switchMinWidth = dp(56)
                trackDrawable = GradientDrawable().apply {
                    cornerRadius = dp(14).toFloat(); setColor(Color.WHITE); setSize(dp(56), dp(28))
                }
                isChecked = on
                thumbTintList = android.content.res.ColorStateList.valueOf(Color.WHITE)
                // the default SRC_IN keeps the track's rounded shape; the off track is 3:1 on the card
                trackTintList = android.content.res.ColorStateList(
                    arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                    intArrayOf(accent, ContextCompat.getColor(this@MainActivity, R.color.switchOff)))
            }

        fun smallButton(t: String, onClick: () -> Unit) = TextView(this@MainActivity).apply {
            text = t; textSize = 14f; typeface = fontHeavy; setTextColor(fg)
            // a 48dp touch target: the visible pill is 40dp, with a 4dp clear band above and below; the padding
            // is set after the background, which would otherwise replace it with the inset
            minHeight = dp(48); gravity = Gravity.CENTER
            background = android.graphics.drawable.InsetDrawable(field(false), 0, dp(4), 0, dp(4))
            setPadding(dp(14), dp(8), dp(14), dp(8))
            setOnClickListener { onClick() }
            pressable(this, R_MD, dp(4))
        }

        fun primary(t: String, danger: Boolean = false, sticky: Boolean = false, onClick: () -> Unit): TextView {
            val b = TextView(this@MainActivity).apply {
                text = t; textSize = 16f; typeface = fontHeavy; gravity = Gravity.CENTER; setTextColor(Color.WHITE)
                background = GradientDrawable().apply { cornerRadius = dp(R_LG).toFloat(); setColor(ContextCompat.getColor(this@MainActivity, if (danger) R.color.dangerFill else R.color.accentFill)) }
                // flat like the cards: a shadow here was clipped by the column's padding into a hard grey band
                setOnClickListener { onClick() }
                pressable(this)
            }
            if (sticky) foot.visibility = View.VISIBLE
            (if (sticky) foot else col).addView(b, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(54)).apply { topMargin = dp(10) })
            return b
        }

        fun ghost(t: String, sticky: Boolean = false, onClick: () -> Unit) {
            if (sticky) foot.visibility = View.VISIBLE
            (if (sticky) foot else col).addView(TextView(this@MainActivity).apply {
                text = t; textSize = 15f; typeface = fontBold; gravity = Gravity.CENTER; setTextColor(muted)
                setOnClickListener { onClick() }
                pressable(this)
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(48)).apply { topMargin = dp(4) })
        }

        fun segmented(values: List<Int>, current: Int, onPick: (Int) -> Unit): FrameLayout =
            this@MainActivity.segmented(values.map { "$it%" }, values.indexOf(current)) { onPick(values[it]) }

        fun pop(v: View) {
            v.scaleX = 0.8f; v.scaleY = 0.8f
            v.animate().scaleX(1f).scaleY(1f).setDuration(250).setInterpolator(EASE_SPATIAL).start()
        }

        /** [from]: a section to open the sheet at (the «Автоответы» tile); rows rise one after another from it. */
        fun show(from: View? = null) {
            val first = from?.let { col.indexOfChild(it) }?.takeIf { it >= 0 } ?: 0
            for (i in 0 until col.childCount) {
                val v = col.getChildAt(i)
                v.alpha = 0f; v.translationY = dp(12).toFloat()
                v.animate().alpha(1f).translationY(0f).setStartDelay(40L * (i - first).coerceIn(0, 8)).setDuration(300)
                    .setInterpolator(EASE_STANDARD).start()
            }
            dialog.show()
            if (from != null) scroll.post { scroll.scrollTo(0, (from.top - dp(8)).coerceAtLeast(0)) }
        }

        fun dismiss() = dialog.dismiss()
    }

    // ---------- accounts ----------

    private fun switchTo(id: String) {
        if (isDestroyed) return
        // opening it is the tap that loads a page that went down again
        if (id in crashed) { crashed -= id; crashTimes.remove(id) }
        // opened during a check: from now on a normal awake account
        patrolVisits.remove(id)
        // the strip must show it; at the start the group picked before stays
        if (store.active != id) store.groups.reveal(id)
        store.active = id
        store.save()
        attention.remove(id)
        Notifier.cancel(this, id)
        val wv = views[id] ?: createWebView(id)
        if (wv != null) {
            views[id] // touch: most recently used
            wv.requestFocus()
        }
        enforceSleep()
        render()
    }

    private fun profileName(id: String) = "acc-$id"

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(id: String): WebView? {
        if (!multiProfile && store.accounts.firstOrNull()?.id != id) {
            Toast.makeText(this, "Нужен Android System WebView 128+, работает только первый аккаунт", Toast.LENGTH_LONG).show()
            return null
        }
        // the WebView provider can be missing or in the middle of an update: no page then, rather than a crash
        val wv = try {
            WebView(this)
        } catch (e: Exception) {
            Toast.makeText(this, "Android System WebView недоступен, попробуйте позже", Toast.LENGTH_LONG).show()
            return null
        }
        if (multiProfile) {
            // must happen before the WebView is used in any other way
            WebViewCompat.setProfile(wv, profileName(id))
        }
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // the pages never need this phone's files or other apps' content:// data (assets stay readable)
            allowFileAccess = false
            allowContentAccess = false
            textZoom = store.settings.uiScale
            // look like mobile Chrome: some sites refuse the WebView marker
            userAgentString = userAgentString.replace("; wv", "").replace(Regex("Version/\\S+ "), "")
        }
        cookieManagerFor(id).setAcceptThirdPartyCookies(wv, true)

        val origins = setOf("https://web.gemspace.com", "https://*.gemspace.com")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(wv, injectJs, origins)
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(wv, "GemspaceBridge", origins) { _, message, _, isMainFrame, _ ->
                if (isMainFrame) onBridgeMessage(id, message.data)
            }
        }

        wv.webViewClient = object : WebViewClient() {
            // the app-wide proxy asks for its login (Proxy.kt); anything else asking for one is refused
            override fun onReceivedHttpAuthRequest(view: WebView, handler: android.webkit.HttpAuthHandler, host: String?, realm: String?) {
                val c = proxy.credentialsFor(host)
                if (c != null) handler.proceed(c.first, c.second) else handler.cancel()
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (!request.isForMainFrame) return false
                when (url.scheme?.lowercase()) {
                    "http", "https" -> {
                        val host = url.host ?: return true
                        if (url.scheme == "https" && (host == "gemspace.com" || host.endsWith(".gemspace.com"))) return false
                    }
                    // the demo's page is an asset; a release build never shows local files
                    "file" -> return !demo
                    "about", "data", "blob", "javascript" -> return false
                    // tel:, mailto:, market: and the like would replace Gem Space with an error page
                }
                openExternal(url)
                return true
            }

            override fun onPageFinished(view: WebView, url: String?) {
                val host = url?.let { Uri.parse(it).host }.orEmpty()
                if (host == "gemspace.com" || host.endsWith(".gemspace.com")) pageReady += id
                loadingPages -= id; updateLoading()
            }

            // All WebViews of the app share one page process. When Android kills it for memory (many awake
            // accounts) or it crashes, a WebView without this handler takes the whole app down with it. Here only
            // the WebViews are lost: each one is closed, and the open account loads again.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail?): Boolean {
                pageGone(id, view)
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                // a loaded page that starts again drops the broadcast message it was sending
                if (id in pageReady) bcPageGone(id)
                pageReady -= id
                chatsSeen -= id
                // a new page has no forward running (C4)
                busy -= id
                pageStart[id] = android.os.SystemClock.elapsedRealtime()
                loadingPages += id; updateLoading()
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) view.evaluateJavascript(injectJs, null)
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView, title: String?) {
                if (demo) return
                val n = Store.unreadFromTitle(title)
                if (unread[id] != n) {
                    // everything read in Gem Space: the account's messages leave the feed. Only on a drop
                    // to zero, so a page whose title shows no count never empties the feed.
                    if (n == 0 && (unread[id] ?: 0) > 0) feed.clear(id)
                    unread[id] = n
                    render()
                }
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                return try {
                    pickFiles.launch(params.createIntent())
                    true
                } catch (e: ActivityNotFoundException) {
                    fileCallback = null
                    false
                }
            }

            override fun onPermissionRequest(request: PermissionRequest) {
                // camera and microphone only for Gem Space itself, never for a frame of another site
                val from = request.origin
                val host = from?.host.orEmpty()
                if (from?.scheme != "https" || !(host == "gemspace.com" || host.endsWith(".gemspace.com"))) { request.deny(); return }
                val need = mutableListOf<String>()
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in request.resources) need += Manifest.permission.RECORD_AUDIO
                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE in request.resources) need += Manifest.permission.CAMERA
                if (need.isEmpty()) { request.deny(); return }
                val missing = need.filter { !hasPerm(it) }
                if (missing.isEmpty()) {
                    request.grant(request.resources.filter {
                        it == PermissionRequest.RESOURCE_AUDIO_CAPTURE || it == PermissionRequest.RESOURCE_VIDEO_CAPTURE
                    }.toTypedArray())
                } else {
                    pendingPermission?.deny()
                    pendingPermission = request
                    askMedia.launch(missing.toTypedArray())
                }
            }
        }
        wv.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            download(id, url, userAgent, contentDisposition, mimeType)
        }
        // the page colour, not black, until Gem Space draws
        wv.setBackgroundColor(ContextCompat.getColor(this, R.color.page))
        // an account woken in the background stays under the open one (render() shows the open one)
        if (id != store.active) wv.visibility = View.GONE
        pages.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        views[id] = wv
        pageStart[id] = android.os.SystemClock.elapsedRealtime()
        alive.remove(id)
        if (demo) wv.loadUrl("file:///android_asset/chat.html?phone") else loadGem(wv)
        return wv
    }

    /** Opens Gem Space; while the proxy is being switched on the page waits for applyProxy(). */
    private fun loadGem(wv: WebView) {
        if (proxy.ready) wv.loadUrl(GEM_URL)
    }

    /** Puts the saved proxy (or none) in place, then every loaded account goes through it. */
    private fun applyProxy(done: () -> Unit = {}) {
        proxy.apply {
            bcHandler.post {
                if (isDestroyed) return@post
                views.toList().forEach { (id, wv) ->
                    pageStart[id] = android.os.SystemClock.elapsedRealtime()
                    if (wv.url.isNullOrEmpty() || wv.url == "about:blank") loadGem(wv) else wv.reload()
                }
                done()
            }
        }
    }

    private fun cookieManagerFor(id: String): CookieManager =
        if (multiProfile) ProfileStore.getInstance().getOrCreateProfile(profileName(id)).cookieManager else CookieManager.getInstance()

    private fun onBridgeMessage(id: String, data: String?) {
        val o = try { JSONObject(data ?: return) } catch (e: Exception) { return }
        // a sign of life for the watchdog (inject.js, every 10 s)
        if (o.optString("t") == "alive") { alive[id] = android.os.SystemClock.elapsedRealtime() to o.optBoolean("ui"); return }
        if (o.optString("t") == "chatOpen") {
            // a chat open in the page: its message field is at the bottom, where the capsule would cover it
            val open = o.optBoolean("open")
            if (open == (id in chatOpen)) return
            if (open) chatOpen += id else chatOpen -= id
            if (id == store.active) syncDock()
            return
        }
        if (o.optString("t") == "chats") {
            if (store.find(id) == null) return
            chatsSeen += id
            val arr = o.optJSONArray("chats") ?: return
            val rows = (0 until minOf(arr.length(), 80)).mapNotNull { i -> arr.optJSONObject(i)?.let { ChatRow.of(it) } }
            // «Только личные сообщения»: the page's count of unread personal chats (-1: not known)
            val p = o.optInt("personal", -1)
            if (p >= 0 && personal[id] != p) {
                personal[id] = p.coerceAtMost(1_000_000)
                if (store.find(id)?.personalOnly == true) render()
            }
            if (rows == chats[id]) return
            val before = unreadChats()
            chats[id] = rows
            refreshList()
            if (unreadChats() != before) renderDock()
            return
        }
        if (o.optString("t") == "avatar") {
            val account = store.find(id) ?: return
            // a data URL only (cleanAvatar): the picture is decoded here, never fetched past the page
            val v = cleanAvatar(o.optString("avatar"))
            if (v == account.avatar) return
            account.avatar = v
            store.save()
            render()
            return
        }
        if (o.optString("t") == "own") {
            if (store.find(id)?.setOwn(o.optString("name"), o.optString("phone")) == true) {
                store.save()
                settingsAccounts?.invoke()
            }
            return
        }
        if (o.optString("t") == "ai") { aiHelp(id, o.optString("nonce"), o.optJSONObject("job")); return }
        if (o.optString("t") == "meta") {
            if (store.find(id) == null) return
            val e = o.optJSONObject("edit") ?: return
            if (e.optBoolean("get")) { metaSent.remove(id); pushMeta(); return }
            // a forward in this page (shared/forward.js): it runs, it is over, one message went out. "warned" from a
            // page is ignored (C4): only Hivo Space's own warning dialog marks the risk as read
            if (e.has("busy")) { if (e.optBoolean("busy")) busy[id] = android.os.SystemClock.elapsedRealtime() else busy -= id }
            if (e.optBoolean("sent") || e.optBoolean("warned")) {
                if (e.optBoolean("sent")) {
                    if (busy.containsKey(id)) busy[id] = android.os.SystemClock.elapsedRealtime()
                    countSent(id)
                }
                pushMeta()
                return
            }
            if (e.has("busy")) return
            // «Автоповтор»: who has just written in a personal chat
            if (e.has("wrote")) {
                val chat = e.optString("chat").trim()
                if (chat.isEmpty() || chat.length > 80) return
                val before = store.repeatBook.waiting.size
                store.repeatBook.wrote(store.repeat, id, chat, e.optString("wrote"), e.optString("text").trim(), e.optLong("at"), System.currentTimeMillis())
                    ?.let { journal("repeat_off", id, chat, it) }
                if (store.repeatBook.waiting.size != before) { store.save(); moduleRefresh?.invoke() }
                return
            }
            meta.apply(id, e)
            saveMeta()
            return
        }
        if (o.optString("t") == "sent") {
            // the page's code for two chats of that name (C5) may come apart from its words
            val err = o.optString("error").let { if (o.optString("code") == "E_DUP" && !isDup(it)) "E_DUP: $it" else it }
            if (nightResult(o.optString("token"), o.optBoolean("ok"), err)) return
            if (aiResult(o.optString("token"), o.optBoolean("ok"), err)) return
            if (repeatResult(o.optString("token"), o.optBoolean("ok"), err)) return
            if (tplResult(o.optString("token"), o.optBoolean("ok"), err)) return
            if (numsResult(o.optString("token"), o.optBoolean("ok"), err)) return
            if (goneResult(o.optString("token"), o.optBoolean("ok"), o.optString("error"))) return
            bcResult(id, o.optString("token"), o.optBoolean("ok"), err)
            return
        }
        if (o.optString("t") != "notify") return
        val account = store.find(id) ?: return
        // «Только личные сообщения»: a message in a group or channel neither notifies nor enters the feed
        if (account.personalOnly && o.optString("kind") in setOf("group", "channel")) return
        val added = feed.push(id, o.optString("title"), o.optString("body"), o.optString("nid"), System.currentTimeMillis())
        if (!added) return
        // an answer: no repeat for this chat
        if (store.repeatBook.waiting.containsKey(repeatKey(id, o.optString("title")))) {
            store.repeatBook.answered(id, o.optString("title"))
            journal("repeat_off", id, o.optString("title"), "Клиент ответил")
        }
        if (!nightReply(id, o.optString("title"), o.optString("kind"))) aiReply(id, o.optString("title"), o.optString("kind"), o.optString("body"))
        val visible = resumed && !lock.locked && store.active == id
        if (store.active != id || lock.locked) attention += id
        render()
        refreshList()
        if (visible) return
        if (!store.groups.notifies(id, store.settings, clockMinute())) return
        val title = o.optString("title").take(120)
        val body = if (store.settings.notifyPreview) o.optString("body").take(300) else "Новое сообщение"
        Notifier.message(this, account, title, body)
    }

    /** Accounts that must stay loaded now: the open one, "Не усыплять", a forward in its page, the template or the
     *  broadcast message going into it. */
    private fun keepsAwake(id: String): Boolean {
        if (id == store.active || store.find(id)?.pinned == true || isBusy(id) || id == tplAccount || id == numsRun?.account || answering(id)) return true
        val run = bc
        return run != null && !run.done && run.items.getOrNull(run.i)?.account == id
    }

    private fun enforceSleep() {
        if (!store.settings.sleepEnabled) return
        sleepVictims(views.keys.filter { it !in patrolVisits }, store.settings.maxAwake) { keepsAwake(it) }.forEach { sleep(it) }
    }

    /** Loads an account without opening it ("Не усыплять" at start, or turned on), unless it is awake already. */
    private fun wakeHidden(id: String) {
        if (isDestroyed || views.containsKey(id) || store.find(id) == null || id in crashed || !canLoad(id)) return
        createWebView(id)
        render()
    }

    /** An old WebView (no profiles) loads the first account only. */
    private fun canLoad(id: String) = multiProfile || store.accounts.firstOrNull()?.id == id

    // ---------- «Проверять спящие»: sleeping accounts are woken in turns for a short check, like on Windows ----------

    /** accounts awake for a check now -> when it started; they still look asleep (moon on the tile) */
    private val patrolVisits = HashMap<String, Long>()
    /** when each account was last checked (or fell asleep), and its unread count then */
    private val patrolSeen = HashMap<String, Pair<Long, Int>>()
    /** checks in a row without a chat list (signed out): from 2 on, the account is checked every 30 minutes */
    private val patrolEmpty = HashMap<String, Int>()

    private val patrolTick = object : Runnable {
        override fun run() {
            if (isDestroyed) return
            patrol()
            watchdog()
            bcHandler.postDelayed(this, 5_000)
        }
    }

    private fun patrol() {
        val now = android.os.SystemClock.elapsedRealtime()
        val mi = android.app.ActivityManager.MemoryInfo()
        (getSystemService(ACTIVITY_SERVICE) as? android.app.ActivityManager)?.getMemoryInfo(mi)
        val s = store.settings
        val asleep = store.accounts.count { !views.containsKey(it.id) || it.id in patrolVisits }
        val plan = patrolPlan(s, asleep, mi.lowMemory)
        if (!netUp(this)) {
            // no network: no check starts, and one that runs out says nothing about its account (no chat list came
            // because the network is down, not because it signed out): it just goes back to sleep, uncounted
            var ended = false
            for ((id, t) in patrolVisits.toList()) {
                if (now - t < plan.visitSec * 1000L || isBusy(id) || answering(id)) continue
                patrolVisits.remove(id)
                if (views.containsKey(id) && !keepsAwake(id)) sleep(id)
                ended = true
            }
            if (ended) render()
            return
        }
        // checks that are over: the chat list came (and a few seconds passed), or the time is up
        for ((id, t) in patrolVisits.toList()) {
            val came = id in chatsSeen
            if (!(came && now - t >= 8_000 || now - t >= plan.visitSec * 1000L) || isBusy(id) || answering(id)) continue
            patrolVisits.remove(id)
            if (came) patrolEmpty.remove(id) else patrolEmpty[id] = (patrolEmpty[id] ?: 0) + 1
            val a = store.find(id)
            val after = a?.let { counted(it) } ?: 0
            val before = patrolSeen.put(id, now to after)?.second
            // opened or made «Не усыплять» meanwhile: from now on a normal awake account
            if (views.containsKey(id) && !keepsAwake(id)) sleep(id)
            // more unread chats than at its last check: announced (not at the first check after a start)
            if (a != null && before != null && after > before && store.active != id) {
                attention += id
                if (store.groups.notifies(id, s, clockMinute())) Notifier.message(this, a, "", "Новых сообщений: ${after - before}")
            }
            render(); refreshList()
        }
        if (safeMode || !s.sleepEnabled || !s.patrol || !multiProfile || refreshing.isNotEmpty() || mi.lowMemory) return
        if (patrolVisits.size >= plan.slots) return
        // one new check every 5 seconds, the sleeping account checked longest ago first
        val next = store.accounts
            .filter { !views.containsKey(it.id) && it.id != store.active && it.id !in crashed && canLoad(it.id) }
            .filter { a ->
                val pause = if ((patrolEmpty[a.id] ?: 0) >= 2) 30 * 60_000L else plan.againMin * 60_000L
                patrolSeen[a.id]?.let { now - it.first >= pause } ?: true
            }
            .minByOrNull { patrolSeen[it.id]?.first ?: Long.MIN_VALUE } ?: return
        chatsSeen -= next.id
        patrolVisits[next.id] = now
        if (createWebView(next.id) == null) { patrolVisits.remove(next.id); patrolSeen[next.id] = now to counted(next); return }
        render()
    }

    /** Sleeping accounts woken one by one for their chat list ("Все чаты"), then put back to sleep. */
    private val refreshing = ArrayDeque<String>()

    private fun refreshSleeping(ids: List<String>) {
        if (refreshing.isNotEmpty()) return
        refreshing.addAll(ids)
        refreshNext()
    }

    private fun refreshNext() {
        if (isDestroyed) { refreshing.clear(); return }
        val id = refreshing.firstOrNull() ?: run { refreshList(); return }
        if (views.containsKey(id) || store.find(id) == null || id in crashed || !canLoad(id)) { refreshing.removeFirst(); refreshNext(); return }
        createWebView(id) ?: run { refreshing.clear(); refreshList(); return }
        refreshList()
        var waited = 0
        val check = object : Runnable {
            override fun run() {
                if (isDestroyed) return
                // done when the list came, or after 20 s; the account sleeps again unless it was opened meanwhile
                if (chats[id].isNullOrEmpty() && waited < 20_000 && views.containsKey(id)) { waited += 500; bcHandler.postDelayed(this, 500); return }
                if (views.containsKey(id) && !keepsAwake(id)) sleep(id)
                refreshing.remove(id)
                render(); refreshNext()
            }
        }
        bcHandler.postDelayed(check, 500)
    }

    // ---------- the watchdog of blank and stuck pages (as on Windows, lib.rs watchdog) ----------

    /** when each awake account's page was created or last started loading */
    private val pageStart = HashMap<String, Long>()
    /** each awake account's last sign of life from inject.js, and whether its interface showed something */
    private val alive = HashMap<String, Pair<Long, Boolean>>()
    /** when the app came back on screen: Android may hold the pages' timers while it is away, so silence before
     *  this does not count */
    private var watchFrom = 0L

    /** Every 5 seconds while on screen and online: an awake page that gives no sign of life, has stopped giving
     *  them, whose interface stays empty or that stays on about:blank is loaded again (stuckReason). Each reload
     *  counts with the crashes of the page (3 in 3 minutes, then it waits for a tap) and doubles the next wait. */
    private fun watchdog() {
        // without the bridge no sign of life can come
        if (isDestroyed || !resumed || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) || !netUp(this) || !proxy.ready) return
        val now = android.os.SystemClock.elapsedRealtime()
        for ((id, wv) in views.toList()) {
            // a forward, a template or a broadcast message in it: left alone (it ends with an answer or a timeout)
            if (isBusy(id) || id == tplAccount || id == numsRun?.account || bc?.let { r -> !r.done && r.items.getOrNull(r.i)?.account == id } == true) continue
            val started = pageStart[id] ?: continue
            val url = wv.url.orEmpty()
            val blank = url.isEmpty() || url.startsWith("about:blank")
            val host = Uri.parse(url).host.orEmpty()
            if (!blank && !(host == "gemspace.com" || host.endsWith(".gemspace.com"))) continue
            val times = crashTimes.getOrPut(id) { mutableListOf() }
            times.removeAll { now - it > 180_000L }
            val factor = 1 shl minOf(times.size, 3)
            val sign = alive[id]?.takeIf { it.first >= started }
            val from = maxOf(started, watchFrom)
            val why = stuckReason(now - from, sign?.let { now - maxOf(it.first, watchFrom) }, sign?.second == true, blank, id == store.active, factor) ?: continue
            times += now
            pageStart[id] = now
            android.util.Log.w("HivoSpace", "watchdog $id: $why")
            if (times.size > 3) { sleep(id); crashed += id; render(); continue }
            if (blank) loadGem(wv) else wv.reload()
        }
    }

    /** When the page process of an account ends (see onRenderProcessGone): its WebView goes at once (a dead one
     *  must not be used again); the open account loads again, at most 3 times in 3 minutes, then waits for a tap. */
    private val crashTimes = HashMap<String, MutableList<Long>>()
    private val crashed = HashSet<String>()
    private lateinit var crashNote: TextView

    private fun pageGone(id: String, view: WebView) {
        if (views.entries.any { it.key == id && it.value === view }) sleep(id)
        else {
            // an account already closed: only let go of the dead WebView
            pages.removeView(view)
            try { view.destroy() } catch (e: Exception) { }
        }
        if (store.active == id && store.find(id) != null) {
            val now = android.os.SystemClock.elapsedRealtime()
            val times = crashTimes.getOrPut(id) { mutableListOf() }
            times.removeAll { now - it > 180_000L }
            times += now
            if (times.size <= 3) {
                bcHandler.post { if (!isDestroyed && store.active == id && !views.containsKey(id) && store.find(id) != null) { createWebView(id); render() } }
            } else {
                crashed += id
                Toast.makeText(this, "Страница аккаунта несколько раз падала", Toast.LENGTH_LONG).show()
            }
        }
        render()
    }

    /** Android is short of memory: the accounts not opened for longest go to sleep first, so the app is not killed. */
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        @Suppress("DEPRECATION")
        val all = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL || level >= ComponentCallbacks2.TRIM_MEMORY_COMPLETE
        // newer Android sends only these two: the app went to the background (half the spare accounts sleep), or
        // its screen was hidden (the picture caches go and the usual limit applies)
        @Suppress("DEPRECATION")
        val some = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == ComponentCallbacks2.TRIM_MEMORY_MODERATE ||
            level == ComponentCallbacks2.TRIM_MEMORY_BACKGROUND
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) avatars.evictAll()
        if (all || some) sleepSome(all) else if (level == ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) { enforceSleep(); render() }
    }

    /** Puts all (or about half) of the accounts that may sleep to sleep, least recently used first. */
    private fun sleepSome(all: Boolean) {
        val sleepable = views.keys.filter { !keepsAwake(it) }
        val n = if (all) sleepable.size else (sleepable.size + 1) / 2
        if (n == 0) return
        sleepable.take(n).forEach { sleep(it) }
        render()
    }

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() {
        @Suppress("DEPRECATION")
        super.onLowMemory()
        @Suppress("DEPRECATION")
        onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_COMPLETE)
    }

    /** The page of the account whose broadcast message is in flight went away (put to sleep, removed, reloaded or
     *  signed out): answered at once instead of after a minute of silence, as on Windows (lib.rs page_gone). */
    private fun bcPageGone(id: String) {
        val run = bc ?: return
        if (run.done || run.token.isEmpty() || run.items.getOrNull(run.i)?.account != id) return
        bcResult(id, run.token, false, BC_GONE)
    }

    private fun sleep(id: String) {
        patrolVisits.remove(id)
        store.find(id)?.let { if (views.containsKey(id)) patrolSeen[id] = android.os.SystemClock.elapsedRealtime() to counted(it) }
        bcPageGone(id)
        pageReady -= id
        chatsSeen -= id
        loadingPages -= id
        busy -= id
        metaSent.remove(id)
        pageStart.remove(id)
        alive.remove(id)
        val wv = views.remove(id) ?: return
        pages.removeView(wv)
        wv.destroy()
    }

    private fun remove(a: Account) {
        sleep(a.id)
        // an old WebView has one login, the first account's: only removing that one clears it
        val wasFirst = store.accounts.firstOrNull() === a
        store.accounts.remove(a)
        store.groups.put(a.id, "")
        accountAvatars.remove(a.id)
        crashed -= a.id; crashTimes.remove(a.id)
        unread.remove(a.id)
        attention.remove(a.id)
        feed.clear(a.id)
        chats.remove(a.id)
        store.chatLabels.keys.removeAll { it.startsWith("${a.id}|") }
        store.meta.forget(a.id)
        store.repeatBook.forgetAccount(a.id)
        store.journal.forgetAccount(a.id)
        store.night.texts.remove(a.id); store.aiSent.remove(a.id)
        store.night.off -= a.id; store.ai.off -= a.id; store.repeat.off -= a.id
        store.nightDone.keys.removeAll { it.startsWith("${a.id}|") }
        // «Ответы ИИ» of its chats: a reply still waiting for its pause is dropped (aiAsk checks the turn)
        val aiPrefix = "${a.id}|"
        aiHistory.keys.removeAll { it.startsWith(aiPrefix) }
        aiTurn.keys.removeAll { it.startsWith(aiPrefix) }
        aiPending.removeAll { it.startsWith(aiPrefix) }
        store.aiHandoff.keys.removeAll { it.startsWith(aiPrefix) }
        store.sent.remove(a.id)
        store.sentAt.remove(a.id)
        Notifier.cancel(this, a.id)
        if (multiProfile) {
            // the profile can be deleted only once no WebView uses it; the destroy above is processed on the next frames
            bcHandler.postDelayed({
                try { ProfileStore.getInstance().deleteProfile(profileName(a.id)) } catch (e: Exception) { }
            }, 1500)
        } else if (wasFirst) {
            CookieManager.getInstance().removeAllCookies(null)
            android.webkit.WebStorage.getInstance().deleteAllData()
        }
        if (store.active == a.id) store.active = null
        store.save()
        val next = store.active ?: (shownAccounts().firstOrNull() ?: store.accounts.firstOrNull())?.id
        if (next != null) switchTo(next) else render()
    }

    private fun updateKeepAlive() {
        val i = Intent(this, KeepAliveService::class.java)
        if (store.settings.keepAlive && store.accounts.isNotEmpty()) {
            // Android 12+ refuses a foreground service started while the app is in the background
            try { ContextCompat.startForegroundService(this, i) } catch (e: IllegalStateException) { }
        } else {
            stopService(i)
        }
    }

    private fun download(id: String, url: String, userAgent: String?, contentDisposition: String?, mimeType: String?) {
        // https only: the request carries the account's cookies
        if (!url.startsWith("https://")) {
            Toast.makeText(this, "Этот файл можно сохранить только из меню самого Gem Space", Toast.LENGTH_LONG).show()
            return
        }
        try {
            val name = URLUtil.guessFileName(url, contentDisposition, mimeType)
            // the system's downloads know nothing of the app's proxy and would go straight
            if (proxy.spec != null) { downloadViaProxy(id, url, userAgent, name, mimeType); return }
            val req = DownloadManager.Request(Uri.parse(url))
                .setMimeType(mimeType)
                .addRequestHeader("User-Agent", userAgent)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            // Android 8-9 let an app write to the public Downloads only with WRITE_EXTERNAL_STORAGE, which Hivo Space
            // does not have; there the file goes to the app's own Downloads folder (the notification opens it)
            if (Build.VERSION.SDK_INT >= 29) req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            else req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name)
            cookieManagerFor(id).getCookie(url)?.let { req.addRequestHeader("Cookie", it) }
            getSystemService(DownloadManager::class.java).enqueue(req)
            Toast.makeText(this, "Скачивается: $name", Toast.LENGTH_SHORT).show()
        } catch (e: Exception) {
            Toast.makeText(this, "Не удалось скачать файл", Toast.LENGTH_SHORT).show()
        }
    }

    private fun downloadViaProxy(id: String, url: String, userAgent: String?, name: String, mimeType: String?) {
        val cookie = cookieManagerFor(id).getCookie(url)
        val app = applicationContext
        Toast.makeText(this, "Скачивается: $name", Toast.LENGTH_SHORT).show()
        kotlin.concurrent.thread(isDaemon = true, name = "proxy-download") {
            val said = try {
                // redirects by hand: the cookies are only for the site they belong to
                var at = java.net.URL(url)
                var c = proxy.open(at) as java.net.HttpURLConnection
                var hops = 0
                while (true) {
                    c.instanceFollowRedirects = false
                    c.connectTimeout = 15_000; c.readTimeout = 60_000
                    userAgent?.let { c.setRequestProperty("User-Agent", it) }
                    if (cookie != null && at.host == java.net.URL(url).host) c.setRequestProperty("Cookie", cookie)
                    val to = if (c.responseCode in 300..399) c.getHeaderField("Location") else null
                    if (to == null) break
                    c.disconnect()
                    at = java.net.URL(at, to)
                    if (at.protocol != "https" || ++hops > 5) throw java.io.IOException("redirect")
                    c = proxy.open(at) as java.net.HttpURLConnection
                }
                if (c.responseCode != 200) throw java.io.IOException("HTTP ${c.responseCode}")
                try { c.inputStream.use { saveDownload(app, it, name, mimeType) } } finally { c.disconnect() }
                "Сохранено в «Загрузки»: $name"
            } catch (_: Exception) {
                "Не удалось скачать файл"
            }
            bcHandler.post { Toast.makeText(app, said, Toast.LENGTH_LONG).show() }
        }
    }

    /** Into the public Downloads; Android 8-9: the app's own Downloads folder, as in download(). A broken one is removed. */
    private fun saveDownload(app: android.content.Context, from: java.io.InputStream, name: String, mimeType: String?) {
        if (Build.VERSION.SDK_INT >= 29) {
            val cr = app.contentResolver
            val v = android.content.ContentValues().apply {
                put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name)
                if (!mimeType.isNullOrEmpty()) put(android.provider.MediaStore.Downloads.MIME_TYPE, mimeType)
                put(android.provider.MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = cr.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: throw java.io.IOException("no place")
            try {
                (cr.openOutputStream(uri) ?: throw java.io.IOException("no place")).use { from.copyTo(it) }
                cr.update(uri, android.content.ContentValues().apply { put(android.provider.MediaStore.Downloads.IS_PENDING, 0) }, null, null)
            } catch (e: Exception) {
                cr.delete(uri, null, null)
                throw e
            }
        } else {
            val dir = app.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: throw java.io.IOException("no place")
            val f = generateSequence(0) { it + 1 }.map { java.io.File(dir, if (it == 0) name else "$it-$name") }.first { !it.exists() }
            try { f.outputStream().use { from.copyTo(it) } } catch (e: Exception) { f.delete(); throw e }
        }
    }

    private fun openExternal(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, "Нечем открыть ссылку", Toast.LENGTH_SHORT).show()
        }
    }

    /** Spoken name of a swatch colour (Store.COLORS), for TalkBack. */
    private fun colorName(c: Int): String = when (Store.COLORS.indexOf(c)) {
        0 -> "Голубой"; 1 -> "Бирюзовый"; 2 -> "Фиолетовый"; 3 -> "Красный"
        4 -> "Оранжевый"; 5 -> "Зелёный"; 6 -> "Розовый"; 7 -> "Коричневый"
        else -> "Цвет"
    }

    private fun hasPerm(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    companion object {
        const val GEM_URL = "https://web.gemspace.com/"
        private const val UNREAD = "\u0000unread"
        /** chatFilter of a label: LABEL + its id */
        private const val LABEL = "\u0000label:"
        /** chatFilter of a status: STATUS + its id; REMIND: chats with a reminder, soonest first */
        private const val STATUS = "\u0000status:"
        private const val REMIND = "\u0000remind"
        private val NOT_WORD = Regex("[^\\p{L}\\p{N}\\s]")
        /** how long a page's "busy" (a forward running) lasts without news from it */
        private const val BUSY_MS = 10 * 60_000L
        private val CHAT_COLORS = listOf("#E53935", "#F4511E", "#FB8C00", "#43A047", "#00897B", "#039BE5", "#3949AB", "#8E24AA", "#D81B60", "#6D4C41")

        // geometry of the bar tiles, dp
        private const val TILE_W = 62
        /** the capsule: its height, its gap above the navigation bar and the room a list leaves for it */
        private const val DOCK_H = 64
        private const val DOCK_GAP = 10
        private const val DOCK_ROOM = DOCK_H + DOCK_GAP + 8
        /** room around the capsule in its window, for its shadow */
        private const val DOCK_ROOM_TOP = 8
        private const val DOCK_ROOM_BOTTOM = 6
        /** the family glass (as Hivogram's capsule and the iPhone sites): the copy under it shrunk 10 times, three
         *  box-blur passes of radius 4 (about 20dp of blur), saturation 1.8, the card or page colour at 62 % over it */
        private const val GLASS_SHRINK = 10
        private const val GLASS_BLUR = 4
        private const val GLASS_SATURATION = 1.8f
        private const val GLASS_TINT = 0x9E
        private const val UI_PREFS = "ui"
        private const val TIP_LONG_PRESS = "tipLongPress"
        private const val TILE_H = 66
        private const val AVATAR_SIZE = 44
        private const val AVATAR_TOP = 5
        private const val RING_SIZE = 52

        // corner radii, dp: search, segmented control and fields; cards, rows and big buttons; chips and pills
        private const val R_MD = 12
        private const val R_LG = 16
        private const val R_PILL = 999
        /** chats shown in the broadcast's card */
        private const val BC_ROWS = 5
        /** rows of «Все чаты» and of the broadcast's chats drawn at once, more on demand */
        private const val ROWS_STEP = 100
    }
}

// the Hivo family's motion curves (design tokens)
private val EASE_STANDARD = PathInterpolator(0.22f, 1f, 0.36f, 1f)
private val EASE_SLIDE = PathInterpolator(0.25f, 1f, 0.5f, 1f)
private val EASE_EXIT = PathInterpolator(0.4f, 0f, 1f, 1f)
/** the names of Lock.AUTO_MINUTES */
private val LOCK_AUTO = listOf("Никогда", "1 мин", "5 мин", "15 мин", "1 ч", "4 ч")
private val EASE_SPATIAL = PathInterpolator(0.34f, 1.32f, 0.64f, 1f)

/**
 * AlertDialog in the Hivo family look (hvDialog in Hivo WA and Hivo Max): the question as the title (17sp, theme),
 * one grey line of explanation under it, Отмена and the action on the right.
 */
class HvDialog(context: android.content.Context) : AlertDialog.Builder(context) {
    override fun show(): AlertDialog {
        val d = super.show()
        d.findViewById<TextView>(android.R.id.message)?.apply {
            textSize = 14f
            setTextColor(ContextCompat.getColor(context, R.color.muted))
            setLineSpacing(0f, 1.15f)
        }
        return d
    }
}
