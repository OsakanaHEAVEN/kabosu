package jp.kabosu.engine

import java.io.File
import kotlin.random.Random
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import org.junit.Assert.*
import org.junit.Test

class ChoiceBankTest {
    private val curriculum = Curriculum.load(File(System.getProperty("curriculum")).listFiles()!!
        .filter { it.extension == "json" }.sorted().map { it.readText() })
    private val bank = ChoiceBank(curriculum)
    private val directions = listOf(Format.en_ja, Format.ja_en)

    @Test fun everyPossibleTripleHasDistinctAlternatives() {
        // Check the entire pool, including pairs of wrong options. A headword may
        // have multiple senses and one phrase can be indexed by multiple headwords.
        fun units(text: String) = text.split('、', '・', '／').map { it.trim() }
        val heads = curriculum.senses.groupBy { it.meaning_ja }
        val forms = curriculum.senses.flatMap { listOf(it.lemma to it, it.englishAnswer to it) }
            .groupBy({ it.first }, { it.second })
        val oldJa = curriculum.senses.flatMapTo(hashSetOf()) { it.distractors_ja }
        val oldEn = curriculum.senses.flatMapTo(hashSetOf()) { it.distractors_en }
        val singleWords = curriculum.senses.map { it.englishAnswer }.filter { ' ' !in it }.toSet()
        for (sense in curriculum.senses) {
            val id = sense.sense_id
            val ja = bank.distractors(sense, Format.en_ja)
            val en = bank.distractors(sense, Format.ja_en)
            assertTrue(id, ja.size >= 3 && en.size >= 3)
            assertTrue(id, ja.all { it in oldJa })
            assertTrue(id, en.all { it in oldEn || it in singleWords })
            assertTrue(id, en.all { (' ' in it) == (' ' in sense.englishAnswer) })
            val meanings = hashSetOf<String>()
            val lemmas = hashSetOf<String>()
            for (option in ja + sense.meaning_ja) {
                assertTrue(id, units(option).distinct().all { meanings.add(it) })
                assertTrue(id, heads[option].orEmpty().map { it.lemma }.distinct().all { lemmas.add(it) })
            }
            meanings.clear()
            val labels = hashSetOf<String>()
            for (option in en + sense.englishAnswer) {
                assertTrue(id, labels.add(option.lowercase()))
                val translations = forms[option].orEmpty().flatMap { curriculum.byHeadword.getValue(it.headword_id) }
                    .flatMap { units(it.meaning_ja) }.distinct()
                assertTrue(id, translations.all { meanings.add(it) })
            }
        }
    }

    @Test fun semanticAlternativesWithoutLiteralOverlapStayApart() {
        // Stable IDs of easily confused glosses from the bilingual review.
        val conflicts = listOf(
            listOf(53, 61, 232), listOf(11, 46, 127), listOf(27, 28), listOf(16, 56),
            listOf(386, 387), listOf(45, 154), listOf(35, 252, 750), listOf(195, 835),
            listOf(35, 279), listOf(160, 417), listOf(203, 249), listOf(687, 688),
            listOf(245, 145), listOf(570, 785, 100), listOf(93, 267), listOf(312, 311)
        )
        for (group in conflicts) {
            val senses = group.map { curriculum.byId.getValue("kabosu-s" + it.toString().padStart(4, '0')) }
            for (target in senses) for (other in senses - target) {
                assertFalse(target.sense_id, other.meaning_ja in bank.distractors(target, Format.en_ja))
                assertFalse(target.sense_id, other.englishAnswer in bank.distractors(target, Format.ja_en))
            }
        }
    }

    @Test fun allPositionsAreIndependentIncludingAfterTwoIdenticalAnswers() {
        for (direction in directions) {
            val counts = IntArray(4)
            val afterDouble = Array(4) { IntArray(4) }
            val random = Random(9876 + direction.ordinal)
            var previous = -1
            var run = 0
            repeat(100) {
                for (sense in curriculum.senses) {
                    val answer = if (direction == Format.en_ja) sense.meaning_ja else sense.englishAnswer
                    val choices = bank.draw(sense, direction, random)
                    val index = choices.correctIndex
                    assertEquals(4, choices.options.size)
                    assertEquals(4, choices.options.distinct().size)
                    assertEquals("どれでもない", choices.options.last())
                    assertEquals(if (index == 3) -1 else index, choices.options.indexOf(answer))
                    counts[index]++
                    if (run >= 2) afterDouble[previous][index]++
                    run = if (previous == index) run + 1 else 1
                    previous = index
                }
            }
            assertTrue(counts.contentToString(), counts.all { it in 24_000..26_000 })
            for (row in afterDouble) assertTrue(row.contentToString(), row.all { it in 1_320..1_810 })
        }
    }

    @Test fun partialBookUsesTheOriginalChoicesAndCanRestoreAnAbsentAnswer() {
        val sense = curriculum.senses.first()
        val source = buildJsonObject {
            put("schema_version", 2)
            put("headwords", kabosuJson.encodeToJsonElement(listOf(curriculum.headwords.getValue(sense.headword_id))))
            put("senses", kabosuJson.encodeToJsonElement(listOf(sense)))
        }
        val legacy = ChoiceBank(Curriculum.load(listOf(source.toString())))
        for (direction in directions) {
            val random = Random(19)
            val absent = List(40) { legacy.draw(sense, direction, random) }.first { it.correctIndex == 3 }
            val original = if (direction == Format.en_ja) sense.distractors_ja else sense.distractors_en
            assertEquals(original.toSet(), absent.options.take(3).toSet())
            assertEquals(absent, kabosuJson.decodeFromString<ChoiceSet>(kabosuJson.encodeToString(absent)))
        }
    }
}
