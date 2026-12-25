package jp.kabosu.learn

import java.time.LocalDate
import jp.kabosu.engine.*
import jp.kabosu.engine.Result
import kotlinx.serialization.Serializable

/** Store the actual draws and marks, never another copy of the book. */
@Serializable data class Mark(val answer: Answer, val grade: Grade, val ms: Long, val selected: Int?)

@Serializable data class SavedRound(
    val settings: StudyOptions, val date: String, val am: Boolean, val slots: List<Slot>, val marks: List<Mark>
) {
    constructor(session: Session) : this(session.settings, session.date.toString(), session.am, session.slots,
        session.results.map { Mark(it.answer, it.grade, it.elapsedMs, it.selected) })

    fun restore(engine: StudyEngine): Session {
        val results = marks.mapIndexed { index, m ->
            Result(engine.question(settings, slots[index]), m.answer, m.grade, m.ms, m.selected)
        }
        return Session(settings, LocalDate.parse(date), am, slots, results, results.takeLastWhile { it.correct }.size)
    }
}

@Serializable data class QuizCheckpoint(
    val id: String, val round: SavedRound, val before: Distribution, val sheet: Boolean,
    val feedback: Boolean = false, val elapsedMs: Long = 0, val feedbackMs: Long = 550L,
    val original: SavedRound? = null, val resultId: String = id, val answerMs: Long = 0
) {
    val sequence get() = round.marks.size * 2 - if (feedback) 2 else 1

    fun restore(engine: StudyEngine): ActiveQuiz {
        val session = round.restore(engine)
        val result = if (feedback) session.results.last() else null
        return ActiveQuiz(id, session, result?.question ?: engine.question(session.settings, session.slots[session.results.size]),
            result, spentBeforePause = elapsedMs, sheet = sheet, feedbackMs = feedbackMs)
    }

    fun review(engine: StudyEngine, state: Snapshot): StudyRun? = original?.let {
        StudyRun(it.restore(engine), round.slots.map { slot -> engine.curriculum.byId.getValue(slot.id) },
            resultId, before, state.distribution(engine.curriculum.byId.keys), answerMs)
    }
}
