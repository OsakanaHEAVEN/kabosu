package jp.kabosu.engine

import java.io.File
import java.time.Clock
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import kotlin.random.Random
import org.junit.Assert.*
import org.junit.Test

class AcceptanceTest {
    private class TestClock(
        private val instant: () -> Instant,
        private val zone: ZoneId = ZoneOffset.UTC
    ) : Clock() {
        override fun instant() = instant.invoke()
        override fun getZone() = zone
        override fun withZone(zone: ZoneId) = TestClock(instant, zone)
    }

    private val curriculum = Curriculum.load(File(System.getProperty("curriculum")).listFiles()!!
        .filter { it.extension == "json" }.sorted().map { it.readText() })
    private var time = Instant.parse("2026-12-10T23:00:00Z")
    private val engine = StudyEngine(curriculum, TestClock({ time }), Random(2026))
    private val id = curriculum.senses.first().sense_id
    private val options = StudyOptions()

    private fun at(value: String) { time = OffsetDateTime.parse(value).toInstant() }
    private fun start(snapshot: Snapshot, settings: StudyOptions = options) =
        checkNotNull(engine.start(snapshot, settings).session)

    private fun answer(snapshot: Snapshot, session: Session, outcome: Answer = Answer.CORRECT, elapsed: Long = 9000) =
        engine.answer(snapshot, session, engine.question(snapshot, session), outcome, elapsed)

    private fun answerInFormat(snapshot: Snapshot, format: Format, outcome: Answer = Answer.CORRECT,
        elapsed: Long = 1000): Snapshot {
        val session = Session(options.copy(mode = Mode.CHOICE), engine.date(), engine.isAm(), listOf(Slot(id, format)))
        return answer(snapshot, session, outcome, elapsed).snapshot
    }

    @Test fun acceptance01FirstDayQuota() {
        var snapshot = Snapshot()
        for (hour in listOf("08", "13")) {
            at("2026-12-11T" + hour + ":00:00+09:00")
            repeat(10) {
                var session = start(snapshot)
                assertEquals(10, session.slots.size)
                while (!session.done) {
                    val turn = answer(snapshot, session)
                    snapshot = turn.snapshot
                    session = turn.session
                }
            }
        }
        val day = snapshot.day("2026-12-11")
        assertEquals(100, day.am_answered)
        assertEquals(100, day.pm_answered)
        assertEquals(100, day.am_new)
        assertEquals(200, day.new_introduced)
        assertTrue(day.quota_met)
        assertEquals(200, snapshot.progress.values.sumOf { it.total_answered })
    }

    @Test fun acceptance02DueReviewBeforeNew() {
        val old = curriculum.senses[1].sense_id
        val weak = curriculum.senses[2].sense_id
        val snapshot = Snapshot().withProgress(Progress(old, State.learning, due_date = "2026-12-10"))
            .withProgress(Progress(weak, State.weak, due_date = "2026-12-10"))
        assertEquals(listOf(weak, old, id), start(snapshot).slots.take(3).map { it.id })
    }

    @Test fun acceptance03RetrySurvivesUntilSeparatedByOtherQuestions() {
        val wrong = answer(Snapshot(), start(Snapshot()), Answer.WRONG)
        var state = wrong.snapshot
        assertEquals(listOf(id), state.carry.map { it.sense_id })
        repeat(2) {
            var next = start(state)
            assertTrue(next.slots.none { it.id == id })
            while (!next.done) {
                val turn = answer(state, next)
                state = turn.snapshot
                next = turn.session
            }
        }
        val review = start(state)
        assertEquals(id, review.slots.first().id)
        state = answer(state, review).snapshot
        assertTrue(state.carry.isEmpty())
        assertEquals(State.weak, state.progress(id).state)
        assertEquals("2026-12-12", state.progress(id).due_date)
    }

    @Test fun acceptance04QuotaCalendarAndCountedAnswers() {
        at("2026-12-11T11:59:59+09:00")
        val snapshot = answer(Snapshot(), start(Snapshot(), options.copy(mode = Mode.CARD)), Answer.CARD_KNOWN).snapshot
        assertTrue(snapshot.daily.isEmpty())
        assertEquals(1000, engine.eligible(snapshot, options).size)
        assertTrue(snapshot.daily.isEmpty())
        val morning = start(snapshot)
        at("2026-12-11T12:00:00+09:00")
        val skipped = answer(snapshot, morning, Answer.UNKNOWN)
        val late = answer(skipped.snapshot, skipped.session, Answer.TIMEOUT, 40000)
        assertEquals(2, late.snapshot.day("2026-12-11").am_answered)
        val pm = start(late.snapshot)
        at("2026-12-12T00:00:00+09:00")
        val evening = answer(late.snapshot, pm, Answer.UNKNOWN)
        assertEquals(1, evening.snapshot.day("2026-12-11").pm_answered)
        val next = answer(evening.snapshot, start(evening.snapshot), Answer.UNKNOWN)
        assertEquals(1, next.snapshot.day("2026-12-12").am_answered)
    }

    @Test fun acceptance05SupplementAndEarlyCompletion() {
        var snapshot = Snapshot(progress = curriculum.byId.keys.associateWith {
            Progress(it, State.learning, interval_days = 3, due_date = "2026-12-14")
        })
        var session = start(snapshot, options.copy(size = 100, reviewStage = true))
        repeat(100) {
            val turn = answer(snapshot, session)
            snapshot = turn.snapshot
            session = turn.session
        }
        assertTrue(session.done)
        assertEquals(100, session.results.map { it.question.sense.sense_id }.distinct().size)
        assertEquals(100, snapshot.day("2026-12-11").am_answered)
        val allKnown = Snapshot(progress = curriculum.byId.keys.associateWith {
            Progress(it, State.graduated, confirm_due_date = "2027-01-10")
        })
        val finish = engine.start(allKnown, options)
        assertTrue(finish.finished)
        assertNull(finish.session)
        assertTrue(finish.snapshot.day("2026-12-11").quota_met)
        assertEquals(0, finish.snapshot.day("2026-12-11").answered)
        val limited = Snapshot().withDay(Daily("2026-12-11", am_answered = 97))
        assertEquals(3, start(limited).slots.size)
    }

    @Test fun acceptance06SameDayAndCardCannotGraduate() {
        val first = answerInFormat(Snapshot(), Format.en_ja)
        val repeated = answerInFormat(first, Format.en_ja)
        val card = answerInFormat(repeated, Format.card, Answer.CARD_KNOWN)
        assertEquals(State.learning, card.progress(id).state)
        assertEquals(first.progress(id).recall.spaced, card.progress(id).recall.spaced)
        assertEquals(1, answerInFormat(card, Format.cloze).progress(id).recall.spaced)
        assertEquals(emptySet<Format>(), answerInFormat(card, Format.cloze, Answer.WRONG).progress(id).fast_correct_formats)
    }

    @Test fun acceptance07LegacyGraduationChecks() {
        val graduate = Snapshot().withProgress(Progress(id, State.graduated, confirm_due_date = "2027-01-10"))
        assertTrue(start(graduate).slots.none { it.id == id })
        at("2027-01-10T09:00:00+09:00")
        assertEquals(id, start(graduate).slots.first().id)
        assertEquals("2027-03-11", answerInFormat(graduate, Format.en_ja).progress(id).confirm_due_date)
        val failed = answerInFormat(graduate, Format.en_ja, Answer.WRONG).progress(id)
        assertEquals(State.weak, failed.state)
        assertEquals(1, failed.interval_days)
        assertEquals("2027-01-11", failed.due_date)
    }

    @Test fun acceptance08EveryChapterAndScopeAvailableWithoutTests() {
        val state = Snapshot().withProgress(Progress(id, State.weak, bookmarked = true))
        assertEquals(100, engine.eligible(state, options.copy(chapter = 10)).size)
        assertEquals(10, start(state, options.copy(chapter = 10)).slots.size)
        for (scope in listOf(Scope.SAVED, Scope.WEAK)) {
            assertEquals(id, start(state, options.copy(scope = scope)).slots.single().id)
        }
        assertEquals(999, engine.eligible(state, options.copy(scope = Scope.NEW)).size)
    }

    @Test fun acceptance09FirstTimeoutGracePeriod() {
        val first = start(Snapshot())
        val q = engine.question(Snapshot(), first)
        val stillOpen = engine.answer(Snapshot(), first, q, Answer.TIMEOUT, q.limitMs)
        assertTrue(stillOpen.session.results.isEmpty())
        val laterCorrect = engine.answer(Snapshot(), first, q, Answer.CORRECT, q.limitMs + 1)
        assertEquals(Grade.GOOD, laterCorrect.session.results.single().grade)
        val expired = engine.answer(Snapshot(), first, q, Answer.TIMEOUT, q.deadlineMs)
        assertEquals(State.weak, expired.snapshot.progress(id).state)
        assertEquals(0, expired.snapshot.progress(id).wrong_count)
        val second = answerInFormat(expired.snapshot, Format.en_ja, Answer.TIMEOUT, 10000)
        assertEquals(1, second.progress(id).wrong_count)
        assertEquals(2, second.day("2026-12-11").am_answered)
    }

    @Test fun acceptance10AnswerPosition() {
        var snapshot = Snapshot()
        var session = start(snapshot, options.copy(size = 100))
        val positions = mutableListOf<Int>()
        while (!session.done) {
            val q = engine.question(snapshot, session)
            positions += q.correctIndex
            val turn = engine.answer(snapshot, session, q, Answer.CORRECT, 5000)
            snapshot = turn.snapshot
            session = turn.session
        }
        assertEquals(100, positions.size)
        assertEquals((0..3).toSet(), positions.toSet())
        assertEquals(100, snapshot.day("2026-12-11").new_introduced)
    }

    @Test fun acceptance11CurriculumValidation() {
        assertEquals(1000, curriculum.senses.size)
        assertEquals((1..10).associateWith { 100 }, curriculum.chapters.mapValues { it.value.size })
        assertEquals((1..1000).map { "kabosu-s%04d".format(java.util.Locale.ROOT, it) }.toSet(), curriculum.byId.keys)
        val issue = curriculum.byHeadword.getValue("hw-issue")
        assertEquals(listOf("kabosu-s0019", "kabosu-s0101", "kabosu-s0102"), issue.map { it.sense_id })
        assertEquals(3, issue.map { it.prompt_en }.filterNotNull().distinct().size)
        assertEquals("minutes", curriculum.byId.getValue("kabosu-s0023").lemma)
        assertEquals("materials", curriculum.byId.getValue("kabosu-s0054").cloze?.answer)
        assertFalse("usually" in checkNotNull(curriculum.byId.getValue("kabosu-s0100").cloze).options)
        assertEquals(19, curriculum.senses.count { it.word_form_available })
        for (sense in curriculum.senses) {
            for (exercise in listOfNotNull(sense.cloze, sense.word_form)) {
                assertEquals(1, Regex("___").findAll(exercise.en).count())
                assertEquals(4, exercise.options.toSet().size)
                assertEquals(exercise.options[exercise.answer_index], exercise.answer)
                assertFalse(Regex("m\\s+arks|fig\\s+ures|[\\r\\n]| {2,}", RegexOption.IGNORE_CASE).containsMatchIn(exercise.en))
            }
        }
        val glosses = curriculum.senses.groupBy { it.lemma.lowercase() }
        fun units(meaning: String) = meaning.split('、', '／', '・').map { it.trim() }.toSet()
        val overlapping = curriculum.senses.flatMap { sense ->
            val target = units(sense.meaning_ja)
            val en = sense.distractors_en.filter { choice ->
                glosses[choice.lowercase()].orEmpty().any { it.pos == sense.pos && units(it.meaning_ja).any(target::contains) }
            }
            val ja = sense.distractors_ja.filter { units(it).any(target::contains) }
            (en + ja).map { sense.sense_id + " translation " + it }
        }
        val auditedAlternatives = listOf(
            Triple("013", "cloze", "annual"), Triple("015", "cloze", "employees"),
            Triple("022", "cloze", "cancel"), Triple("036", "cloze", "ship"),
            Triple("046", "cloze", "cancel"), Triple("065", "word_form", "contractor"),
            Triple("068", "word_form", "pay"), Triple("075", "word_form", "supported"),
            Triple("076", "cloze", "explain"), Triple("100", "cloze", "especially")
        ).mapNotNull { (suffix, field, choice) ->
            val sense = curriculum.byId["kabosu-s" + suffix.padStart(4, '0')] ?: return@mapNotNull null
            val exercise = if (field == "cloze") sense.cloze else sense.word_form
            if (suffix == "013" && exercise?.en == "The report is ___ by 5 p.m. Friday.") return@mapNotNull null
            if (suffix == "075" && exercise?.en?.contains("will ___") == true) return@mapNotNull null
            if (exercise != null && choice != exercise.answer && choice in exercise.options)
                sense.sense_id + " " + field + " " + choice else null
        }
        val defects = overlapping + auditedAlternatives
        assertTrue(defects.joinToString("\n"), defects.isEmpty())
    }

    @Test fun everyLedgerSenseCanBeListedAndAskedInBothDirections() {
        val available = Snapshot(unlocked = (1..10).toSet())
        for (chapter in 1..10) {
            val listed = curriculum.chapters.getValue(chapter).map { it.sense_id }
            val settings = options.copy(chapter = chapter, mode = Mode.CHOICE)
            val safeToAsk = engine.eligible(available, settings)
            assertEquals(listed, safeToAsk.map { it.sense_id })
            for (sense in safeToAsk) {
                for ((format, correct) in listOf(Format.en_ja to sense.meaning_ja, Format.ja_en to sense.englishAnswer)) {
                    val session = Session(settings.copy(direction = format), engine.date(), true,
                        listOf(Slot(sense.sense_id, format)))
                    val question = engine.question(available, session)
                    assertEquals(if (question.absent) "どれでもない" else correct, question.options[question.correctIndex])
                    assertEquals(!question.absent, correct in question.options)
                    assertEquals(4, question.options.distinct().size)
                }
            }
        }
    }

    @Test fun contextualSensesFallbackInMixAndStayOutOfExampleOnlySets() {
        val available = Snapshot(unlocked = (1..10).toSet())
        val newChapter = options.copy(chapter = 10, size = 20)
        assertTrue(engine.eligible(available, newChapter.copy(mode = Mode.CLOZE)).isEmpty())
        val session = start(available, newChapter)
        assertEquals(20, session.slots.size)
        assertTrue(session.slots.all { !it.format.sentence })
        val sense = curriculum.byId.getValue("kabosu-s1000")
        val retry = Session(newChapter, engine.date(), true, listOf(Slot(sense.sense_id, Format.cloze, retry = true)))
        val known = available.withProgress(Progress(sense.sense_id, last_format = Format.en_ja))
        assertEquals(Format.ja_en, engine.question(known, retry).format)
    }

    @Test fun acceptance12ProgressTransfer() {
        val snapshot = answerInFormat(Snapshot(), Format.en_ja).copy(
            unlocked = setOf(1, 2), carry = listOf(Carry(id, Format.en_ja))
        ).withProgress(Progress("retired-id", State.weak, 1, "2026-12-12", bookmarked = true))
        val json = ProgressTransfer.export(snapshot, engine.now())
        assertEquals(snapshot, ProgressTransfer.read(json))
        assertThrows(IllegalArgumentException::class.java) {
            ProgressTransfer.read(json.replace("\"progress_schema_version\": 2", "\"progress_schema_version\": 5"))
        }
    }

    @Test fun acceptance13PendingReviewsStayWithinTheSpecifiedScope() {
        var snapshot = Snapshot()
        var session = start(snapshot)
        repeat(10) {
            val turn = answer(snapshot, session, if (it >= 6) Answer.WRONG else Answer.CORRECT)
            snapshot = turn.snapshot
            session = turn.session
        }
        val past = snapshot.carry.map { it.sense_id }
        assertEquals(4, past.size)
        at("2026-12-12T12:01:00+09:00")
        assertTrue(start(snapshot, options.copy(chapter = 3)).slots.none { it.id in past })
        val weak = start(snapshot, options.copy(scope = Scope.WEAK))
        assertEquals(past.toSet(), weak.slots.map { it.id }.toSet())
        assertEquals(3, answer(snapshot, weak).snapshot.carry.size)
    }

    @Test fun acceptance14RelativePaceAndIndependentEvidence() {
        val session = start(Snapshot(), options.copy(mode = Mode.CHOICE))
        val question = engine.question(Snapshot(), session)
        assertEquals(question, engine.question(Snapshot(), session))
        val direct = question.copy(correctIndex = 0)
        val absent = question.copy(correctIndex = 3)
        val first = engine.answer(Snapshot(), session, direct, Answer.CORRECT, 1000, 0)
        val none = engine.answer(Snapshot(), session, absent, Answer.CORRECT, 1000, 3)
        assertEquals(1, none.snapshot.progress(id).recall.evidence)
        assertEquals(3, first.snapshot.progress(id).recall.evidence)
        assertEquals(Answer.WRONG, engine.answer(Snapshot(), session, direct, Answer.CORRECT, 1000, 3)
            .session.results.single().answer)
        assertEquals(Answer.UNKNOWN, answer(Snapshot(), session, Answer.UNKNOWN).session.results.single().answer)
        assertEquals(1, first.snapshot.pace.size)
        assertTrue(Pace(direct, first.snapshot.pace).fastMs < Pace(direct, emptyMap()).fastMs)
        val sentence = direct.copy(format = Format.cloze)
        assertEquals(8000L, Pace(sentence, first.snapshot.pace).fastMs)
        val slow = answerInFormat(first.snapshot, Format.cloze, elapsed = 10000)
        assertEquals(first.snapshot.progress(id).recall.evidence, slow.progress(id).recall.evidence)
        at("2026-12-13T09:00:00+09:00")
        val different = answerInFormat(first.snapshot, Format.cloze)
        assertEquals(7, different.progress(id).recall.evidence)
    }

    @Test fun acceptance15TwentyQuestionsAndApportionment() {
        val snapshot = Snapshot(progress = curriculum.byId.keys.associateWith {
            Progress(it, State.learning, interval_days = 3, due_date = "2026-12-11")
        })
        // Supply enough verified exercises regardless of how ties are drawn.
        val exerciseIds = curriculum.senses.filter { it.word_form_available }.map { it.sense_id } +
            curriculum.senses.first { it.cloze != null && !it.word_form_available }.sense_id
        val session = start(snapshot, options.copy(size = 20, onlyIds = exerciseIds.toSet()))
        assertEquals(mapOf(Format.en_ja to 6, Format.ja_en to 6, Format.cloze to 6, Format.word_form to 2),
            session.slots.groupingBy { it.format }.eachCount())
        assertEquals(listOf(3, 1, 3, 0), StudyEngine.apportion(listOf(4, 2, 4, 0), 7))
        val missed = answer(snapshot, session, Answer.UNKNOWN)
        assertEquals(1, missed.snapshot.carry.size)
        assertEquals(20, missed.session.slots.size)
    }

    @Test fun spectrumHonorsTermAndRetryAfterReload() {
        val normal = Slot(id, Format.en_ja)
        val session = start(Snapshot()).copy(slots = listOf(normal, normal, normal, normal.copy(retry = true), normal))
        var turn = answer(Snapshot(), session)
        assertEquals(Level.FAINT, turn.snapshot.progress(id).spectrum)
        turn = answer(turn.snapshot, turn.session)
        assertEquals(Level.FAINT, turn.snapshot.progress(id).spectrum)
        turn = answer(turn.snapshot, turn.session, Answer.UNKNOWN)
        repeat(2) {
            val loaded = ProgressTransfer.read(ProgressTransfer.export(turn.snapshot, engine.now()))
            turn = answer(loaded, turn.session)
            assertEquals(Level.WEAK, turn.snapshot.progress(id).spectrum)
        }
        val next = answer(turn.snapshot, session)
        assertEquals(Level.WEAK, next.snapshot.progress(id).spectrum)
        assertEquals(Level.WEAK, answer(next.snapshot, session, Answer.TIMEOUT, 99999).snapshot.progress(id).spectrum)
    }
}
