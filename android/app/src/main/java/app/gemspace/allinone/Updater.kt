package app.gemspace.allinone

import android.app.Activity
import android.app.DownloadManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Environment
import android.provider.Settings
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.pm.PackageInfoCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Cloud updates on Android: reads the newest GitHub release of chvdbhcx-del/gemspaceallinone, and when
 * its build number is above this app's versionCode offers it. The APK is downloaded with the system
 * DownloadManager and handed to the system installer. Android installs it over this app only when it
 * is signed with the same key (gemspace.jks), so a foreign APK cannot replace Hovi Space.
 */
object Updater {
    private const val LATEST = "https://api.github.com/repos/chvdbhcx-del/gemspaceallinone/releases/latest"
    private const val APK_PREFIX = "https://github.com/chvdbhcx-del/gemspaceallinone/releases/download/"
    private const val PREFS = "updates"

    data class Release(val version: String, val build: Int, val apk: String, val notes: String)

    /** Build number of a release tag: "v0.1.N" gives N, the older "v0.1.0-build.N" gives N too. */
    fun buildOf(tag: String): Int? {
        Regex("""^v\d+\.\d+\.\d+-build\.(\d+)$""").find(tag)?.let { return it.groupValues[1].toIntOrNull() }
        Regex("""^v0\.1\.(\d+)$""").find(tag)?.let { return it.groupValues[1].toIntOrNull() }
        return null
    }

    /** The release in GitHub's JSON when it has our APK; null otherwise. */
    fun parse(json: String): Release? {
        val o = JSONObject(json)
        val tag = o.optString("tag_name")
        val build = buildOf(tag) ?: return null
        if (o.optBoolean("prerelease") || o.optBoolean("draft")) return null
        val assets = o.optJSONArray("assets") ?: return null
        for (i in 0 until assets.length()) {
            val a = assets.getJSONObject(i)
            val url = a.optString("browser_download_url")
            if (a.optString("name") == "Gemspace.apk" && url.startsWith(APK_PREFIX)) {
                return Release(tag.removePrefix("v"), build, url, o.optString("body"))
            }
        }
        return null
    }

    /** Looks for a newer release off the main thread; `done` gets it (or null) on the main thread. */
    fun check(activity: Activity, done: (Release?) -> Unit) {
        Thread {
            val found = try {
                val c = URL(LATEST).openConnection() as HttpURLConnection
                c.connectTimeout = 15_000
                c.readTimeout = 15_000
                c.setRequestProperty("Accept", "application/vnd.github+json")
                c.setRequestProperty("User-Agent", "Gemspace-Android")
                try {
                    if (c.responseCode == 200) parse(c.inputStream.bufferedReader().use { it.readText() }) else null
                } finally {
                    c.disconnect()
                }
            } catch (e: Exception) {
                null
            }
            val newer = found?.takeIf { it.build > BuildConfig.VERSION_CODE }
            // a dialog on a destroyed activity throws (BadTokenException)
            activity.runOnUiThread { if (!activity.isFinishing && !activity.isDestroyed) done(newer) }
        }.start()
    }

    /** Automatic check: offers a newer version once (until the next one comes out). */
    fun checkQuietly(activity: Activity) {
        check(activity) { r ->
            if (r == null) return@check
            val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (prefs.getInt("offered", 0) >= r.build) return@check
            prefs.edit().putInt("offered", r.build).apply()
            offer(activity, r)
        }
    }

    /** Check from the settings: says so when this is the newest version. */
    fun checkNow(activity: Activity) {
        Toast.makeText(activity, "Проверяю обновления…", Toast.LENGTH_SHORT).show()
        check(activity) { r ->
            if (r == null) Toast.makeText(activity, "У вас последняя версия ${BuildConfig.VERSION_NAME}", Toast.LENGTH_LONG).show()
            else offer(activity, r)
        }
    }

    /**
     * The downloaded APK is this app (same package) and newer than it. The installer checks the signature
     * itself; this stops a wrong or truncated file before Android shows its "parse error".
     */
    private fun isOurUpdate(ctx: Context, dm: DownloadManager, id: Long, name: String): Boolean {
        // where DownloadManager put it (it renames on a name clash), else the name asked for
        val local = try {
            dm.query(DownloadManager.Query().setFilterById(id))?.use { c ->
                if (c.moveToFirst()) c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI)) else null
            }
        } catch (e: Exception) { null }
        val file = local?.let { Uri.parse(it).path }?.let { java.io.File(it) }
            ?: ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)?.resolve(name) ?: return false
        if (!file.isFile) return false
        val info = try { ctx.packageManager.getPackageArchiveInfo(file.path, 0) } catch (e: Exception) { null } ?: return false
        return info.packageName == ctx.packageName && PackageInfoCompat.getLongVersionCode(info) > BuildConfig.VERSION_CODE
    }

    fun offer(activity: Activity, r: Release) {
        AlertDialog.Builder(activity)
            .setTitle("Доступна версия ${r.version}")
            .setMessage("У вас ${BuildConfig.VERSION_NAME}. Hovi Space скачает новую версию, и Android предложит её установить. Аккаунты и входы сохранятся.")
            .setPositiveButton("Обновить") { _, _ -> download(activity, r) }
            .setNegativeButton("Позже", null)
            .show()
    }

    private fun download(activity: Activity, r: Release) {
        // Android 8+: the user allows Hovi Space to install apps once
        if (!activity.packageManager.canRequestPackageInstalls()) {
            Toast.makeText(activity, "Разрешите Hovi Space устанавливать приложения, вернитесь и нажмите «Обновить» ещё раз", Toast.LENGTH_LONG).show()
            try {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            } catch (e: android.content.ActivityNotFoundException) { }
            return
        }
        val dm = activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
        val name = "Gemspace-${r.version}.apk"
        activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)?.resolve(name)?.delete()
        val id = try {
            dm.enqueue(
                DownloadManager.Request(Uri.parse(r.apk))
                    .setTitle("Hovi Space ${r.version}")
                    .setDescription("Обновление Hovi Space")
                    .setMimeType("application/vnd.android.package-archive")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                    .setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, name)
            )
        } catch (e: Exception) {
            // the download service is off or there is no storage: the APK opens in the browser instead
            Toast.makeText(activity, "Не удалось начать загрузку, открываю ссылку в браузере", Toast.LENGTH_LONG).show()
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(r.apk)))
            } catch (x: android.content.ActivityNotFoundException) { }
            return
        }
        Toast.makeText(activity, "Скачиваю Hovi Space ${r.version}…", Toast.LENGTH_SHORT).show()
        val app = activity.applicationContext
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context, intent: Intent) {
                if (intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1) != id) return
                // the broadcast also comes for a download that failed or was cancelled
                val status = try {
                    dm.query(DownloadManager.Query().setFilterById(id))?.use { c ->
                        if (c.moveToFirst()) c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)) else null
                    }
                } catch (e: Exception) { null }
                if (status == DownloadManager.STATUS_RUNNING || status == DownloadManager.STATUS_PENDING || status == DownloadManager.STATUS_PAUSED) return
                try { app.unregisterReceiver(this) } catch (e: IllegalArgumentException) { }
                val uri = if (status == DownloadManager.STATUS_SUCCESSFUL) dm.getUriForDownloadedFile(id) else null
                if (uri == null) {
                    Toast.makeText(app, "Не удалось скачать обновление, попробуйте позже", Toast.LENGTH_LONG).show()
                    return
                }
                if (!isOurUpdate(app, dm, id, name)) {
                    Toast.makeText(app, "Скачанный файл не похож на обновление Hovi Space, установка отменена", Toast.LENGTH_LONG).show()
                    return
                }
                val install = Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                // Android does not let an app in the background open the installer: a notification does it then
                val front = (activity as? LifecycleOwner)?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true
                if (!front) { installNotification(app, install, r.version); return }
                try {
                    app.startActivity(install)
                } catch (e: Exception) {
                    installNotification(app, install, r.version)
                }
            }
        }
        ContextCompat.registerReceiver(app, receiver, IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE), ContextCompat.RECEIVER_EXPORTED)
    }

    /** "Обновление скачано": a tap hands the APK to the system installer. */
    private fun installNotification(ctx: Context, install: Intent, version: String) {
        Notifier.ensureChannels(ctx)
        val n = NotificationCompat.Builder(ctx, Notifier.CH_UPDATES)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Hovi Space $version скачан")
            .setContentText("Нажмите, чтобы установить")
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(ctx, Notifier.UPDATE_ID, install, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            .build()
        val nm = NotificationManagerCompat.from(ctx)
        try {
            if (nm.areNotificationsEnabled()) { nm.notify(Notifier.UPDATE_ID, n); return }
        } catch (e: SecurityException) { }
        Toast.makeText(ctx, "Обновление скачано: откройте Hovi Space и нажмите «Обновить» ещё раз", Toast.LENGTH_LONG).show()
    }
}
