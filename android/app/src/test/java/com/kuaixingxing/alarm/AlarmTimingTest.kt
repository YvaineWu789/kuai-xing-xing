package com.kuaixingxing.alarm

import java.time.ZonedDateTime
import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Test

class AlarmTimingTest {
  private fun next(start: String, end: String, days: Set<Int> = emptySet()) {
    val current = ZonedDateTime.parse(start)
    val next = AlarmTiming.next(7, 0, days, current.toInstant().toEpochMilli(),
      TimeZone.getTimeZone(current.zone))
    assertEquals(ZonedDateTime.parse(end).toInstant().toEpochMilli(), next)
  }

  @Test fun weekdaysAndBoundaries() {
    next("2026-12-04T07:00:00+08:00", "2026-12-07T07:00:00+08:00", (1..5).toSet())
    next("2026-12-06T06:59:59Z", "2026-12-06T07:00:00Z", setOf(0))
    next("2026-12-06T07:00:00Z", "2026-12-13T07:00:00Z", setOf(0))
    next("2026-12-31T23:59:59Z", "2027-01-01T07:00:00Z")
  }

  @Test fun daylightSavingKeepsLocalHour() {
    next("2026-03-07T22:00:00-05:00[America/New_York]", "2026-03-08T07:00:00-04:00")
    next("2026-10-31T08:00:00-04:00[America/New_York]", "2026-11-01T07:00:00-05:00")
  }

  @Test fun everyLockScreenQuestionIsSolvable() {
    for (level in listOf("简单", "普通", "困难")) repeat(1000) {
      val q = Calculation.make(level)
      val (a, b, c, d) = Regex("[0-9]+").findAll(q.text).map { it.value.toInt() }.toList()
      val (answer, flat) = when (level) {
        "简单" -> if (q.text.substringAfter('(').substringBefore(')').contains('+'))
          (a - (b + c) + d) to (a - b + c + d)
        else (a - (b - c) + d) to (a - b - c + d)
        "普通" -> ((a + b) * c - d) to (a + b * c - d)
        else -> (a * (b + c) - d) to (a * b + c - d)
      }
      assertEquals(q.text, answer, q.result)
      assertNotEquals(q.text, flat, q.result)
      assertTrue(q.result in 1..99999)
    }
  }
}
