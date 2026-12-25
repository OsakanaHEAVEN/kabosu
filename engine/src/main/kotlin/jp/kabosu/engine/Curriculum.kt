package jp.kabosu.engine

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

val kabosuJson = Json { ignoreUnknownKeys = true; encodeDefaults = true; prettyPrint = true }

@Serializable data class Phrase(val en: String, val ja: String? = null)
@Serializable data class Family(val form: String, val pos: String)
@Serializable data class Headword(
    val headword_id: String, val lemma: String, val ipa: String? = null,
    val word_family: List<Family> = emptyList(), val note: String = "", val etymology: String? = null
)
@Serializable data class Exercise(
    val en: String, val ja: String, val options: List<String>, val answer_index: Int,
    val answer_form: String? = null, val context: String? = null,
    val uniqueness_checked: Boolean, val substitution_checked: Boolean
) {
    val answer get() = options[answer_index]
}
// Optional headword-wide glosses from Android 0.2 are useful for search.
// Questions and progress always use the individual sense.
@Serializable data class Word(val pos: String? = null, val ja: String? = null)
@Serializable data class Sense(
    val sense_id: String, val headword_id: String, val lemma: String, val pos: String? = null,
    val meaning_ja: String, val level: String, val chapter: Int, val source: String,
    val tags: List<String>, val phrase: Phrase, val cloze: Exercise? = null, val distractors_ja: List<String>,
    val distractors_en: List<String>, val word_form_available: Boolean, val word_form: Exercise? = null,
    val prompt_en: String? = null, val answer_en: String? = null, val related_phrases: List<Phrase> = emptyList(),
    val word: Word? = null
) {
    val englishAnswer get() = answer_en ?: lemma
}
@Serializable private data class CurriculumFile(
    val schema_version: Int, val headwords: List<Headword>, val senses: List<Sense>
)

class Curriculum private constructor(val headwords: Map<String, Headword>, val senses: List<Sense>) {
    val byId = senses.associateBy { it.sense_id }
    val chapters = senses.groupBy { it.chapter }
    val byHeadword = senses.groupBy { it.headword_id }

    companion object {
        fun load(sources: List<String>): Curriculum {
            val heads = linkedMapOf<String, Headword>()
            val senses = mutableListOf<Sense>()
            for (source in sources) {
                val file = kabosuJson.decodeFromString<CurriculumFile>(source)
                require(file.schema_version == 2)
                require(file.headwords.map { it.headword_id }.distinct().size == file.headwords.size)
                for (head in file.headwords) {
                    require(clean(head.headword_id) && clean(head.lemma))
                    require(head.ipa?.let(::clean) != false)
                    require(head.word_family.all { clean(it.form) && it.pos in parts })
                    val existing = heads.putIfAbsent(head.headword_id, head)
                    require(existing == null || existing == head) { head.headword_id }
                }
                senses += file.senses
            }
            val ids = hashSetOf<String>()
            for (sense in senses) {
                require(clean(sense.sense_id) && ids.add(sense.sense_id)) { sense.sense_id }
                require(heads[sense.headword_id]?.lemma == sense.lemma) { sense.sense_id }
                require(sense.chapter in 1..10 && (sense.pos == null || sense.pos in parts) && sense.level in levels)
                require(listOfNotNull(sense.meaning_ja, sense.source, sense.phrase.en, sense.phrase.ja).all(::clean))
                require(sense.prompt_en?.let(::clean) != false)
                require(sense.related_phrases.all { clean(it.en) && it.ja?.let(::clean) != false })
                validateChoices(listOf(sense.meaning_ja) + sense.distractors_ja, sense.sense_id)
                validateChoices(listOf(sense.englishAnswer) + sense.distractors_en, sense.sense_id)
                require(sense.word_form_available == (sense.word_form != null)) { sense.sense_id }
                sense.cloze?.let { validateExercise(it, true, sense.sense_id) }
                sense.word_form?.let { validateExercise(it, false, sense.sense_id) }
            }
            require(senses.groupingBy { it.chapter }.eachCount().values.all { it <= 100 })
            for (group in senses.groupBy { it.lemma.lowercase() }.values.filter { it.size > 1 }) {
                require(group.all { it.prompt_en != null } && group.map { it.prompt_en }.distinct().size == group.size)
                val meanings = group.map { it.meaning_ja }.toSet()
                require(group.none { sense -> sense.distractors_ja.any { it in meanings } })
            }
            return Curriculum(heads, senses.sortedBy { it.chapter })
        }

        private val parts = setOf("noun", "verb", "adjective", "adverb", "preposition", "conjunction")
        private val levels = setOf("basic", "frequent", "essential", "advanced")
        private val badSpace = Regex("[\\r\\n\\t\\u00a0]| {2,}")
        private val gap = Regex("(?<!_)___(?!_)")
        private fun clean(text: String) = text.isNotBlank() && text == text.trim() && !badSpace.containsMatchIn(text)
        private fun validateChoices(options: List<String>, id: String) {
            require(options.size == 4 && options.all(::clean) && options.map { it.lowercase() }.toSet().size == 4) { id }
        }
        private fun validateExercise(exercise: Exercise, requireAnswer: Boolean, id: String) {
            validateChoices(exercise.options, id)
            require(exercise.answer_index in exercise.options.indices) { id }
            require(!requireAnswer || exercise.answer_form != null) { id }
            require(exercise.answer_form == null || exercise.answer_form == exercise.answer) { id }
            require(exercise.uniqueness_checked && exercise.substitution_checked) { id }
            require(clean(exercise.en) && clean(exercise.ja) && gap.findAll(exercise.en).count() == 1 &&
                exercise.en.count { it == '_' } == 3) { id }
        }
    }
}
