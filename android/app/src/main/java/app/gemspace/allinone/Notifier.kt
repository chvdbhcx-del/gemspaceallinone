package app.gemspace.allinone

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

object Notifier {
    const val EXTRA_ACCOUNT = "account"
    const val EXTRA_CHAT = "chat"
    private const val CH_MESSAGES = "messages"
    private const val CH_REMINDERS = "reminders"
    const val CH_UPDATES = "updates"
    const val CH_SERVICE = "service"
    const val SERVICE_ID = 1
    const val UPDATE_ID = 2

    // notification ids and request codes, in ranges that never meet: messages, reminders
    private const val MESSAGE_BASE = 1_000_000
    private const val REMINDER_BASE = 3_000_000

    /** what the keep-alive notification says ([updateKeepAlive]); the service shows it when it starts */
    @Volatile private var awake = 0
    @Volatile private var total = 0
    @Volatile private var unread = 0

    fun ensureChannels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CH_MESSAGES, "Сообщения", NotificationManager.IMPORTANCE_HIGH)
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_REMINDERS, "Напоминания", NotificationManager.IMPORTANCE_HIGH)
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_UPDATES, "Обновления", NotificationManager.IMPORTANCE_DEFAULT)
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_SERVICE, "Работа в фоне", NotificationManager.IMPORTANCE_MIN).apply {
                setShowBadge(false)
            }
        )
    }

    private fun idFor(accountId: String) = MESSAGE_BASE + (accountId.hashCode() and 0xFFFFF)

    fun openIntent(ctx: Context, accountId: String?): PendingIntent {
        val i = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        if (accountId != null) i.putExtra(EXTRA_ACCOUNT, accountId)
        val code = accountId?.let { idFor(it) } ?: 0
        return PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }

    /** One notification per account; a new message replaces the previous one of that account. */
    fun message(ctx: Context, account: Account, title: String, body: String) {
        if (Lock.of(ctx).locked) return locked(ctx, CH_MESSAGES, "Новое сообщение", idFor(account.id), openIntent(ctx, account.id))
        val heading = if (title.isEmpty()) account.name else "${account.name} · $title"
        val n = NotificationCompat.Builder(ctx, CH_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(account.color)
            .setContentTitle(heading)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openIntent(ctx, account.id))
            // the lock screen shows neither the account nor the text
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden(ctx, CH_MESSAGES, "Новое сообщение"))
            .build()
        try {
            NotificationManagerCompat.from(ctx).notify(idFor(account.id), n)
        } catch (e: SecurityException) {
            // notifications are not allowed
        }
    }

    /** A reminder the user set on a chat: always shown (they asked for it); a tap opens that chat.
     *  [note] is empty when the settings hide message text. */
    fun reminder(ctx: Context, account: Account, chat: String, note: String, title: String = "Напоминание") {
        val key = "${account.id}|$chat"
        val code = REMINDER_BASE + (key.hashCode() and 0xFFFFF)
        val i = Intent(ctx, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_ACCOUNT, account.id).putExtra(EXTRA_CHAT, chat)
        val open = PendingIntent.getActivity(ctx, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        if (Lock.of(ctx).locked) return locked(ctx, CH_REMINDERS, title.substringBefore(':'), code, open)
        val n = NotificationCompat.Builder(ctx, CH_REMINDERS)
            .setSmallIcon(R.drawable.ic_stat)
            .setColor(account.color)
            .setContentTitle("$title · ${account.name}")
            .setContentText(if (note.isEmpty()) chat else "$chat · $note")
            .setStyle(NotificationCompat.BigTextStyle().bigText(if (note.isEmpty()) chat else "$chat\n$note"))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(open)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden(ctx, CH_REMINDERS, title))
            .build()
        try {
            NotificationManagerCompat.from(ctx).notify(code, n)
        } catch (e: SecurityException) {
        }
    }

    fun cancel(ctx: Context, accountId: String) {
        NotificationManagerCompat.from(ctx).cancel(idFor(accountId))
    }

    /** «Блокировка» is on: neither the account, nor the chat, nor the text, on any screen. */
    private fun locked(ctx: Context, channel: String, text: String, id: Int, open: PendingIntent) {
        val n = NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Hivo Space")
            .setContentText(text)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(open)
            .build()
        try {
            NotificationManagerCompat.from(ctx).notify(id, n)
        } catch (e: SecurityException) {
        }
    }

    /** The lock-screen stand-in of a private notification: the app's name and [text] only. */
    private fun hidden(ctx: Context, channel: String, text: String) =
        NotificationCompat.Builder(ctx, channel)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Hivo Space")
            .setContentText(text)
            .build()

    fun serviceNotification(ctx: Context) =
        NotificationCompat.Builder(ctx, CH_SERVICE)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("Hivo Space")
            .setContentText(keepAliveText(awake, total, unread))
            .setOngoing(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setContentIntent(openIntent(ctx, null))
            .build()

    /** "На связи: 3 из 8 · непрочитанных: 5" */
    fun keepAliveText(awake: Int, total: Int, unread: Int): String =
        (if (total > 0) "На связи: $awake из $total" else "Аккаунты получают сообщения") + (if (unread > 0) " · непрочитанных: $unread" else "")

    /** New numbers for the keep-alive notification; it is posted again only when they changed. */
    fun updateKeepAlive(ctx: Context, awake: Int, total: Int, unread: Int) {
        if (awake == this.awake && total == this.total && unread == this.unread) return
        this.awake = awake; this.total = total; this.unread = unread
        if (!KeepAliveService.running) return
        try {
            NotificationManagerCompat.from(ctx).notify(SERVICE_ID, serviceNotification(ctx))
        } catch (e: SecurityException) {
        }
    }
}
