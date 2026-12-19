package app.gemspace.allinone

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.io.File

/** The app: installs [CrashGuard] before anything else runs. */
class HivoApp : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashGuard.install(this)
    }
}

/**
 * Crashes. An uncaught exception is written to crash.log in the app's files (the previous handler, Android's,
 * still runs after it), and its time is kept. Three crashes within ten minutes are a crash loop: the next start
 * is a safe one (MainActivity.safeMode), with only the open account awake and the after-hours text, the AI
 * replies and «Авто-повтор» paused for that run, so whatever crashed it is not started again at once.
 */
object CrashGuard {
    private const val PREFS = "crash_guard"
    private const val KEY = "times"
    const val LOOP_COUNT = 3
    const val LOOP_WINDOW_MS = 10 * 60_000L
    private const val LOG_MAX = 256 * 1024L

    fun install(context: Context) {
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            try { record(app, thread, e) } catch (_: Throwable) { }
            if (previous != null) previous.uncaughtException(thread, e)
            else { android.os.Process.killProcess(android.os.Process.myPid()); kotlin.system.exitProcess(10) }
        }
    }

    private fun record(app: Context, thread: Thread, e: Throwable) {
        val now = System.currentTimeMillis()
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val times = recent(prefs.getString(KEY, null), now) + now
        // commit, not apply: the process ends right after this
        prefs.edit().putString(KEY, times.joinToString(",")).commit()
        val log = File(app.filesDir, "crash.log")
        if (log.length() > LOG_MAX) log.renameTo(File(app.filesDir, "crash.old.log"))
        log.appendText("[$now] v${BuildConfig.VERSION_NAME} thread ${thread.name}: ${android.util.Log.getStackTraceString(e).take(8000)}\n")
    }

    /** The crash times of [saved] ("t1,t2,...") within the last [LOOP_WINDOW_MS] before [now]. */
    fun recent(saved: String?, now: Long): List<Long> =
        saved.orEmpty().split(',').mapNotNull { it.trim().toLongOrNull() }.filter { now - it in 0 until LOOP_WINDOW_MS }

    fun isLoop(saved: String?, now: Long): Boolean = recent(saved, now).size >= LOOP_COUNT

    /** Whether the app crashed [LOOP_COUNT] times within the last ten minutes. */
    fun inLoop(context: Context): Boolean =
        isLoop(context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, null), System.currentTimeMillis())
}

/** Whether the phone has a network at all: without one the patrol and the watchdog wait (an empty chat list or a
 *  page that does not load then says nothing about the account). */
fun netUp(context: Context): Boolean {
    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
    return try {
        cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
    } catch (e: Exception) {
        true
    }
}

/** At most this many accounts, as in Hivo WA and Hivo Max and on Windows (store.rs MAX_ACCOUNTS). */
const val MAX_ACCOUNTS = 30

/**
 * The watchdog of blank and stuck pages (as on Windows, lib.rs stuck_reason): why a page is loaded again, or
 * null while it looks fine. [sinceStart]: ms since the page started loading; [aliveAgo]: ms since its last sign
 * of life (inject.js, every 10 s), null for none since it started; [ui]: its interface showed something;
 * [blank]: it is on about:blank; [open]: the open account; [factor]: 1, 2, 4, 8 after earlier reloads.
 */
fun stuckReason(sinceStart: Long, aliveAgo: Long?, ui: Boolean, blank: Boolean, open: Boolean, factor: Int): String? {
    if (blank) return if (sinceStart >= WATCH_SILENT_MS * factor) "blank page" else null
    if (aliveAgo == null) return if (sinceStart >= WATCH_SILENT_MS * factor) "no sign of life" else null
    if (aliveAgo >= WATCH_STALE_MS * factor) return "page stopped answering"
    if (!ui && sinceStart >= (if (open) WATCH_EMPTY_OPEN_MS else WATCH_EMPTY_HIDDEN_MS) * factor) return "interface still empty"
    return null
}

const val WATCH_SILENT_MS = 60_000L
/** more than the once a minute Chromium allows timers of a page hidden for long */
const val WATCH_STALE_MS = 180_000L
const val WATCH_EMPTY_OPEN_MS = 45_000L
const val WATCH_EMPTY_HIDDEN_MS = 120_000L
