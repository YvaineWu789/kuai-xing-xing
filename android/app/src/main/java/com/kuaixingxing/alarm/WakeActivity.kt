package com.kuaixingxing.alarm

import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.util.Locale

// Only this private activity is allowed over the keyguard. No routes into the editor.
class WakeActivity : Activity() {
  companion object {
    var visible: WakeActivity? = null
      private set
  }
  private val engine by lazy { AlarmEngine(this) }
  private val handler = Handler(Looper.getMainLooper())
  private val blue = Color.rgb(36, 57, 216)
  private val ink = Color.rgb(23, 27, 50)
  private val muted = Color.rgb(90, 98, 129)
  private val pale = Color.rgb(232, 235, 255)
  private lateinit var page: LinearLayout
  private var screen = ""
  private var streak = 0
  private var digits = ""
  private var question: Calculation? = null

  @Suppress("DEPRECATION")
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
      WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
    val scroll = ScrollView(this).apply {
      isFillViewport = true
      setBackgroundColor(Color.rgb(247, 248, 252))
      setOnApplyWindowInsetsListener { view, insets ->
        view.setPadding(0, insets.systemWindowInsetTop, 0, insets.systemWindowInsetBottom)
        insets
      }
    }
    page = column().apply {
      gravity = Gravity.CENTER_VERTICAL
      setPadding(dp(22), dp(12), dp(22), dp(16))
    }
    scroll.addView(page)
    setContentView(scroll)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    refresh()
  }

  override fun onResume() {
    super.onResume()
    visible = this
    refresh()
  }

  override fun onPause() {
    if (visible === this) visible = null
    handler.removeCallbacksAndMessages(null)
    super.onPause()
  }

  fun refresh() {
    handler.removeCallbacksAndMessages(null)
    val alarm = engine.current
    if (alarm == null) {
      finishAndRemoveTask()
      return
    }
    val id = alarm.getString("id")
    val ring = engine.ringing != null
    if (ring && !RingService.running) engine.startService()
    val key = if (ring) "ring:$id" else "check:$id"
    if (screen != key) {
      screen = key
      page.removeAllViews()
      if (ring) challenge(alarm) else checkAwake(id)
    } else if (!ring) {
      page.removeAllViews()
      checkAwake(id)
    }
  }

  private fun challenge(alarm: JSONObject) {
    // Once the page is open, leave a quiet return path in the shade.
    if (RingService.running) {
      getSystemService(NotificationManager::class.java)!!.notify(
        AlarmAlerts.RING_ID, AlarmAlerts.ring(this, alarm, answering = true))
    }
    val id = alarm.getString("id")
    val target = alarm.getInt("questionCount")
    val level = alarm.getString("difficulty")
    streak = 0
    digits = ""
    question = Calculation.make(level)
    label("快醒醒！   /   闹铃响了", 14, blue, true)
    label(alarm.optString("label").ifBlank { "起床啦" }.take(36), 28, ink, true, 8).maxLines = 2
    val progress = label("", 16, blue, true, 14).apply {
      background = rounded(pale)
      setPadding(0, dp(12), 0, dp(12))
    }
    val expression = label("", 25, ink, true, 18)
    val display = label("", 30, ink, true, 10).apply {
      background = rounded(Color.WHITE)
      setPadding(0, dp(10), 0, dp(10))
    }
    val hint = label("连续答对才能停铃，答错后重新计数", 13, muted, false, 10)
    fun update() {
      progress.text = "连续答对  $streak / $target"
      expression.text = "${question!!.text} = ?"
      display.text = digits.ifEmpty { "输入答案" }
      display.setTextColor(if (digits.isEmpty()) Color.rgb(153, 160, 186) else ink)
    }
    fun submit() {
      if (digits.isEmpty() || screen != "ring:$id") return
      if (digits.toIntOrNull() == question!!.result) {
        streak++
        if (streak >= target) {
          if (!engine.complete(id)) { refresh(); return }
          val message = when {
            engine.checkAt(id) > 0 -> "闹铃已停止，五分钟后请确认清醒"
            alarm.optBoolean("antiOversleep") -> "闹铃已停止，请检查闹钟权限，清醒确认未安排"
            else -> "答题完成，早上好！"
          }
          Toast.makeText(this, message, Toast.LENGTH_LONG).show()
          refresh()
          return
        }
        hint.text = "答对了，继续！"
        hint.setTextColor(blue)
      } else {
        streak = 0
        hint.text = "答错了，从第一题重新开始"
        hint.setTextColor(Color.rgb(193, 46, 70))
      }
      digits = ""
      question = Calculation.make(level)
      update()
    }
    update()
    for (row in listOf("123", "456", "789", "清0⌫")) {
      val keys = LinearLayout(this)
      page.addView(keys, block(6))
      for (key in row) {
        val button = key(if (key == '清') "清空" else key.toString(), false) {
          digits = when (key) {
            '清' -> ""
            '⌫' -> digits.dropLast(1)
            else -> if (digits.length < 5) digits + key else digits
          }
          update()
        }
        keys.addView(button, LinearLayout.LayoutParams(0, dp(52), 1f).apply { setMargins(dp(3), 0, dp(3), 0) })
      }
    }
    page.addView(key("提交答案  →", true) { submit() }, block(12))
  }

  private fun checkAwake(id: String) {
    val deadline = engine.checkAt(id) + AlarmTiming.CHECK_WINDOW
    label("快醒醒！   /   防赖床", 14, blue, true)
    label("还清醒吗？", 32, ink, true, 16)
    label("五分钟过去了，确认一下你已经离开被窝。", 17, muted, false, 16)
    val timer = label("", 22, blue, true, 36)
    page.addView(key("我已经清醒了", true) {
      if (engine.confirm(id)) {
        Toast.makeText(this, "确认完成，祝你今天顺利。", Toast.LENGTH_SHORT).show()
        refresh()
      } else timer.text = "确认已超时，准备再次响铃"
    }, block(24))
    fun tick() {
      val seconds = (deadline - System.currentTimeMillis() + 999) / 1000
      timer.text = if (seconds > 0) String.format(Locale.CHINA, "%d 秒后再次响铃", seconds) else "准备再次响铃"
      if (seconds <= 0 && engine.ringing != null) refresh() else handler.postDelayed({ tick() }, 500)
    }
    tick()
  }

  private fun dp(n: Int) = (resources.displayMetrics.density * n).toInt()
  private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
  private fun block(margin: Int) = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(margin) }
  private fun rounded(tint: Int) = GradientDrawable().apply { setColor(tint); cornerRadius = dp(16).toFloat() }
  private fun label(value: String, size: Int, tint: Int, bold: Boolean, margin: Int = 0) =
    TextView(this).apply {
      text = value
      gravity = Gravity.CENTER
      textSize = size.toFloat()
      setTextColor(tint)
      if (bold) setTypeface(Typeface.DEFAULT, Typeface.BOLD)
      page.addView(this, block(margin))
    }
  private fun key(value: String, primary: Boolean, action: () -> Unit) = TextView(this).apply {
    text = value
    gravity = Gravity.CENTER
    textSize = if (primary || value == "清空") 17f else 23f
    setTextColor(if (primary) Color.WHITE else ink)
    setTypeface(Typeface.DEFAULT, Typeface.BOLD)
    background = rounded(if (primary) blue else Color.WHITE)
    minimumHeight = dp(56)
    isFocusable = true
    setOnClickListener { action() }
    setOnTouchListener { view, event ->
      view.alpha = if (event.action == android.view.MotionEvent.ACTION_DOWN) 0.65f else 1f
      false
    }
  }
}
