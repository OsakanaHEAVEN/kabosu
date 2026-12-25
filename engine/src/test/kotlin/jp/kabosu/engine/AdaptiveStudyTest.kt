package jp.kabosu.engine

import java.io.File
import java.time.Clock
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneOffset
import kotlin.random.Random
import org.junit.Assert.*
import org.junit.Test

/** Exercise the production planner, question draws and grading together. */
class AdaptiveStudyTest {
    private companion object {
        val book = Curriculum.load(File(System.getProperty("curriculum")).listFiles()!!
            .filter { it.extension == "json" }.sorted().map { it.readText() })
        val first = book.senses.first().sense_id
        val normal = StudyOptions(mode = Mode.CHOICE, alternateDirections = true, amGoal = 50, pmGoal = 50)
        val start = OffsetDateTime.parse("2026-12-31T08:00:00+09:00")
        // Keep only one active target without restricting the automatic scheduler.
        val oneTarget = Snapshot(progress = book.senses.drop(1).associate {
            it.sense_id to Progress(it.sense_id, State.graduated, confirm_due_date = "2030-01-01")
        })
    }

    private class Learner(seed: Int, var state: Snapshot = Snapshot()) {
        private val draws = Random(seed)
        private var previous: String? = null
        val everPerfect = mutableSetOf<String>()
        private fun at(time: OffsetDateTime) = StudyEngine(book, Clock.fixed(time.toInstant(), ZoneOffset.UTC), draws)
        var engine = at(start)

        fun restart(time: OffsetDateTime) {
            engine = at(time)
            previous = null
        }

        fun play(
            initial: Session = checkNotNull(engine.start(state, normal).session),
            pick: (Question) -> Int = { it.correctIndex }
        ) {
            var session = initial
            while (!session.done) {
                val question = engine.question(state, session)
                val id = question.sense.sense_id
                if (session.settings.automatic) assertNotEquals("Consecutive automatic questions", previous, id)
                previous = id
                val selected = pick(question)
                val outcome = if (selected == question.correctIndex) Answer.CORRECT else Answer.WRONG
                val turn = engine.answer(state, session, question, outcome, 1200, selected)
                state = turn.snapshot
                session = turn.session
                if (state.progress(id).level == Level.PERFECT) everPerfect += id
            }
        }
    }

    @Test fun fastUniformGuessingRarelyProducesEvenTemporaryMastery() {
        var reached = 0
        var perfect = 0
        var correct = 0
        val seeds = 8
        repeat(seeds) { seed ->
            val learner = Learner(seed)
            val guesses = Random(seed + 10_000)
            repeat(28) { day ->
                learner.restart(start.plusDays(day.toLong()))
                repeat(10) { learner.play { guesses.nextInt(it.options.size) } }
            }
            assertTrue(learner.state.progress.size > 100)
            reached += learner.state.progress.size
            perfect += learner.everPerfect.size
            correct += learner.state.progress.values.sumOf { it.total_correct }
        }
        assertTrue(correct.toDouble() / (seeds * 2800) in 0.225..0.275)
        assertTrue("Ever perfect: $perfect / $reached", perfect * 100 < reached)
    }

    @Test fun onePersistentMissDoesNotBlockTheFinalChapterOrCrowdOutNewWords() {
        repeat(4) { seed ->
            val learner = Learner(seed)
            for (batch in 1..115) {
                val session = learner.engine.start(learner.state, normal).session ?: break
                learner.play(session) { q ->
                    if (q.sense.sense_id == first) (q.correctIndex + 1) % 4 else q.correctIndex
                }
            }
            assertEquals(book.byId.keys, learner.state.progress.keys)
            val hard = learner.state.progress(first)
            assertEquals(State.weak, hard.state)
            assertTrue(hard.total_answered in 2..60)
            assertTrue(learner.state.progress.values.all { it.sense_id == first || it.total_answered == 1 })
        }
    }

    @Test fun fullPassEndsWithoutSameDayMasteryEvenWithExtraTargetedPractice() {
        repeat(4) { seed ->
            val learner = Learner(seed)
            repeat(100) { learner.play() }
            assertEquals(1000, learner.state.progress.size)
            assertEquals(1000, learner.state.day(start.toLocalDate().toString()).new_introduced)
            assertTrue(learner.engine.start(learner.state, normal).finished)
            val explicit = normal.copy(onlyIds = setOf(first))
            repeat(10) { learner.play(checkNotNull(learner.engine.start(learner.state, explicit).session)) }
            assertEquals(11, learner.state.progress(first).total_answered)
            assertEquals(1, learner.state.progress(first).recall.spaced)
            assertTrue(learner.everPerfect.isEmpty())
            assertTrue(learner.state.progress.values.none { it.mastery == Mastery.KNOWN })
        }
    }

    @Test fun aNewCalendarDateAloneDoesNotTurnFreshMemoryIntoAnotherRetrieval() {
        val learner = Learner(33)
        val midnight = OffsetDateTime.parse("2027-01-01T00:00:00+09:00")
        learner.restart(midnight.minusMinutes(1))
        val explicit = normal.copy(onlyIds = setOf(first))
        learner.play(checkNotNull(learner.engine.start(learner.state, explicit).session))
        val crossing = checkNotNull(learner.engine.start(learner.state, explicit).session)
        learner.restart(midnight.plusMinutes(1))
        learner.play(crossing)
        assertEquals(2, learner.state.day("2026-12-31").pm_answered)
        assertEquals(0, learner.state.day("2027-01-01").answered)
        assertEquals(1, learner.state.progress(first).recall.spaced)
        learner.restart(midnight.plusDays(1))
        learner.play(checkNotNull(learner.engine.start(learner.state, explicit).session))
        assertEquals(2, learner.state.progress(first).recall.spaced)
    }

    @Test fun aShortOvernightGapDefersTheOnlyDueWordAfterOneSuccess() {
        val learner = Learner(23, oneTarget)
        learner.restart(start.withHour(23).withMinute(59))
        learner.play { (it.correctIndex + 1) % 4 }
        assertEquals("2027-01-01", learner.state.progress(first).due_date)
        learner.restart(start.plusDays(1))
        learner.play()
        val p = learner.state.progress(first)
        assertEquals(0, p.recall.spaced)
        assertEquals("2027-01-02", p.due_date)
        assertTrue(learner.engine.start(learner.state, normal).finished)
        learner.restart(start.plusDays(2))
        learner.play()
        assertEquals(1, learner.state.progress(first).recall.spaced)
    }

    @Test fun dateRolloverDoesNotImmediatelyRepeatRecentMissesWhenThereAreAlternatives() {
        repeat(8) { seed ->
            val learner = Learner(seed)
            learner.restart(start.withHour(23).withMinute(59))
            val evening = checkNotNull(learner.engine.start(learner.state, normal).session)
            learner.play(evening) { (it.correctIndex + 1) % 4 }
            val recent = evening.slots.takeLast(3).map { it.id }
            learner.restart(start.plusDays(1))
            val morning = checkNotNull(learner.engine.start(learner.state, normal).session)
            assertTrue(morning.slots.take(3).none { it.id in recent })
        }
    }

    @Test fun graduatedSenseReturnsWhenDueAndALapseReopensIt() {
        repeat(4) { seed ->
            val learner = Learner(seed, oneTarget)
            for (attempt in 1..20) {
                learner.play()
                val p = learner.state.progress(first)
                if (p.state == State.graduated) break
                learner.restart(start.with(LocalDate.parse(checkNotNull(p.due_date))))
            }
            val known = learner.state.progress(first)
            assertEquals(Level.PERFECT, known.level)
            assertTrue(known.recall.spaced >= 5 && known.recall.direct >= 4)
            val due = start.with(LocalDate.parse(checkNotNull(known.confirm_due_date)))
            learner.restart(due.minusDays(1))
            assertTrue(learner.engine.start(learner.state, normal).finished)
            learner.restart(due)
            learner.play { (it.correctIndex + 1) % 4 }
            val forgotten = learner.state.progress(first)
            assertEquals(Mastery.WEAK, forgotten.mastery)
            assertNull(forgotten.confirm_due_date)
            assertEquals(0, forgotten.recall.spaced)
            learner.restart(due.plusDays(1))
            assertEquals(first, learner.engine.start(learner.state, normal).session?.slots?.first()?.id)
        }
    }
}
