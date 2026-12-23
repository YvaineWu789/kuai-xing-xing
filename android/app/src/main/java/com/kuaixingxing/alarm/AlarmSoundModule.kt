package com.kuaixingxing.alarm

import android.app.NotificationManager
import android.content.Intent
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors

class AlarmSoundModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val main = Handler(Looper.getMainLooper())
  private val imports = Executors.newSingleThreadExecutor()
  private val engine by lazy { AlarmEngine(context) }
  private var lastExact: Boolean? = null
  private val preview by lazy { AlarmSignal(context) }
  private val stopPreview = Runnable { preview.stop() }

  override fun getName() = "AlarmSound"

  private fun run(promise: Promise, work: () -> Any?) {
    main.post {
      try { promise.resolve(work()) }
      catch (e: Exception) { promise.reject("ALARM", e.message, e) }
    }
  }

  private fun state(): String {
    lastExact = engine.exact
    val manager = context.getSystemService(NotificationManager::class.java)!!
    val audio = context.getSystemService(AudioManager::class.java)!!
    val checks = engine.pending?.let { engine.checkAt(it.getString("id")) } ?: 0L
    val list = JSONArray(engine.saved ?: "[]")
    val activeChecks = (0 until list.length()).map { list.getJSONObject(it) }
      .filter { it.optBoolean("enabled") && it.optBoolean("antiOversleep") }
    val blocked = if (Build.VERSION.SDK_INT >= 26) {
      val channels = mutableSetOf(AlarmAlerts.RING)
      activeChecks.forEach { channels.add(if (it.optBoolean("vibrationOnly")) AlarmAlerts.QUIET else AlarmAlerts.CHECK) }
      channels.firstOrNull { (manager.getNotificationChannel(it)?.importance ?: 0) < NotificationManager.IMPORTANCE_HIGH }
    } else null
    return JSONObject().apply {
      put("alarms", list)
      put("checkAt", checks)
      put("notifications", manager.areNotificationsEnabled())
      put("exact", engine.exact)
      put("fullscreen", Build.VERSION.SDK_INT < 34 || manager.canUseFullScreenIntent())
      put("channel", blocked ?: "")
      put("muted", audio.getStreamVolume(AudioManager.STREAM_ALARM) == 0)
    }.toString()
  }

  @ReactMethod
  fun initialize(legacy: String, pending: String?, promise: Promise) = run(promise) {
    AlarmAlerts.channels(context)
    if (engine.saved == null) engine.replace(legacy, pending)
    engine.restore()
    state()
  }

  @ReactMethod
  fun status(promise: Promise) = run(promise) {
    if (lastExact == false && engine.exact) engine.restore()
    MainActivity.visible?.openWakeScreen()
    state()
  }

  @ReactMethod
  fun save(json: String, promise: Promise) = run(promise) {
    engine.replace(json, null)
    val list = JSONArray(json)
    val keep = (0 until list.length()).map { list.getJSONObject(it).optString("soundFile") }.toSet()
    imports.execute {
      context.noBackupFilesDir.listFiles()?.filter { it.extension == "audio" &&
        it.name.matches(Regex("[a-f0-9-]+\\.audio")) && it.name !in keep }?.forEach { it.delete() }
    }
    state()
  }

  @ReactMethod
  fun settings(which: String, promise: Promise) = run(promise) {
    val app = Uri.parse("package:${context.packageName}")
    val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
    val intent = when {
      which == "fullscreen" && Build.VERSION.SDK_INT >= 34 -> Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, app)
      which == "exact" && Build.VERSION.SDK_INT >= 31 -> Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, app)
      which == "volume" -> Intent(Settings.ACTION_SOUND_SETTINGS)
      which == "notifications" && Build.VERSION.SDK_INT >= 26 -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      which.startsWith("wake_") && Build.VERSION.SDK_INT >= 26 -> Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName).putExtra(Settings.EXTRA_CHANNEL_ID, which)
      else -> fallback
    }
    runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
      .getOrElse { context.startActivity(fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    true
  }

  @ReactMethod
  fun importSound(uri: String, promise: Promise) {
    imports.execute {
      val file = File(context.noBackupFilesDir, "${UUID.randomUUID()}.audio")
      try {
        val source = Uri.parse(uri)
        require(source.scheme == "file" && File(source.path!!).canonicalPath
          .startsWith(File(context.cacheDir, "DocumentPicker").canonicalPath + File.separator))
        context.contentResolver.openInputStream(source)!!.use { input ->
          file.outputStream().use { output -> input.copyTo(output) }
        }
        val player = MediaPlayer()
        try {
          player.setDataSource(file.absolutePath)
          player.prepare()
          require(player.trackInfo.any { it.trackType == MediaPlayer.TrackInfo.MEDIA_TRACK_TYPE_AUDIO })
        } finally { player.release() }
        promise.resolve(file.name)
      } catch (e: Exception) {
        file.delete()
        promise.reject("AUDIO", "无法播放此文件，请选择其他音频", e)
      }
    }
  }

  @ReactMethod
  fun preview(json: String?, promise: Promise) = run(promise) {
    main.removeCallbacks(stopPreview)
    preview.stop()
    if (json != null && engine.ringing == null) {
      preview.play(JSONObject(json))
      main.postDelayed(stopPreview, 8000)
    }
    true
  }

  override fun invalidate() {
    main.removeCallbacks(stopPreview)
    main.post(stopPreview)
    imports.shutdown()
    super.invalidate()
  }
}
