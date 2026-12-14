package jp.kabosu.learn

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID
import jp.kabosu.engine.Answer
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
