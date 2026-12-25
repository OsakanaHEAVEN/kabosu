package jp.kabosu.engine

import java.time.Clock
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import kotlinx.serialization.Serializable
import kotlin.random.Random

@Serializable enum class Mode(val label: String) { MIX("ミックス"), CHOICE("4択"), CARD("カード"), CLOZE("例文") }
@Serializable enum class Scope(val label: String) { AUTO("おまかせ"), SAVED("保存済み"), NEW("未学習"), WEAK("苦手") }
@Serializable enum class Answer { CORRECT, WRONG, UNKNOWN, TIMEOUT, CARD_KNOWN, CARD_UNKNOWN }
@Serializable enum class Grade(val label: String) { EXCELLENT("Excellent"), GREAT("Great"), GOOD("Good"), BAD("Bad") }
@Serializable data class StudyOptions(
    val chapter: Int? = null, val scope: Scope = Scope.AUTO, val mode: Mode = Mode.MIX,
    val direction: Format = Format.en_ja, val size: Int = 10, val amGoal: Int = 100, val pmGoal: Int = 100,
    val wordSeconds: Int = 10, val sentenceSeconds: Int = 20,
    val reviewMastery: Mastery? = null, val onlyIds: Set<String> = emptySet(), val reviewStage: Boolean = false,
    val alternateDirections: Boolean = false
) {
    val automatic get() = chapter == null && scope == Scope.AUTO && mode != Mode.CARD &&
        !reviewStage && reviewMastery == null && onlyIds.isEmpty()

    fun goal(am: Boolean) = if (am) amGoal else pmGoal
}

@Serializable data class Slot(
    val id: String, val format: Format, val retry: Boolean = false,
    val choices: ChoiceSet? = null, val first: Boolean = false
)
data class Question(
    val sense: Sense, val format: Format, val options: List<String>, val correctIndex: Int,
    val limitMs: Long, val first: Boolean
) {
    val absent get() = (format == Format.en_ja || format == Format.ja_en) && correctIndex == 3
    val deadlineMs get() = limitMs * if (first && format != Format.card) 2 else 1
}
data class Result(val question: Question, val answer: Answer, val grade: Grade, val elapsedMs: Long, val selected: Int?) {
    val correct get() = answer == Answer.CORRECT || answer == Answer.CARD_KNOWN
}
data class Session(
    val settings: StudyOptions, val date: LocalDate, val am: Boolean, val slots: List<Slot>,
    val results: List<Result> = emptyList(), val consecutive: Int = 0
) {
    val done get() = results.size == slots.size
}
data class Start(val snapshot: Snapshot, val session: Session?, val finished: Boolean = false)
data class Turn(val snapshot: Snapshot, val session: Session)

class StudyEngine(val curriculum: Curriculum, clock: Clock, private val random: Random) {
    private val bank = ChoiceBank(curriculum)
    private val tokyoClock = clock.withZone(ZoneId.of("Asia/Tokyo"))
    fun now(): OffsetDateTime = OffsetDateTime.now(tokyoClock)
    fun date(): LocalDate = now().toLocalDate()
    fun isAm(): Boolean = now().hour < 12

    fun eligible(snapshot: Snapshot, options: StudyOptions): List<Sense> = curriculum.senses.filter { sense ->
        val p = snapshot.progress(sense.sense_id)
        (options.chapter == null || sense.chapter == options.chapter) &&
            (options.mode != Mode.CLOZE || sense.cloze != null) &&
            (options.onlyIds.isEmpty() || sense.sense_id in options.onlyIds) &&
            (!options.reviewStage || p.state != State.unlearned) &&
            (options.reviewMastery == null || p.mastery == options.reviewMastery) &&
            when (options.scope) {
                Scope.AUTO -> true
                Scope.SAVED -> p.bookmarked
                Scope.NEW -> p.state == State.unlearned
                Scope.WEAK -> p.state == State.weak
            }
    }

    fun start(snapshot: Snapshot, options: StudyOptions): Start {
        val time = now()
        val today = time.toLocalDate()
        val key = today.toString()
        val am = time.hour < 12
        val day = snapshot.day(key)
        val candidates = eligible(snapshot, options)
        val remaining = options.goal(am) - day.count(am)
        val size = options.size.coerceIn(5, 100)
        val count = if (options.automatic && remaining > 0) minOf(size, remaining) else size
        val selection = StudyPlan(snapshot, options, today, random).select(candidates, count)
        if (selection.isEmpty()) {
            if (!options.automatic || candidates.isEmpty()) return Start(snapshot, null)
            val finished = if (am) day.copy(am_finished = true) else day.copy(pm_finished = true)
            return Start(snapshot.withDay(finished.copy(quota_met = true)), null, true)
        }
        val slots = formats(snapshot, options, selection)
        return Start(snapshot, prepare(snapshot, Session(options, today, am, slots)))
    }

    private fun formats(snapshot: Snapshot, options: StudyOptions, selection: List<Sense>): List<Slot> {
        if (options.mode != Mode.MIX) {
            return selection.map { sense ->
                val format = when {
                    options.mode == Mode.CARD -> Format.card
                    options.mode == Mode.CLOZE -> Format.cloze
                    options.alternateDirections && snapshot.progress(sense.sense_id).last_format == Format.en_ja ->
                        Format.ja_en
                    else -> options.direction
                }
                Slot(sense.sense_id, format)
            }
        }
        val total = selection.size
        val ids = selection.map { it.sense_id }
        val weights = when {
            ids.count { snapshot.progress(it).state == State.unlearned } * 2 >= total -> listOf(6, 1, 3, 0)
            ids.count { snapshot.progress(it).state == State.weak } * 2 >= total -> listOf(4, 2, 4, 0)
            else -> listOf(3, 3, 3, 1)
        }
        val order = listOf(options.direction, if (options.direction == Format.en_ja) Format.ja_en else Format.en_ja,
            Format.cloze, Format.word_form)
        // Counts are invariant under a direction change. Direction breaks placement ties only.
        val fixedOrder = listOf(Format.en_ja, Format.ja_en, Format.cloze, Format.word_form)
        val counts = fixedOrder.zip(apportion(weights, total)).toMap().toMutableMap()
        val planned = arrayOfNulls<Format>(selection.size)
        val wordForms = selection.indices.filter { selection[it].word_form_available }
            .sortedBy { snapshot.progress(selection[it].sense_id).last_format == Format.word_form }
            .take(counts.getValue(Format.word_form))
        for (index in wordForms) planned[index] = Format.word_form
        counts[Format.cloze] = counts.getValue(Format.cloze) + counts.getValue(Format.word_form) - wordForms.size
        counts[Format.word_form] = 0
        val clozeCapacity = selection.indices.count { planned[it] == null && selection[it].cloze != null }
        val excessCloze = (counts.getValue(Format.cloze) - clozeCapacity).coerceAtLeast(0)
        counts[Format.cloze] = counts.getValue(Format.cloze) - excessCloze
        counts[options.direction] = counts.getValue(options.direction) + excessCloze
        val preferred = selection.indices.sortedBy { snapshot.progress(selection[it].sense_id).last_format == null }
            .sortedBy { selection[it].cloze != null }
        for (index in preferred) {
            if (planned[index] != null) continue
            val previous = snapshot.progress(selection[index].sense_id).last_format
            val choices = order.filter { counts.getValue(it) > 0 && supportedFormat(selection[index], it) == it }
            val format = choices.firstOrNull { it != previous } ?: choices.first()
            planned[index] = format
            counts[format] = counts.getValue(format) - 1
        }
        for (index in selection.indices) {
            val format = checkNotNull(planned[index])
            val sense = selection[index]
            if (snapshot.progress(sense.sense_id).last_format != format) continue
            val swap = selection.indices.firstOrNull { other ->
                val otherFormat = checkNotNull(planned[other])
                otherFormat != format &&
                    (otherFormat != Format.word_form || sense.word_form_available) &&
                    (format != Format.word_form || selection[other].word_form_available) &&
                    supportedFormat(sense, otherFormat) == otherFormat &&
                    supportedFormat(selection[other], format) == format &&
                    snapshot.progress(selection[other].sense_id).last_format != format
            } ?: continue
            planned[index] = planned[swap]
            planned[swap] = format
        }
        return selection.indices.map { Slot(selection[it].sense_id, checkNotNull(planned[it])) }
    }

    /** Freeze every draw before the first frame, including immediate review. */
    fun prepare(snapshot: Snapshot, session: Session): Session = session.copy(
        slots = session.slots.map { slot -> prepareSlot(snapshot, session.settings, slot) }
    )

    private fun prepareSlot(snapshot: Snapshot, settings: StudyOptions, slot: Slot): Slot {
        if (slot.choices != null) return slot
        val sense = curriculum.byId.getValue(slot.id)
        val p = snapshot.progress(slot.id)
        val available = supportedFormat(sense, slot.format)
        val format = if (settings.mode == Mode.MIX && available == p.last_format)
            if (available == Format.en_ja) Format.ja_en else Format.en_ja
        else available
        val choices = when (format) {
            Format.en_ja, Format.ja_en -> bank.draw(sense, format, random)
            Format.cloze, Format.word_form -> {
                val exercise = checkNotNull(if (format == Format.cloze) sense.cloze else sense.word_form)
                val values = exercise.options.shuffled(random)
                ChoiceSet(values, values.indexOf(exercise.answer))
            }
            Format.card -> ChoiceSet(emptyList(), -1)
        }
        return slot.copy(format = format, choices = choices, first = p.state == State.unlearned)
    }

    fun question(snapshot: Snapshot, session: Session): Question {
        val slot = prepareSlot(snapshot, session.settings, session.slots[session.results.size])
        return question(session.settings, slot)
    }

    fun question(settings: StudyOptions, slot: Slot): Question {
        val choices = checkNotNull(slot.choices)
        val limit = 1000L * if (slot.format.sentence) settings.sentenceSeconds else settings.wordSeconds
        return Question(curriculum.byId.getValue(slot.id), slot.format, choices.options, choices.correctIndex,
            limit, slot.first)
    }

    private fun supportedFormat(sense: Sense, requested: Format): Format = when {
        requested == Format.cloze && sense.cloze == null -> Format.en_ja
        requested == Format.word_form && !sense.word_form_available -> if (sense.cloze != null) Format.cloze else Format.en_ja
        else -> requested
    }

    fun answer(snapshot: Snapshot, session: Session, question: Question, requested: Answer,
        elapsedMs: Long, selected: Int? = null): Turn {
        if (session.done) return Turn(snapshot, session)
        val index = session.results.size
        val slot = session.slots[index]
        require(slot.id == question.sense.sense_id)
        val elapsed = elapsedMs.coerceAtLeast(0)
        val card = question.format == Format.card
        if (!card && requested == Answer.TIMEOUT && elapsed < question.deadlineMs) return Turn(snapshot, session)
        val answer = when {
            !card && elapsed >= question.deadlineMs -> Answer.TIMEOUT
            !card && selected != null && (requested == Answer.WRONG || requested == Answer.CORRECT) -> {
                require(selected in question.options.indices)
                if (selected == question.correctIndex) Answer.CORRECT else Answer.WRONG
            }
            else -> requested
        }
        val pace = Pace(question, snapshot.pace, snapshot.speeds)
        require(card == (answer == Answer.CARD_KNOWN || answer == Answer.CARD_UNKNOWN))
        val correct = answer == Answer.CORRECT
        val grade = when {
            card && answer == Answer.CARD_KNOWN -> Grade.GOOD
            !correct -> Grade.BAD
            elapsed <= pace.fastMs -> Grade.EXCELLENT
            elapsed <= question.limitMs / 2 -> Grade.GREAT
            else -> Grade.GOOD
        }
        val result = Result(question, answer, grade, elapsed, selected)
        val old = snapshot.progress(slot.id)
        val time = now()
        val results = session.results + result
        val next = session.copy(results = results, consecutive = if (result.correct) session.consecutive + 1 else 0)
        if (card) return Turn(snapshot.withProgress(old.copy(card_known = result.correct)), next)
        val recorded = old.record(result, time, snapshot.step + 1, slot.retry)
        val carry = snapshot.carry.filterNot { it.sense_id == slot.id }
        val change = pace.observe(snapshot, result).withProgress(recorded).copy(
            carry = if (correct) carry else carry + Carry(slot.id, question.format)
        )
        val day = change.day(session.date.toString())
        val introduced = if (old.state == State.unlearned) 1 else 0
        val updated = day.copy(
            am_answered = day.am_answered + if (session.am) 1 else 0,
            pm_answered = day.pm_answered + if (session.am) 0 else 1,
            new_introduced = day.new_introduced + introduced,
            am_new = day.am_new + if (session.am) introduced else 0
        )
        return Turn(change.withDay(updated.copy(quota_met = updated.quota_met ||
            updated.met(true, session.settings.amGoal) || updated.met(false, session.settings.pmGoal))), next)
    }

    fun withStudyTime(snapshot: Snapshot, session: Session, ms: Long): Snapshot {
        val day = snapshot.day(session.date.toString())
        return snapshot.withDay(day.copy(study_ms = day.study_ms + ms.coerceAtLeast(0)))
    }

    companion object {
        fun apportion(weights: List<Int>, count: Int): List<Int> {
            val sum = weights.sum()
            val amounts = weights.map { it * count / sum }.toMutableList()
            val remainders = weights.indices.sortedByDescending { weights[it] * count % sum }
            for (i in remainders.take(count - amounts.sum())) amounts[i]++
            return amounts
        }
    }
}
