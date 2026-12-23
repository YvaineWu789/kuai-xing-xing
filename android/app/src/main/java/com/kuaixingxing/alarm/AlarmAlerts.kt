package com.kuaixingxing.alarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONObject

object AlarmAlerts {
  const val RING_ID = 7101
  const val CHECK_ID = 7102
  const val RING = "wake_clock_v3"
  const val CHECK = "wake_check_v3"
  const val QUIET = "wake_check_vibrate_v3"

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val manager = context.getSystemService(NotificationManager::class.java)!!
    fun channel(id: String, name: String) =
      NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH).apply {
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setShowBadge(false)
        // The foreground service owns the loop. Do not mix a notification sound into it.
        if (id != CHECK) setSound(null, null)
        enableVibration(id != RING)
      }
    manager.createNotificationChannels(listOf(channel(RING, "正在响铃"),
      channel(CHECK, "清醒确认"), channel(QUIET, "清醒确认 · 仅震动")))
  }

  private fun open(context: Context) = PendingIntent.getActivity(context, 51,
    Intent(context, WakeActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

  private fun base(context: Context, channel: String) = NotificationCompat.Builder(context, channel)
    .setSmallIcon(R.drawable.ic_clock)
    .setContentIntent(open(context))
    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
    .setPriority(NotificationCompat.PRIORITY_MAX)
    .setCategory(NotificationCompat.CATEGORY_ALARM)

  fun ring(context: Context, alarm: JSONObject, answering: Boolean = false): Notification {
    channels(context)
    val pending = open(context)
    return base(context, RING)
      .setContentTitle(alarm.optString("label").ifBlank { "快醒醒！" })
      .setContentText("连续答对 ${alarm.getInt("questionCount")} 道题后停铃")
      .apply {
        if (answering) setOnlyAlertOnce(true).setSilent(true)
        else setFullScreenIntent(pending, true)
      }
      .addAction(R.drawable.ic_clock, if (answering) "继续答题" else "开始答题", pending)
      .setOngoing(true).setAutoCancel(false)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  fun showCheck(context: Context, alarm: JSONObject) {
    channels(context)
    val quiet = alarm.optBoolean("vibrationOnly")
    val notification = base(context, if (quiet) QUIET else CHECK)
      .setContentTitle("还清醒吗？")
      .setContentText("请在一分钟内确认，否则闹铃会再次响起。")
      .setTimeoutAfter(AlarmTiming.CHECK_WINDOW)
      .setDefaults(if (quiet) Notification.DEFAULT_VIBRATE else Notification.DEFAULT_ALL)
      .addAction(R.drawable.ic_clock, "去确认", open(context))
      .build()
    context.getSystemService(NotificationManager::class.java)!!
      .notify(alarm.getString("id"), CHECK_ID, notification)
  }
}
