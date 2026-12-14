package jp.kabosu.learn

import android.content.res.AssetManager
import jp.kabosu.engine.Curriculum

fun AssetManager.loadCurriculum(): Curriculum {
    val files = list("curriculum").orEmpty().filter { it.endsWith(".json") }.sorted()
    require(files.isNotEmpty())
    return Curriculum.load(files.map { name ->
        open("curriculum/$name").bufferedReader(Charsets.UTF_8).use { it.readText() }
    })
}
