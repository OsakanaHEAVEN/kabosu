package jp.kabosu.engine

import java.time.OffsetDateTime
import org.junit.Assert.*
import org.junit.Test

class SpectrumTest {
    private val ids = (1..1000).map { it.toString() }.toSet()
    private fun sample(n: Int, level: Level) = Snapshot(ids.take(n).associateWith { Progress(it, spectrum = level) })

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
        val first = sample(10, Level.NEW.answer(true, false, false))
        val d = first.distribution(ids)
        assertEquals(listOf(0,0,10,0), d.counts)
        assertEquals(.01f, d.fraction(10f))
        val next = ids.take(5).fold(first) { acc, id ->
            val p = acc.progress(id)
            acc.withProgress(p.copy(spectrum = p.spectrum.answer(true, false, false)))
        }
        assertEquals(listOf(0,5,5,0), next.distribution(ids).counts)
        assertEquals(10, next.distribution(ids).learned)
    }

    @Test fun missesAndRetries() {
        for (level in Level.entries) {
            val down = level.answer(false, false, false)
            assertEquals(Level.WEAK, down)
            assertEquals(Level.WEAK, down.answer(true, false, true))
            assertEquals(Level.FAINT, down.answer(true, false, false))
            assertEquals(level, level.answer(true, true, false))
            assertEquals(level, level.answer(true, false, true))
        }
        val retry = Level.NEW.answer(false, false, false).answer(true, true, false)
        assertEquals(listOf(0,0,0,10), sample(10,retry).distribution(ids).counts)
    }

    @Test fun fullAndDemotion() {
        val all = sample(ids.size, Level.PERFECT)
        val d = all.distribution(ids)
        assertEquals(1f, d.fraction(d.counts.first().toFloat()))
        assertEquals(listOf(1000,0,0,0), d.counts)
        val p = all.progress("1")
        val down = all.withProgress(p.copy(spectrum = p.spectrum.answer(false,false,false))).distribution(ids)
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
}
