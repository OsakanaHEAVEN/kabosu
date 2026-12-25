package jp.kabosu.engine

import java.time.OffsetDateTime
import org.junit.Assert.*
import org.junit.Test

class SpectrumTest {
    private val ids = (1..1000).map { it.toString() }.toSet()
    private fun sample(n: Int, level: Level) = Snapshot(ids.take(n).associateWith { Progress(it, state = when (level) {
        Level.NEW -> State.unlearned
        Level.WEAK -> State.weak
        Level.PERFECT -> State.graduated
        else -> State.learning
    }, spectrum = level) })

    @Test fun emptyAndChangingCatalog() {
        for (n in listOf(0, 100, 1000, 1500)) {
            val catalog = (1..n).map { it.toString() }.toSet()
            val blank = Snapshot().distribution(catalog)
            assertEquals(n, blank.total)
            assertEquals(listOf(0,0,0,0), blank.counts)
            assertEquals(0f, blank.fraction(0f))
            val d = sample(10, Level.FAINT).withProgress(Progress("obsolete", spectrum = Level.PERFECT)).distribution(catalog)
            assertEquals(if (n == 0) 0f else 10f/n, d.fraction(d.learned.toFloat()))
        }
    }

    @Test fun tenFirstAnswersAndFivePromotions() {
        val first = sample(10, Level.FAINT)
        val d = first.distribution(ids)
        assertEquals(listOf(0,0,10,0), d.counts)
        assertEquals(.01f, d.fraction(10f))
        val next = ids.take(5).fold(first) { acc, id ->
            val p = acc.progress(id)
            acc.withProgress(p.copy(spectrum = Level.FAMILIAR))
        }
        assertEquals(listOf(0,5,5,0), next.distribution(ids).counts)
        assertEquals(10, next.distribution(ids).learned)
    }

    @Test fun oldStreakDoesNotOverrideTheGraduationState() {
        val state = Snapshot().withProgress(Progress("1", State.learning, spectrum = Level.PERFECT))
        assertEquals(Mastery.ALMOST, state.progress("1").mastery)
        assertEquals(listOf(0,1,0,0), state.distribution(ids).counts)
        assertEquals(Level.PERFECT, state.progress("1").spectrum)
    }

    @Test fun fullAndDemotion() {
        val all = sample(ids.size, Level.PERFECT)
        val d = all.distribution(ids)
        assertEquals(1f, d.fraction(d.counts.first().toFloat()))
        assertEquals(listOf(1000,0,0,0), d.counts)
        val p = all.progress("1")
        val down = all.withProgress(p.copy(state = State.weak, spectrum = Level.WEAK)).distribution(ids)
        assertEquals(listOf(999,0,0,1), down.counts)
        assertEquals(ids.size, down.learned)
    }

    @Test fun legacyAndRoundTrip() {
        val legacy = """{"sense_id":"x","state":"graduated","confirm_due_date":"2027-01-01","total_answered":2,"total_correct":2}"""
        val p = kabosuJson.decodeFromString<Progress>(legacy)
        assertEquals(Level.FAINT, p.spectrum)
        assertEquals(Level.WEAK, kabosuJson.decodeFromString<Progress>(legacy.replace("correct\":2","correct\":1")).spectrum)
        val saved = Snapshot().withProgress(p.copy(spectrum = Level.FAMILIAR))
        repeat(2) {
            val read = ProgressTransfer.read(ProgressTransfer.export(saved, OffsetDateTime.now()))
            assertEquals(saved, read)
            assertEquals(State.graduated, read.progress("x").state)
            assertEquals("2027-01-01", read.progress("x").confirm_due_date)
        }
    }

    @Test fun offlineV2HistoryAndOldExportsSurvive() {
        val data = """{
          "progress_schema_version":2,"exported_at":"2026-12-15T12:00+09:00",
          "chapters_unlocked":[1,2],"speeds":{"en_ja":[950,1200]},
          "senses":[{"sense_id":"x","state":"learning","spectrum":"FAMILIAR",
            "baseline":"FAINT","anchor":42,"interval_days":90,"memory":{"day":123},
            "migrated":true,"total_answered":4,"total_correct":3,"bookmarked":true}],
          "daily":[{"date":"2026-12-15","am_answered":4,"deferred":[1],
            "attempts":[{"ms":1000}],"tests":[{"correct":15}]}]
        }"""
        for (version in listOf(1, 2)) {
            val before = ProgressTransfer.read(data.replace("version\":2", "version\":$version"))
            val after = ProgressTransfer.read(ProgressTransfer.export(before, OffsetDateTime.now()))
            assertEquals(before, after)
            assertEquals(Level.FAMILIAR, after.progress("x").level)
            assertTrue(after.progress("x").bookmarked)
            assertEquals(42L, after.progress("x").anchor)
            assertEquals(1, after.day("2026-12-15").attempts.size)
            assertEquals(1, after.day("2026-12-15").tests.size)
            assertEquals(listOf(950L, 1200L), after.speeds["en_ja"])
        }
    }
}
