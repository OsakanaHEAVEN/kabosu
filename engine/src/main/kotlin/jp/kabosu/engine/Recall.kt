package jp.kabosu.engine

import java.time.Duration
import java.time.OffsetDateTime
import kotlinx.serialization.Serializable

/** Only distinct, spaced retrievals since the most recent lapse count here. */
@Serializable data class Recall(
    val step: Long = 0,
    val spaced: Int = 0,
    val direct: Int = 0,
    val evidence: Int = 0
)

internal val Snapshot.step get() = progress.values.sumOf { it.total_answered.toLong() }

internal class Pace(question: Question, baselines: Map<String, Long>, history: Map<String, List<Long>> = emptyMap()) {
    private val phrase = question.sense.englishAnswer.contains(' ') || question.sense.prompt_en != null
    private val key = question.format.name + if (!question.format.sentence && phrase) "_phrase" else ""
    private val center = baselines[key] ?: history[key]?.filter { it in 250L..180000L }
        ?.sorted()?.let { it.getOrNull(it.size / 2) } ?: when {
        question.format.sentence -> 8000L
        phrase -> 4800L
        else -> 3000L
    }
    val fastMs = minOf(center, question.limitMs)

    // A slow outlier or one accidental tap must not redefine the learner's pace.
    fun observe(snapshot: Snapshot, result: Result): Snapshot {
        if (!result.correct || result.elapsedMs < 250) return snapshot
        val sample = result.elapsedMs.coerceIn(center / 2, center * 2)
        val updated = ((15 * center + sample) / 16).coerceIn(250L, 180000L)
        return snapshot.copy(pace = snapshot.pace + (key to updated))
    }
}

internal fun Progress.record(result: Result, at: OffsetDateTime, step: Long, retry: Boolean): Progress {
    val today = at.toLocalDate()
    val q = result.question
    val fast = result.grade == Grade.EXCELLENT
    val correct = result.correct
    val previous = last_answered_at?.let(OffsetDateTime::parse)
    val spaced = !retry && (previous == null ||
        (previous.withOffsetSameInstant(at.offset).toLocalDate().isBefore(today) &&
            Duration.between(previous, at).toHours() >= 12))
    val nextDay = today.plusDays(1).toString()
    val base = copy(
        correct_streak = if (correct) correct_streak + 1 else 0,
        wrong_count = wrong_count + if (correct || result.answer == Answer.TIMEOUT && q.first) 0 else 1,
        total_answered = total_answered + 1, total_correct = total_correct + if (correct) 1 else 0,
        total_answer_ms = total_answer_ms + result.elapsedMs,
        last_answered_at = at.toString(), last_format = q.format,
        last_correct_fast = fast, retry_due_date = null,
        recall = recall.copy(step = step)
    )
    val lapses = base.total_answered - base.total_correct
    if (!correct) {
        // Persistent misses still get a short retry. Avoid using the entire
        // next-day budget to ask the same failing list again.
        val interval = if (lapses >= 4) 2 else 1
        return base.copy(
            state = State.weak, spectrum = Level.WEAK, recall = Recall(step),
            interval_days = interval, due_date = today.plusDays(interval.toLong()).toString(),
            fast_correct_formats = emptySet(), graduated_at = null, confirm_due_date = null
        )
    }
    // Immediate recall can clear a pending retry, never the next spaced check.
    if (!spaced) return base.copy(
        due_date = due_date?.let { maxOf(it, nextDay) },
        confirm_due_date = confirm_due_date?.let { maxOf(it, nextDay) }
    )
    val direct = !q.absent
    val gain = if (!direct) 1 else 2 + (if (fast) 1 else 0) +
        (if (recall.spaced > 0 && q.format != last_format) 1 else 0)
    val prior = if (recall.step == 0L && level == Level.FAMILIAR) 6 else recall.evidence
    val memory = Recall(step, recall.spaced + 1, recall.direct + if (direct) 1 else 0, prior + gain)
    val required = 5 + minOf(2, lapses / 2)
    val known = state == State.graduated ||
        (memory.spaced >= required && memory.direct >= 4 && memory.evidence >= 15)
    val interval = when {
        known -> 30
        memory.evidence < 3 -> 1
        memory.evidence < 6 -> 2
        memory.evidence < 9 -> 5
        else -> 10
    }
    val due = today.plusDays(if (state == State.graduated) 60 else interval.toLong()).toString()
    return base.copy(
        state = if (known) State.graduated else State.learning,
        spectrum = if (known) Level.PERFECT else if (memory.evidence >= 6) Level.FAMILIAR else Level.FAINT,
        recall = memory, interval_days = interval, due_date = if (known) null else due,
        fast_correct_formats = if (fast && direct) fast_correct_formats + q.format else fast_correct_formats,
        graduated_at = if (known) graduated_at ?: today.toString() else null,
        confirm_due_date = if (known) due else null
    )
}
