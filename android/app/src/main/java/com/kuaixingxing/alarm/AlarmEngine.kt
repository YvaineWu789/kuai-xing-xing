package com.kuaixingxing.alarm

import android.app.AlarmManager
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject

// All mutations run on the application main thread, including receiver and service callbacks.
// Alarm records live in device-protected storage so boot can restore them before first unlock.
class AlarmEngine(private val context: Context) {
  private val prefs = context.createDeviceProtectedStorageContext()
    .getSharedPreferences("wake.v3", Context.MODE_PRIVATE)
  private val manager = context.getSystemService(AlarmManager::class.java)!!
  private val notifications = context.getSystemService(NotificationManager::class.java)!!
  val exact get() = Build.VERSION.SDK_INT < 31 || manager.canScheduleExactAlarms()
  val saved get() = prefs.getString("alarms", null)
  private val alarms get() = JSONArray(saved ?: "[]").let { list ->
    (0 until list.length()).map { list.getJSONObject(it) }
  }
  private fun find(id: String) = alarms.find { it.getString("id") == id && it.getBoolean("enabled") }
  private val queue get() = JSONArray(prefs.getString("ring", "[]")).let { ids ->
    (0 until ids.length()).map { ids.getString(it) }.toMutableList()
  }
  val ringing get() = queue.firstNotNullOfOrNull { find(it) }
  fun checkAt(id: String) = prefs.getLong("retry:$id", 0L).let { if (it == 0L) 0L else it - AlarmTiming.CHECK_WINDOW }
  val pending get() = alarms.filter { checkAt(it.getString("id")) > 0L }
    .minByOrNull { checkAt(it.getString("id")) }
  val current get() = ringing ?: pending?.takeIf { checkAt(it.getString("id")) <= System.currentTimeMillis() }

  private fun operation(kind: String, id: String, due: Long): PendingIntent {
    val intent = Intent(context, AlarmReceiver::class.java).setAction(FIRE)
      .setData(Uri.Builder().scheme("wake").authority(kind).appendPath(id).build())
      .putExtra("due", due)
    return PendingIntent.getBroadcast(context, 0, intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun arm(kind: String, id: String, due: Long) {
    prefs.edit().putLong("$kind:$id", due).apply()
    if (!exact) return
    val show = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    manager.setAlarmClock(AlarmManager.AlarmClockInfo(due, show), operation(kind, id, due))
  }

  private fun cancel(kind: String, id: String) {
    manager.cancel(operation(kind, id, 0))
    prefs.edit().remove("$kind:$id").apply()
  }

  private fun schedule(alarm: JSONObject) {
    val values = alarm.getJSONArray("days")
    val days = (0 until values.length()).map { values.getInt(it) }.toSet()
    val next = AlarmTiming.next(alarm.getInt("hour"), alarm.getInt("minute"), days, System.currentTimeMillis())
    arm("alarm", alarm.getString("id"), next)
  }

  private fun clearCheck(id: String) {
    cancel("check", id)
    cancel("retry", id)
    notifications.cancel(id, AlarmAlerts.CHECK_ID)
  }

  fun replace(json: String, legacyCheck: String?) {
    val next = JSONArray(json)
    val incoming = (0 until next.length()).map { next.getJSONObject(it) }
    val old = alarms.associateBy { it.getString("id") }
    val enabled = incoming.filter { it.getBoolean("enabled") }.associateBy { it.getString("id") }
    require(queue.all { enabled.containsKey(it) }) { "请先完成响铃中的答题" }
    prefs.edit().putString("alarms", json).commit()
    for ((id, alarm) in old) {
      if (id !in enabled) cancel("alarm", id)
      if (id !in enabled || enabled[id]?.optBoolean("antiOversleep") != true ||
          alarm.optInt("hour") != enabled[id]?.optInt("hour") ||
          alarm.optInt("minute") != enabled[id]?.optInt("minute")) clearCheck(id)
    }
    for ((id, alarm) in enabled) {
      if (old[id]?.toString() != alarm.toString() || !prefs.contains("alarm:$id")) schedule(alarm)
    }
    if (legacyCheck != null) {
      val legacy = JSONObject(legacyCheck)
      val id = legacy.optString("alarmId")
      val due = legacy.optLong("dueAt")
      if (id in enabled && due + AlarmTiming.CHECK_WINDOW > System.currentTimeMillis()) {
        arm("check", id, due)
        arm("retry", id, due + AlarmTiming.CHECK_WINDOW)
      }
    }
  }

  fun restore(clockChanged: Boolean = false) {
    if (!exact) return
    val now = System.currentTimeMillis()
    for (alarm in alarms.filter { it.getBoolean("enabled") }) {
      val id = alarm.getString("id")
      val due = prefs.getLong("alarm:$id", 0L)
      if (!clockChanged && due in (now - 120_000)..now) arm("alarm", id, now + 1000)
      else schedule(alarm)
      val check = checkAt(id)
      if (check > 0L) {
        val deadline = check + AlarmTiming.CHECK_WINDOW
        when {
          deadline < now - 30 * 60_000L -> clearCheck(id)
          else -> {
            if (check > now || (deadline > now && prefs.contains("check:$id"))) arm("check", id, check)
            arm("retry", id, deadline)
          }
        }
      }
    }
    // Never start a playback service from BOOT_COMPLETED.
    if (ringing != null && !RingService.running) {
      arm("resume", ringing!!.getString("id"), now + 1200)
    }
  }

  fun fire(kind: String, id: String, due: Long) {
    val alarm = find(id) ?: return
    if (due <= 0 || due != prefs.getLong("$kind:$id", 0L)) return
    prefs.edit().remove("$kind:$id").apply()
    if (kind == "check") {
      if (checkAt(id) > 0 && System.currentTimeMillis() < checkAt(id) + AlarmTiming.CHECK_WINDOW) {
        AlarmAlerts.showCheck(context, alarm)
        showIfVisible()
      }
      return
    }
    if (kind == "resume" && id !in queue) return
    if (kind == "alarm") runCatching { schedule(alarm) }.onFailure { Log.e(TAG, "Next alarm", it) }
    if (kind != "resume") clearCheck(id)
    val ids = queue
    if (id !in ids) ids.add(id)
    prefs.edit().putString("ring", JSONArray(ids).toString()).commit()
    startService()
    showIfVisible()
  }

  fun startService() {
    val alarm = ringing ?: return
    try {
      val intent = Intent(context, RingService::class.java)
      if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
      else context.startService(intent)
    } catch (e: Exception) {
      Log.e(TAG, "Unable to start playback service", e)
      notifications.notify(AlarmAlerts.RING_ID, AlarmAlerts.ring(context, alarm))
    }
  }

  fun complete(id: String): Boolean {
    val alarm = ringing ?: return false
    if (alarm.getString("id") != id) return false
    val ids = queue.apply { remove(id) }
    prefs.edit().putString("ring", JSONArray(ids).toString()).commit()
    if (ids.isEmpty()) {
      context.stopService(Intent(context, RingService::class.java))
      notifications.cancel(AlarmAlerts.RING_ID)
    } else startService()
    if (alarm.getBoolean("antiOversleep") && exact) {
      val due = System.currentTimeMillis() + AlarmTiming.CHECK_DELAY
      runCatching {
        arm("retry", id, due + AlarmTiming.CHECK_WINDOW)
        arm("check", id, due)
      }.onFailure { clearCheck(id); Log.e(TAG, "Cannot schedule wake check", it) }
    }
    return true
  }

  fun confirm(id: String): Boolean {
    val due = checkAt(id)
    if (due <= 0 || System.currentTimeMillis() !in due until due + AlarmTiming.CHECK_WINDOW) return false
    clearCheck(id)
    return true
  }

  private fun showIfVisible() {
    WakeActivity.visible?.refresh() ?: MainActivity.visible?.openWakeScreen()
  }

  companion object {
    const val FIRE = "com.kuaixingxing.alarm.FIRE"
    const val TAG = "KxAlarm"
  }
}

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val engine = AlarmEngine(context)
    if (intent.action == AlarmEngine.FIRE) {
      val data = intent.data ?: return
      engine.fire(data.host ?: return, data.lastPathSegment ?: return, intent.getLongExtra("due", 0))
    } else {
      val clockChanged = intent.action == Intent.ACTION_TIME_CHANGED || intent.action == Intent.ACTION_TIMEZONE_CHANGED
      runCatching { engine.restore(clockChanged) }.onFailure { Log.e(AlarmEngine.TAG, "Restore alarms", it) }
    }
  }
}
