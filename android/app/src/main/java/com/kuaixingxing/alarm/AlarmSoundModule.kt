package com.kuaixingxing.alarm

import android.content.Context
import android.media.AudioAttributes
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AlarmSoundModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var ringtone: Ringtone? = null

  override fun getName() = "AlarmSound"

  @ReactMethod
  fun start(vibrationOnly: Boolean) {
    mainHandler.post {
      stopInternal()
      try {
        @Suppress("DEPRECATION")
        val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        val pattern = longArrayOf(0, 800, 350, 800, 350)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
          @Suppress("DEPRECATION")
          vibrator?.vibrate(pattern, 0)
        }

        if (!vibrationOnly) {
          val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
          ringtone = RingtoneManager.getRingtone(context, uri)?.apply {
            setAudioAttributes(
              AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) setLooping(true)
            play()
          }
        }
      } catch (error: Exception) {
        Log.w("AlarmSound", "Could not start alarm signal", error)
      }
    }
  }

  @ReactMethod
  fun stop() {
    mainHandler.post { stopInternal() }
  }

  private fun stopInternal() {
    ringtone?.stop()
    ringtone = null
    @Suppress("DEPRECATION")
    (context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator)?.cancel()
  }

  override fun invalidate() {
    mainHandler.post { stopInternal() }
    super.invalidate()
  }
}
