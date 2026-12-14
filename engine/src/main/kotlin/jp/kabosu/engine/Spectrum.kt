package jp.kabosu.engine

enum class Level {
    NEW, WEAK, FAINT, FAMILIAR, PERFECT;

    fun answer(correct: Boolean, retry: Boolean, alreadyAnswered: Boolean): Level = when {
        retry -> this
        !correct -> WEAK
        alreadyAnswered -> this
        this == NEW || this == WEAK -> FAINT
        this == FAINT -> FAMILIAR
        else -> PERFECT
    }
}

data class Distribution(val counts: List<Int>, val total: Int) {
    val learned get() = counts.sum()
    fun fraction(count: Float) = if (total == 0) 0f else count / total
}

fun Snapshot.distribution(ids: Set<String>): Distribution {
    val bins = IntArray(Level.entries.size)
    for (id in ids) bins[progress[id]?.spectrum?.ordinal ?: 0]++
    return Distribution(listOf(Level.PERFECT, Level.FAMILIAR, Level.FAINT, Level.WEAK)
        .map { bins[it.ordinal] }, ids.size)
}
