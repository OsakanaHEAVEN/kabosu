package jp.kabosu.engine

import java.time.LocalDate
import java.time.OffsetDateTime
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable enum class State { unlearned, learning, weak, graduated }
@Serializable enum class Format(val label: String) {
    en_ja("英日"), ja_en("日英"), cloze("例文穴埋め"), word_form("品詞型"), card("カード");
    val sentence get() = this == cloze || this == word_form
}
enum class Mastery(val label: String) {
    UNLEARNED("未学習"), WEAK("苦手"), LEARNING("うろ覚え"), ALMOST("ちょっとわかる"), KNOWN("完璧")
}
@Serializable data class Progress(
    val sense_id: String,
    val state: State = State.unlearned,
    val interval_days: Int = 0,
    val due_date: String? = null,
    val correct_streak: Int = 0,
    val wrong_count: Int = 0,
    val last_answered_at: String? = null,
    val last_format: Format? = null,
    val fast_correct_formats: Set<Format> = emptySet(),
    val bookmarked: Boolean = false,
    val graduated_at: String? = null,
    val confirm_due_date: String? = null,
    val total_answered: Int = 0,
    val total_correct: Int = 0,
    val total_answer_ms: Long = 0,
    val last_correct_fast: Boolean = false,
    val retry_due_date: String? = null,
    val card_known: Boolean? = null,
    // Legacy counters include retries. Only an uninterrupted all-correct history
    // proves a normal success, and it cannot establish distinct terms.
    val spectrum: Level = when {
        total_answered == 0 -> Level.NEW
        total_correct == total_answered -> Level.FAINT
        else -> Level.WEAK
    },
    val recall: Recall = Recall(),
    // Fields written by the offline 0.2 build. Keep them through save and export.
    val memory: JsonObject? = null, val anchor: Long? = null, val failed: Boolean = false,
    val baseline: Level? = null, val baselineAt: String? = null, val baselineFailed: Boolean = false,
    val migrated: Boolean = false
) {
    val mastery get() = when (state) {
        State.unlearned -> Mastery.UNLEARNED
        State.weak -> Mastery.WEAK
        State.learning -> if (spectrum >= Level.FAMILIAR || interval_days >= 7 && last_correct_fast)
            Mastery.ALMOST else Mastery.LEARNING
        State.graduated -> Mastery.KNOWN
    }
    // Older builds could mark a same-day streak PERFECT without graduation.
    // Keep the stored streak but use one classification on all screens.
    val level get() = Level.entries[mastery.ordinal]
}
@Serializable data class Daily(
    val date: String, val am_answered: Int = 0, val pm_answered: Int = 0,
    val new_introduced: Int = 0, val study_ms: Long = 0, val quota_met: Boolean = false,
    val am_new: Int = 0, val am_finished: Boolean = false, val pm_finished: Boolean = false,
    val amGoal: Int? = null, val pmGoal: Int? = null, val initialDue: Int? = null,
    val attempts: List<JsonObject> = emptyList(), val tests: List<JsonObject> = emptyList(),
    val deferred: Set<Int> = emptySet(), val celebrated: Boolean = false
) {
    val answered get() = am_answered + pm_answered
    fun count(am: Boolean) = if (am) am_answered else pm_answered
    fun met(am: Boolean, goal: Int) = count(am) >= goal || if (am) am_finished else pm_finished
}
@Serializable data class Carry(val sense_id: String, val previous: Format)
data class Snapshot(
    val progress: Map<String, Progress> = emptyMap(),
    val daily: Map<String, Daily> = emptyMap(),
    val unlocked: Set<Int> = setOf(1),
    val carry: List<Carry> = emptyList(),
    val pace: Map<String, Long> = emptyMap(),
    val speeds: Map<String, List<Long>> = emptyMap()
) {
    fun progress(id: String) = progress[id] ?: Progress(id)
    fun day(date: String) = daily[date] ?: Daily(date)
    fun withProgress(value: Progress) = copy(progress = progress + (value.sense_id to value))
    fun withDay(value: Daily) = copy(daily = daily + (value.date to value))
}
@Serializable private data class Backup(
    val progress_schema_version: Int, val exported_at: String,
    val senses: List<Progress>, val daily: List<Daily>, val chapters_unlocked: Set<Int>,
    val pending_retries: List<Carry> = emptyList(),
    val pace: Map<String, Long> = emptyMap(),
    val speeds: Map<String, List<Long>> = emptyMap()
)
object ProgressTransfer {
    fun export(snapshot: Snapshot, at: OffsetDateTime): String = kabosuJson.encodeToString(
        Backup(2, at.toString(), snapshot.progress.values.sortedBy { it.sense_id },
            snapshot.daily.values.sortedBy { it.date }, snapshot.unlocked, snapshot.carry, snapshot.pace, snapshot.speeds)
    )

    fun read(json: String): Snapshot {
        val backup = kabosuJson.decodeFromString<Backup>(json)
        require(backup.progress_schema_version in 1..2)
        OffsetDateTime.parse(backup.exported_at)
        require(backup.senses.distinctBy { it.sense_id }.size == backup.senses.size)
        require(backup.daily.distinctBy { it.date }.size == backup.daily.size)
        require(backup.chapters_unlocked.all { it in 1..10 })
        require(backup.pace.values.all { it in 250L..180000L })
        require(backup.pending_retries.distinctBy { it.sense_id }.size == backup.pending_retries.size)
        backup.pending_retries.forEach { require(it.sense_id.isNotBlank() && it.previous != Format.card) }
        backup.senses.forEach {
            with(it.recall) {
                require(step >= 0 && evidence >= 0 && spaced >= 0 && direct in 0..spaced)
            }
            require(it.sense_id.isNotBlank() && it.interval_days in 0..36500 && it.correct_streak >= 0 &&
                it.wrong_count >= 0 && it.total_answered >= 0 && it.total_correct in 0..it.total_answered &&
                it.total_answer_ms >= 0 && Format.card !in it.fast_correct_formats)
            listOfNotNull(it.due_date, it.confirm_due_date, it.retry_due_date).forEach { date -> LocalDate.parse(date) }
            it.last_answered_at?.let(OffsetDateTime::parse)
            it.graduated_at?.let { date -> if (date.length == 10) LocalDate.parse(date) else OffsetDateTime.parse(date) }
        }
        backup.daily.forEach {
            LocalDate.parse(it.date)
            require(it.am_answered >= 0 && it.pm_answered >= 0 && it.study_ms >= 0 &&
                it.new_introduced >= 0 && it.am_new in 0..it.new_introduced)
        }
        return Snapshot(backup.senses.associateBy { it.sense_id }, backup.daily.associateBy { it.date },
            backup.chapters_unlocked + 1, backup.pending_retries, backup.pace, backup.speeds)
    }
}
