package jp.kabosu.engine

import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import kotlin.random.Random

/** The first unseen sense is the frontier. Earlier senses compete by lateness,
 * even when the frontier has moved hundreds of entries past them. */
internal class StudyPlan(
    private val snapshot: Snapshot, private val options: StudyOptions,
    private val today: LocalDate, private val random: Random
) {
    private data class Ranked(val sense: Sense, val value: Double)

    fun select(candidates: List<Sense>, size: Int): List<Sense> {
        val fresh = mutableListOf<Sense>()
        val ready = mutableListOf<Ranked>()
        val early = mutableListOf<Sense>()
        val recent = mutableListOf<Ranked>()
        val pending = snapshot.carry.mapTo(hashSetOf()) { it.sense_id }
        val step = snapshot.step
        for (sense in candidates) {
            val p = snapshot.progress(sense.sense_id)
            if (p.state == State.unlearned) {
                if (fresh.size < size) fresh += sense
                continue
            }
            val due = p.retry_due_date ?: p.confirm_due_date ?: p.due_date
            // 0.2 sometimes stored only a level and answer time. Preserve its
            // confidence without treating every old success as due on upgrade.
            val target = due?.let(LocalDate::parse) ?: p.last_answered_at?.let {
                val last = OffsetDateTime.parse(it).atZoneSameInstant(ZoneId.of("Asia/Tokyo")).toLocalDate()
                last.plusDays(when (p.level) {
                    Level.PERFECT -> 30L
                    Level.FAMILIAR -> 5L
                    else -> 1L
                })
            }
            val late = target?.let { ChronoUnit.DAYS.between(it, today) } ?: 0L
            val gap = step - p.recall.step
            val value = when {
                late >= 0 -> 4.0 * late + when (p.state) {
                    State.weak -> 2
                    State.graduated -> 0
                    else -> 1
                }
                sense.sense_id in pending && gap >= 18 -> -1.0
                else -> {
                    early += sense
                    continue
                }
            }
            val ranked = Ranked(sense, value + random.nextDouble())
            if (p.recall.step > 0 && gap < 3) recent += ranked else ready += ranked
        }
        ready.sortByDescending { it.value }

        // A review backlog shrinks, but never permanently closes, the inlet.
        // Use lifetime answers so a new day or app restart cannot reset the phase.
        val capacity = (options.amGoal + options.pmGoal).coerceAtLeast(1)
        val stride = (1 + 4 * ready.size / capacity).coerceAtMost(8)
        val reserve = if (fresh.isNotEmpty() && step / size % stride == 0L) 1 else 0
        val selected = ready.take(size - reserve).mapTo(mutableListOf()) { it.sense }
        selected += fresh.take(size - selected.size)
        if (selected.size < size) {
            selected += recent.sortedByDescending { it.value }.take(size - selected.size).map { it.sense }
        }
        // Explicit practice may ask for material before it is due. In free
        // study, end a short set instead of drilling yesterday's easy words.
        if (!options.automatic && selected.size < size) {
            selected += early.shuffled(random).sortedBy { snapshot.progress(it.sense_id).mastery }
                .take(size - selected.size)
        }
        return selected
    }
}
