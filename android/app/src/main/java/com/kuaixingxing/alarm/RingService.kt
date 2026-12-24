package com.kuaixingxing.alarm

import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import org.json.JSONObject
import java.io.File

class RingService : Service() {
  private val signal by lazy { AlarmSignal(this) }
  private var playingId: String? = null

  override fun onBind(intent: Intent?) = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val alarm = AlarmEngine(this).ringing
    if (alarm == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    val id = alarm.getString("id")
    if (id != playingId) {
      startForeground(AlarmAlerts.RING_ID, AlarmAlerts.ring(this, alarm, WakeActivity.visible != null))
      running = true
      playingId = id
      signal.play(alarm)
    }
    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    signal.stop()
    stopForeground(STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  companion object {
    var running = false
      private set
  }
}

@Suppress("DEPRECATION")
class AlarmSignal(private val context: Context) {
  companion object {
    // A scheduled ring takes over an editor preview, including its vibration.
    private var active: AlarmSignal? = null
  }
  private val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
  private val vibrator = context.getSystemService(Vibrator::class.java)
  private val audio = context.getSystemService(AudioManager::class.java)!!
  private val focusListener = AudioManager.OnAudioFocusChangeListener { }
  private var focus: AudioFocusRequest? = null
  private var player: MediaPlayer? = null
  private var vibrating = false

  fun play(alarm: JSONObject) {
    active?.stop()
    active = this
    runCatching {
      val pattern = longArrayOf(0, 850, 300, 650, 700)
      if (Build.VERSION.SDK_INT >= 26) {
        vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0), attrs)
      } else vibrator?.vibrate(pattern, 0, attrs)
      vibrating = true
    }.onFailure { Log.w(AlarmEngine.TAG, "Vibration unavailable", it) }
    if (alarm.optBoolean("vibrationOnly")) return
    runCatching {
      if (Build.VERSION.SDK_INT >= 26) {
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attrs).setOnAudioFocusChangeListener(focusListener).build()
        audio.requestAudioFocus(focus!!)
      } else audio.requestAudioFocus(focusListener, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
    }
    val sources = mutableListOf<Uri>()
    val file = alarm.optString("soundFile")
    if (file.matches(Regex("[a-f0-9-]+\\.audio"))) {
      runCatching { File(context.noBackupFilesDir, file) }.getOrNull()?.let { sources.add(Uri.fromFile(it)) }
    }
    // The alarm URI can be silent or unavailable while the phone is still locked.
    // All fallback sources still use USAGE_ALARM and the user's alarm volume.
    for (type in listOf(RingtoneManager.TYPE_ALARM, RingtoneManager.TYPE_RINGTONE, RingtoneManager.TYPE_NOTIFICATION)) {
      RingtoneManager.getDefaultUri(type)?.let { sources.add(it) }
    }
    startSource(sources.iterator())
  }

  private fun startSource(uris: Iterator<Uri>) {
    if (!uris.hasNext()) {
      Log.e(AlarmEngine.TAG, "No playable alarm source")
      return
    }
    val uri = uris.next()
    val next = MediaPlayer()
    player = next
    fun fallback() {
      if (player !== next) return
      player = null
      next.release()
      startSource(uris)
    }
    runCatching {
      next.setAudioAttributes(attrs)
      next.setWakeMode(context, PowerManager.PARTIAL_WAKE_LOCK)
      next.isLooping = true
      next.setOnErrorListener { _, _, _ -> fallback(); true }
      next.setOnPreparedListener { if (player === it) runCatching { it.start() }.onFailure { fallback() } }
      next.setDataSource(context, uri)
      next.prepareAsync()
    }.onFailure { fallback() }
  }

  fun stop() {
    if (active !== this) return
    active = null
    val old = player
    player = null
    old?.release()
    if (vibrating) runCatching { vibrator?.cancel() }
    vibrating = false
    if (Build.VERSION.SDK_INT >= 26) focus?.let { audio.abandonAudioFocusRequest(it) }
    else audio.abandonAudioFocus(focusListener)
    focus = null
  }
}
