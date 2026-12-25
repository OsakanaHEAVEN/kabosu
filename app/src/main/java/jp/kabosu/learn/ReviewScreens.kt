package jp.kabosu.learn

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import jp.kabosu.engine.Mode
import jp.kabosu.engine.Scope
import jp.kabosu.engine.Sense

@Composable internal fun ImmediateReviewScreen(model: KabosuViewModel, run: StudyRun) {
    Column(Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            item {
                Column(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Mascot(Modifier.size(54.dp))
                    Text("すぐに復習して定着させよう！", textAlign = TextAlign.Center,
                        style = MaterialTheme.typography.headlineMedium)
                }
            }
            items(run.remaining.chunked(2)) { pair ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    for (sense in pair) {
                        Pane(Modifier.weight(1f), padding = PaddingValues(13.dp)) {
                            Text(sense.lemma, style = MaterialTheme.typography.titleLarge)
                            Text(sense.meaning_ja, color = SecondaryText, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
        FixedAction {
            Primary("間違えた単語を復習（" + run.remaining.size + "問）", prism = true) { model.startImmediateReview() }
            TextButton(onClick = model::showStudyResults, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Text("結果画面へ", color = SecondaryText)
            }
        }
    }
}

@Composable internal fun ResultsScreen(model: KabosuViewModel, run: StudyRun) {
    val firstSet = run.firstSet
    val correct = firstSet.results.count { it.correct }
    val total = firstSet.results.size
    val fromCards = firstSet.settings.mode == Mode.CARD
    val day = model.snapshot.day(model.today)
    val missed = remember(firstSet) { run.missed }
    val explanations = remember(firstSet) {
        firstSet.results.filter {
            it.question.isTranslationChoice && (it.question.correctIndex == 3 || it.selected == 3)
        }.associateBy({ it.question.sense.sense_id }, { it.question.sense })
    }
    val correctNone = remember(firstSet) {
        val missedIds = missed.mapTo(hashSetOf()) { it.sense_id }
        explanations.values.filterNot { it.sense_id in missedIds }
    }
    Column(Modifier.fillMaxSize()) {
        BackTitle("学習結果", model::quizFinishedBack)
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        val rating = when {
                            correct == total -> "全問正解！"
                            correct * 2 >= total -> "よくできました！"
                            else -> "一歩ずつ、着実に"
                        }
                        Title(rating)
                    }
                    Mascot(Modifier.size(56.dp))
                }
            }
            item(key = run.resultId) { SpectrumCard(model, run) }
            item {
                Pane {
                    Section("わかった数")
                    Text("$correct / $total", style = MaterialTheme.typography.displayMedium)
                    ProgressTrack(if (total == 0) 0f else correct.toFloat() / total, 5.dp)
                    if (missed.isNotEmpty() && !fromCards) {
                        Text("即時復習  " + (missed.size - run.remaining.size) + " / " + missed.size + " 語正解",
                            color = SecondaryText, style = MaterialTheme.typography.labelMedium)
                    }
                    Spacer(Modifier.height(4.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text("解答時間", color = SecondaryText, style = MaterialTheme.typography.labelMedium)
                            Text(duration(run.answerTimeMs), style = MaterialTheme.typography.titleMedium)
                        }
                        Column(Modifier.weight(1f)) {
                            Text("本日の累計問題数", color = SecondaryText, style = MaterialTheme.typography.labelMedium)
                            Text(model.snapshot.day(model.today).answered.toString() + " 問", style = MaterialTheme.typography.titleMedium)
                        }
                    }
                    Spacer(Modifier.height(5.dp))
                    Quota(day, model.preferences)
                }
            }
            item {
                if (fromCards) TextButton(onClick = {
                    model.start(firstSet.settings.copy(mode = Mode.CHOICE, scope = Scope.AUTO, reviewMastery = null,
                        reviewStage = false, onlyIds = firstSet.results.map { it.question.sense.sense_id }.toSet()))
                }) { Text("テストする") }
            }
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Section("初回に間違えた語（" + missed.size + "）")
                    if (run.remaining.isNotEmpty()) TextButton(onClick = { model.startImmediateReview() }, enabled = !model.busy) {
                        Text(run.remaining.size.toString() + "問を復習")
                    } else if (missed.isNotEmpty()) {
                        Text("復習済み", color = Correct, style = MaterialTheme.typography.labelMedium)
                    }
                }
            }
            items(missed, key = { it.sense_id }) { sense ->
                ResultWordRow(model, sense, reviewed = run.remaining.none { it.sense_id == sense.sense_id },
                    explain = sense.sense_id in explanations)
            }
            if (correctNone.isNotEmpty()) {
                item { Section("「どれでもない」で正解した語") }
                items(correctNone, key = { it.sense_id }) { sense ->
                    ResultWordRow(model, sense, reviewed = false, explain = true)
                }
            }
        }
        FixedAction {
            if (!fromCards) Primary("次のセット", enabled = !model.busy) { model.start(firstSet.settings) }
            TextButton(onClick = model::finishStudy, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                Text("教材へ戻る")
            }
        }
    }
}

@Composable private fun ResultWordRow(model: KabosuViewModel, sense: Sense, reviewed: Boolean, explain: Boolean) {
    val progress = model.snapshot.progress(sense.sense_id)
    Pane(Modifier.clickable { model.show(Page.Word(sense.headword_id)) }, padding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(sense.lemma, style = MaterialTheme.typography.titleLarge)
                if (explain) AnswerDetails(sense)
                Text(progress.mastery.label, color = SecondaryText, style = MaterialTheme.typography.labelMedium,
                    modifier = Modifier.border(1.dp, Line, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp))
                if (reviewed) Text("復習済み", color = Correct, style = MaterialTheme.typography.labelMedium)
            }
            Speak(model, sense.sense_id)
            IconButton(onClick = { model.setBookmark(sense.sense_id) },
                modifier = Modifier.semantics { contentDescription = if (progress.bookmarked) "保存済み" else "保存" }) {
                Text(if (progress.bookmarked) "★" else "☆", color = SecondaryText, style = MaterialTheme.typography.titleLarge)
            }
        }
    }
}
