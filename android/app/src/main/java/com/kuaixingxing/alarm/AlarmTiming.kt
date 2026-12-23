package com.kuaixingxing.alarm

import java.util.Calendar
import java.util.TimeZone

object AlarmTiming {
  const val CHECK_DELAY = 300_000L
  const val CHECK_WINDOW = 60_000L

  // JS uses Sunday = 0. Advance calendar dates, not fixed 24-hour intervals.
  fun next(hour: Int, minute: Int, days: Set<Int>, after: Long,
           zone: TimeZone = TimeZone.getDefault()): Long {
    require(hour in 0..23 && minute in 0..59 && days.all { it in 0..6 })
    val day = Calendar.getInstance(zone).apply { timeInMillis = after }
    repeat(8) {
      if (days.isEmpty() || day.get(Calendar.DAY_OF_WEEK) - 1 in days) {
        val candidate = (day.clone() as Calendar).apply {
          set(Calendar.HOUR_OF_DAY, hour)
          set(Calendar.MINUTE, minute)
          set(Calendar.SECOND, 0)
          set(Calendar.MILLISECOND, 0)
        }
        if (candidate.timeInMillis > after) return candidate.timeInMillis
      }
      day.add(Calendar.DAY_OF_MONTH, 1)
    }
    error("Invalid week")
  }
}

data class Calculation(val text: String, val result: Int) {
  companion object {
    fun make(level: String): Calculation {
      if (level == "简单") {
        val b = (2..9).random()
        val c = (1..b).random()
        val d = (1..9).random()
        val add = (0..1).random() == 1
        val inner = if (add) b + c else b - c
        val a = inner + (1..10).random()
        return Calculation("$a − ($b ${if (add) "+" else "−"} $c) + $d", a - inner + d)
      }
      val hard = level == "困难"
      val a = (2..if (hard) 9 else 6).random()
      val b = (2..if (hard) 30 else 20).random()
      val c = (2..if (hard) 30 else 20).random()
      val product = (b + c) * a
      val d = (1..minOf(product - 1, if (hard) 40 else 20)).random()
      return Calculation(if (hard) "$a × ($b + $c) − $d" else "($b + $c) × $a − $d", product - d)
    }
  }
}
