package com.classroom.teacher

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat

/**
 * "Class starting soon" (Nov 29, Android only): a notification
 * REMINDER_MINUTES before each of my timetabled classes, even with the app
 * closed. Alarms are (re)set whenever the home screen loads the timetable;
 * the system clears them on reboot until the app is opened again.
 */
object Reminders {
    private const val PREFS = "reminders"
    private const val KEY_KEYS = "keys"
    const val EXTRA_TEXT = "text"

    /** When to remind for [startIso] (ms), or null when it is past, unknown or not mine. */
    fun remindAt(startIso: String?, now: Long, minutes: Int = ClassLogic.REMINDER_MINUTES): Long? {
        val start = parseIso(startIso) ?: return null
        val at = start - minutes * 60_000L
        return if (start > now) maxOf(at, now + 1_000L) else null
    }

    fun parseIso(iso: String?): Long? = try {
        if (iso.isNullOrBlank()) null else java.time.Instant.parse(iso).toEpochMilli()
    } catch (_: Exception) {
        null
    }

    fun schedule(context: Context, classes: List<ClassChoice>) {
        val am = context.getSystemService(AlarmManager::class.java) ?: return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        // Cancel the previous set, then add the current one.
        for (key in prefs.getStringSet(KEY_KEYS, emptySet()).orEmpty()) am.cancel(pending(context, key, ""))
        val now = System.currentTimeMillis()
        val keys = HashSet<String>()
        for (c in classes) {
            if (!c.mine || c.live) continue
            val at = remindAt(c.start, now) ?: continue
            if (at - now > 7 * 24 * 3600_000L) continue
            val text = "${c.timeLabel.substringBefore('–')} ${c.subject}${if (c.audience.isNotBlank()) " · ${c.audience}" else ""}"
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(context, c.key, text))
            keys.add(c.key)
        }
        prefs.edit().putStringSet(KEY_KEYS, keys).apply()
    }

    private fun pending(context: Context, key: String, text: String): PendingIntent = PendingIntent.getBroadcast(
        context,
        key.hashCode(),
        Intent(context, ReminderReceiver::class.java).setAction("com.classroom.teacher.REMIND.$key").putExtra(EXTRA_TEXT, text),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
}

class ReminderReceiver : BroadcastReceiver() {
    @SuppressLint("MissingPermission")
    override fun onReceive(context: Context, intent: Intent) {
        val text = intent.getStringExtra(Reminders.EXTRA_TEXT)?.takeIf { it.isNotBlank() } ?: return
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        context.getSystemService(NotificationManager::class.java)
            .notify(Notifications.REMINDER_ID + (text.hashCode() and 0xff), Notifications.reminder(context, text))
    }
}
