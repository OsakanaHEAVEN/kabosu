package jp.kabosu.engine

import java.time.Clock
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import kotlin.math.ceil
import kotlin.random.Random

enum class Mode(val label: String) { MIX("ミックス"), CHOICE("4択"), CARD("カード"), CLOZE("例文") }
enum class Scope(val label: String) { AUTO("おまかせ"), SAVED("保存済み"), NEW("未学習"), WEAK("苦手") }
enum class Answer { CORRECT, WRONG, UNKNOWN, TIMEOUT, CARD_KNOWN, CARD_UNKNOWN }
enum class Grade(val label: String) { EXCELLENT("Excellent"), GREAT("Great"), GOOD("Good"), BAD("Bad") }
data class StudyOptions(
    val chapter: Int? = null, val scope: Scope = Scope.AUTO, val mode: Mode = Mode.MIX,
    val direction: Format = Format.en_ja, val size: Int = 10, val amGoal: Int = 100, val pmGoal: Int = 100,
    val wordSeconds: Int = 10, val sentenceSeconds: Int = 20, val chapterTest: Boolean = false,
    val reviewMastery: Mastery? = null, val onlyIds: Set<String> = emptySet(), val reviewStage: Boolean = false,
    val reviewAtEnd: Boolean = false
) {
    fun goal(am: Boolean) = if (am) amGoal else pmGoal
}

data class Slot(val id: String, val format: Format, val retry: Boolean = false)
data class Question(
    val sense: Sense, val format: Format, val options: List<String>, val correctIndex: Int,
    val limitMs: Long, val first: Boolean
) {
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
    private val tokyoClock = clock.withZone(ZoneId.of("Asia/Tokyo"))
    fun now(): OffsetDateTime = OffsetDateTime.now(tokyoClock)
    fun date(): LocalDate = now().toLocalDate()
    fun isAm(): Boolean = now().hour < 12

    fun eligible(snapshot: Snapshot, options: StudyOptions): List<Sense> = curriculum.senses.filter { sense ->
        val p = snapshot.progress(sense.sense_id)
        (options.chapter == null || sense.chapter == options.chapter) &&
            (options.chapterTest || options.mode != Mode.CLOZE || sense.cloze != null) &&
            (options.chapterTest || sense.chapter in snapshot.unlocked) &&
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
        if (options.chapterTest) {
            if (candidates.size < 10) return Start(snapshot, null)
            val slots = candidates.shuffled(random).take(10).map { Slot(it.sense_id, Format.en_ja) }
            return Start(snapshot, Session(options, today, am, slots))
        }
        val quota = options.scope == Scope.AUTO && options.mode != Mode.CARD &&
            !options.reviewStage && options.onlyIds.isEmpty()
        val provided = curriculum.senses
        if (quota && provided.isNotEmpty() && provided.all {
                val p = snapshot.progress(it.sense_id)
                p.state == State.graduated && p.confirm_due_date?.let { due -> due > key } == true
            }) {
            val finished = if (am) day.copy(am_finished = true) else day.copy(pm_finished = true)
            return Start(snapshot.withDay(finished.copy(quota_met = true)), null, true)
        }
        val remaining = options.goal(am) - day.count(am)
        if (quota && remaining <= 0) return Start(snapshot, null, true)
        val size = if (quota) minOf(options.size.coerceIn(5, 100), remaining) else options.size.coerceIn(5, 100)
        val availableNew = (if (am) minOf(20 - day.am_new, 40 - day.new_introduced) else 40 - day.new_introduced)
            .coerceAtLeast(0)
        val eligibleIds = candidates.mapTo(hashSetOf()) { it.sense_id }
        val carries = if (options.mode == Mode.CARD) emptyList() else snapshot.carry
            .filter { carry ->
                val sense = curriculum.byId[carry.sense_id]
                // Quota sets honor the retry even when the original range changed after a miss.
                carry.sense_id in eligibleIds || (quota && sense != null && sense.chapter in snapshot.unlocked &&
                    (options.mode != Mode.CLOZE || sense.cloze != null))
            }.take(minOf(3, size)).map {
                val format = if (options.reviewAtEnd && options.mode == Mode.CHOICE) options.direction
                    else if (options.reviewAtEnd && options.mode == Mode.CLOZE) Format.cloze
                    else alternate(it.previous)
                Slot(it.sense_id, supportedFormat(curriculum.byId.getValue(it.sense_id), format), true)
            }
        val ordered = candidates.sortedWith(compareBy<Sense> {
            priority(snapshot.progress(it.sense_id), key, today.plusDays(1).toString())
        }.thenBy {
            val p = snapshot.progress(it.sense_id)
            when (priority(p, key, today.plusDays(1).toString())) {
                0 -> p.retry_due_date
                1, 2, 4, 6 -> p.due_date
                3, 8 -> p.confirm_due_date
                7, 9 -> p.last_answered_at
                else -> null
            }
        })
        val orderedForMode = if (options.reviewStage) ordered.sortedWith(compareBy<Sense> {
            snapshot.progress(it.sense_id).mastery.ordinal
        }.thenBy { snapshot.progress(it.sense_id).last_answered_at }) else ordered
        val carryIds = if (options.mode == Mode.CARD) emptySet() else snapshot.carry.mapTo(hashSetOf()) { it.sense_id }
        var newRemaining = availableNew
        val pool = orderedForMode.filter {
            if (it.sense_id in carryIds) false
            else if (options.mode == Mode.CARD || snapshot.progress(it.sense_id).state != State.unlearned) true
            else if (newRemaining > 0) { newRemaining--; true } else false
        }
        val selection = pool.take(size - carries.size).toMutableList()
        // Every item in the pool is scheduled at least once before it is used to pad a longer set.
        val repeatable = pool.ifEmpty { carries.map { curriculum.byId.getValue(it.id) } }
        if (quota && repeatable.isNotEmpty()) {
            while (selection.size + carries.size < size) selection += repeatable[(selection.size - pool.size) % repeatable.size]
        }
        if (selection.isEmpty() && carries.isEmpty()) return Start(snapshot, null)
        val slots = carries + formats(snapshot, options, selection, carries)
        return Start(snapshot, Session(options, today, am, slots))
    }

    private fun priority(p: Progress, date: String, tomorrow: String): Int = when {
        p.retry_due_date?.let { it <= date } == true -> 0
        p.state == State.weak && p.due_date?.let { it <= date } == true -> 1
        p.state == State.learning && p.due_date?.let { it <= date } == true -> 2
        p.state == State.graduated && p.confirm_due_date?.let { it <= date } == true -> 3
        p.state == State.weak && p.due_date?.let { it <= tomorrow } == true -> 4
        p.state == State.unlearned -> 5
        p.mastery == Mastery.LEARNING -> 6
        p.mastery == Mastery.ALMOST -> 7
        p.state == State.graduated -> 8
        else -> 9
    }

    private fun formats(snapshot: Snapshot, options: StudyOptions, selection: List<Sense>, carries: List<Slot>): List<Slot> {
        if (options.mode != Mode.MIX) {
            val format = when (options.mode) {
                Mode.CARD -> Format.card
                Mode.CLOZE -> Format.cloze
                else -> options.direction
            }
            return selection.map { Slot(it.sense_id, format) }
        }
        val total = selection.size + carries.size
        val ids = carries.map { it.id } + selection.map { it.sense_id }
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
        for (carry in carries) {
            val substitution = order.filter { counts.getValue(it) > 0 }.maxByOrNull { counts.getValue(it) }
            val used = if (counts.getValue(carry.format) > 0) carry.format else substitution
            if (used != null) counts[used] = counts.getValue(used) - 1
        }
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

    fun question(snapshot: Snapshot, session: Session): Question {
        val slot = session.slots[session.results.size]
        val sense = curriculum.byId.getValue(slot.id)
        val p = snapshot.progress(slot.id)
        val previous = session.results.lastOrNull { it.question.sense.sense_id == slot.id }?.question?.format ?: p.last_format
        val requested = if (session.settings.mode == Mode.MIX && slot.format == previous) alternate(slot.format)
            else slot.format
        val available = supportedFormat(sense, requested)
        val format = if (session.settings.mode == Mode.MIX && available == previous && requested != available) {
            if (available == Format.en_ja) Format.ja_en else Format.en_ja
        } else available
        val choices = when (format) {
            Format.en_ja -> listOf(sense.meaning_ja) + sense.distractors_ja
            Format.ja_en -> listOf(sense.englishAnswer) + sense.distractors_en
            Format.cloze -> checkNotNull(sense.cloze).let { listOf(it.answer) + it.options.filter { x -> x != it.answer } }
            Format.word_form -> checkNotNull(sense.word_form).let { listOf(it.answer) + it.options.filter { x -> x != it.answer } }
            Format.card -> emptyList()
        }
        val forbidden = session.results.takeLast(2).map { it.question.correctIndex }
        val index = if (choices.isEmpty()) -1 else choices.indices
            .filterNot { forbidden.size == 2 && forbidden.all { previousIndex -> previousIndex == it } }.random(random)
        val displayed = if (index < 0) choices else choices.drop(1).shuffled(random).toMutableList().apply { add(index, choices.first()) }
        val limit = 1000L * if (format.sentence) session.settings.sentenceSeconds else session.settings.wordSeconds
        return Question(sense, format, displayed, index, limit, p.state == State.unlearned)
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
        val answer = if (!card && elapsed >= question.deadlineMs) Answer.TIMEOUT else requested
        require(card == (answer == Answer.CARD_KNOWN || answer == Answer.CARD_UNKNOWN))
        val correct = answer == Answer.CORRECT
        val grade = when {
            card && answer == Answer.CARD_KNOWN -> Grade.GOOD
            !correct -> Grade.BAD
            question.format.fast(elapsed) && elapsed <= question.limitMs -> Grade.EXCELLENT
            elapsed <= question.limitMs / 2 -> Grade.GREAT
            else -> Grade.GOOD
        }
        val result = Result(question, answer, grade, elapsed, selected)
        val old = snapshot.progress(slot.id)
        val time = now()
        var change = snapshot.withProgress(if (card) old.copy(card_known = result.correct)
            else updateProgress(old, result, time, slot.retry).copy(
                spectrum = old.spectrum.answer(result.correct, slot.retry,
                    session.slots.take(index).any { !it.retry && it.id == slot.id })
            ))
        val results = session.results + result
        var slots = session.slots
        if (!card) {
            val date = session.date.toString()
            val day = change.day(date)
            val introduced = if (old.state == State.unlearned && !session.settings.chapterTest) 1 else 0
            val updated = day.copy(
                am_answered = day.am_answered + if (session.am) 1 else 0,
                pm_answered = day.pm_answered + if (session.am) 0 else 1,
                new_introduced = day.new_introduced + introduced,
                am_new = day.am_new + if (session.am) introduced else 0
            )
            change = change.withDay(updated.copy(quota_met = updated.quota_met ||
                updated.met(true, session.settings.amGoal) || updated.met(false, session.settings.pmGoal)))
            if (!session.settings.chapterTest && session.settings.reviewAtEnd) {
                val carry = change.carry.filterNot { it.sense_id == slot.id }
                change = change.copy(carry = if (correct) carry else carry + Carry(slot.id, question.format))
            } else if (!session.settings.chapterTest) {
                if (slot.retry) change = change.copy(carry = change.carry.filterNot { it.sense_id == slot.id })
                if (!correct && !slot.retry && results.dropLast(1).none { it.question.sense.sense_id == slot.id && !it.correct }) {
                    val pending = Carry(slot.id, question.format)
                    change = change.copy(carry = change.carry.filterNot { it.sense_id == slot.id } + pending)
                    slots = scheduleRetry(session, index, Slot(slot.id, alternate(question.format), true))
                }
            }
        }
        val next = session.copy(slots = slots, results = results, consecutive = if (result.correct) session.consecutive + 1 else 0)
        if (session.settings.chapterTest && next.done && results.count { it.correct } >= 8) {
            val chapter = checkNotNull(session.settings.chapter)
            if (chapter < 10) change = change.copy(unlocked = change.unlocked + (chapter + 1))
        }
        return Turn(change, next)
    }

    fun withStudyTime(snapshot: Snapshot, session: Session, ms: Long): Snapshot {
        val day = snapshot.day(session.date.toString())
        return snapshot.withDay(day.copy(study_ms = day.study_ms + ms.coerceAtLeast(0)))
    }

    private fun scheduleRetry(session: Session, index: Int, retry: Slot): List<Slot> {
        if (session.slots.size < 5 || session.slots.lastIndex - index <= 3) return session.slots
        val available = (index + 3..minOf(index + 5, session.slots.lastIndex))
            .filterNot { session.slots[it].retry }
        if (available.isEmpty()) return session.slots
        val target = available.random(random)
        // Replace a normal question rather than shifting already scheduled retries out of their window.
        return session.slots.toMutableList().apply { this[target] = retry }
    }

    private fun alternate(previous: Format): Format = when (previous) {
        Format.en_ja, Format.ja_en -> Format.cloze
        else -> Format.en_ja
    }

    private fun updateProgress(old: Progress, r: Result, time: OffsetDateTime, retry: Boolean): Progress {
        val today = time.toLocalDate()
        val format = r.question.format
        val correct = r.correct
        val fast = r.grade == Grade.EXCELLENT
        val timedOutFirst = r.answer == Answer.TIMEOUT && r.question.first
        val base = old.copy(
            correct_streak = if (correct) old.correct_streak + 1 else 0,
            wrong_count = old.wrong_count + if (!correct && !timedOutFirst) 1 else 0,
            total_answered = old.total_answered + 1,
            total_correct = old.total_correct + if (correct) 1 else 0,
            total_answer_ms = old.total_answer_ms + r.elapsedMs,
            last_answered_at = time.toString(), last_format = format,
            last_correct_fast = fast, retry_due_date = if (!correct && retry) today.plusDays(1).toString() else null
        )
        if (old.state == State.graduated && correct) {
            val due = old.confirm_due_date
            return base.copy(confirm_due_date = if (due == null || due <= today.toString()) today.plusDays(90).toString() else due)
        }
        if (!correct) return base.copy(
            state = if (old.state == State.graduated) State.learning else State.weak,
            interval_days = 1, due_date = today.plusDays(1).toString(), fast_correct_formats = emptySet(),
            graduated_at = null, confirm_due_date = null
        )
        val fastFormats = if (fast) old.fast_correct_formats + format else old.fast_correct_formats
        if (fast && fastFormats.size >= 2) return base.copy(
            state = State.graduated, due_date = null, fast_correct_formats = fastFormats,
            graduated_at = today.toString(), confirm_due_date = today.plusDays(30).toString()
        )
        val interval = if (old.state == State.weak || old.state == State.unlearned) 1 else
            ceil(old.interval_days.coerceAtLeast(1) * if (fast) 3.0 else 1.5).toInt().coerceAtMost(30)
        return base.copy(state = State.learning, interval_days = interval,
            due_date = today.plusDays(interval.toLong()).toString(), fast_correct_formats = fastFormats)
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
