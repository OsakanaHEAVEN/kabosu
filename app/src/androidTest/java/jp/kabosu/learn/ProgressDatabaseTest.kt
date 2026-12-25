package jp.kabosu.learn

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID
import jp.kabosu.engine.Answer
import jp.kabosu.engine.Mode
import jp.kabosu.engine.Session
import jp.kabosu.engine.distribution
import jp.kabosu.engine.ProgressTransfer
import jp.kabosu.engine.Snapshot
import jp.kabosu.engine.StudyEngine
import jp.kabosu.engine.StudyOptions
import kotlin.random.Random
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ProgressDatabaseTest {
    @Test fun frozenOptionsAndMarksSurviveRestartAndLatePause() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "checkpoint-" + UUID.randomUUID() + ".db"
        val curriculum = context.assets.loadCurriculum()
        val engine = StudyEngine(curriculum, Clock.systemUTC(), Random(7))
        val state = Snapshot()
        val planned = engine.start(state, StudyOptions(mode = Mode.CHOICE, size = 100)).session!!
        val session = planned.copy(slots = planned.slots.filter { it.choices?.correctIndex == 3 }.take(2))
        val first = engine.question(state, session)
        assertTrue(first.absent)
        val saved = QuizCheckpoint("paused", SavedRound(session), state.distribution(curriculum.byId.keys), false)
        var database = ProgressDatabase.open(context, name)
        try {
            var repo = ProgressRepository(database)
            repo.saveCheckpoint(saved)
            repo.pause(saved.id, -1, 1370L, 550L)
            database.close()
            database = ProgressDatabase.open(context, name)
            repo = ProgressRepository(database)
            val restarted = StudyEngine(curriculum, Clock.systemUTC(), Random(99))
            val quiz = repo.checkpoint()!!.restore(restarted)
            assertEquals(first, quiz.question)
            assertEquals(1370L, quiz.spentBeforePause)
            val write = repo.record<Session>(saved.id, 0, resume = {
                saved.copy(round = SavedRound(it), feedback = true)
            }) {
                val next = restarted.answer(it, quiz.session, quiz.question, Answer.CORRECT, 1800L, 3)
                next.snapshot to next.session
            }!!
            repo.pause(saved.id, -1, 9000L, 550L)
            assertNull(repo.record<Unit>(saved.id, 0) { error("Double tap") })
            database.close()
            database = ProgressDatabase.open(context, name)
            repo = ProgressRepository(database)
            val feedback = repo.checkpoint()!!.restore(restarted)
            assertEquals(0L, feedback.spentBeforePause)
            assertEquals(write.second, feedback.session)
            assertTrue(feedback.result!!.correct)
            assertEquals(1, repo.read().progress(first.sense.sense_id).total_answered)
            repo.record<Unit>(saved.id, 1, resume = { saved.copy(round = SavedRound(write.second)) }) { it to Unit }
            assertEquals(engine.question(write.first, write.second), repo.checkpoint()!!.restore(restarted).question)
        } finally {
            database.close()
            context.deleteDatabase(name)
        }
        Unit
    }

    @Test fun answerIsDurableAndDuplicateWriteIsIgnored() = runBlocking {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-" + UUID.randomUUID() + ".db"
        val curriculum = context.assets.loadCurriculum()
        assertEquals(1000, curriculum.senses.size)
        val engine = StudyEngine(curriculum, Clock.fixed(Instant.parse("2026-12-10T23:00:00Z"), ZoneOffset.UTC), Random(1))
        var database = ProgressDatabase.open(context, name)
        try {
            var repository = ProgressRepository(database)
            val session = checkNotNull(engine.start(Snapshot(), StudyOptions()).session)
            val question = engine.question(Snapshot(), session)
            val result = checkNotNull(repository.record("session", 0) { current ->
                val next = engine.answer(current, session, question, Answer.WRONG, 1200)
                next.snapshot to next.session
            })
            assertNull(repository.record<Unit>("session", 0) { error("Duplicate write executed") })
            database.close()

            database = ProgressDatabase.open(context, name)
            repository = ProgressRepository(database)
            val restored = repository.read()
            assertEquals(result.first, restored)
            assertEquals(1, restored.day("2026-12-11").am_answered)
            assertEquals(1, restored.carry.size)
            assertNull(repository.record<Unit>("session", 0) { error("Duplicate write after restart executed") })
            val backup = ProgressTransfer.export(restored, engine.now())
            repository.replace(Snapshot())
            assertEquals(Snapshot(), repository.read())
            repository.replace(ProgressTransfer.read(backup))
            assertEquals(restored, repository.read())
        } finally {
            database.close()
            context.deleteDatabase(name)
        }
        Unit
    }
}
