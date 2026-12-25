package jp.kabosu.learn

import android.view.HapticFeedbackConstants
import android.view.SoundEffectConstants
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import jp.kabosu.engine.*
import kotlinx.coroutines.delay

internal val Question.isTranslationChoice: Boolean
    get() = format == Format.en_ja || format == Format.ja_en

@Composable internal fun Mascot(modifier: Modifier = Modifier) {
    Image(painterResource(R.drawable.ic_kabosu), contentDescription = null, modifier = modifier)
}

@Composable internal fun QuizScreen(model: KabosuViewModel, current: ActiveQuiz, onClose: () -> Unit) {
    val session = current.session
    val question = current.question
    val result = current.result
    val card = question.format == Format.card
    val index = session.results.size + if (result == null) 1 else 0
    val view = LocalView.current
    var revealed by rememberSaveable(current.id, index) { mutableStateOf(!current.sheet && !card) }

    val audible = question.audibleSense(result != null, card && revealed)
    DisposableEffect(current.id, index, audible) {
        if (audible != null) model.voice.onQuestion(current.id, index, audible)
        onDispose { model.voice.stop() }
    }

    // A pause and resume can occur within one frame. Both effects must also
    // restart when the phase clock changes even if timing ends up true.
    LaunchedEffect(current, model.timing) {
        if (card || !model.timing) return@LaunchedEffect
        while (true) {
            val active = model.quiz ?: return@LaunchedEffect
            if (active != current) return@LaunchedEffect
            val deadline = if (result == null) question.deadlineMs else active.feedbackMs
            val remaining = deadline - model.elapsed(active)
            if (remaining > 0) delay(remaining)
            else {
                if (result == null) model.submit(Answer.TIMEOUT) else model.nextQuestion()
                delay(16)
            }
        }
    }
    LaunchedEffect(current.id, result) {
        if (result == null || card) return@LaunchedEffect
        if (model.preferences.haptic) view.performHapticFeedback(
            if (result.correct) HapticFeedbackConstants.CLOCK_TICK else HapticFeedbackConstants.LONG_PRESS
        )
        if (model.preferences.sound) view.playSoundEffect(SoundEffectConstants.CLICK)
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onClose, enabled = !model.busy, modifier = Modifier.glassSurface(
                GlassDepth.Quiet, 24.dp, interactive = !model.busy
            ).semantics {
                contentDescription = "閉じる"
            }) { Text("×", color = SecondaryText, style = MaterialTheme.typography.headlineSmall) }
            Text("$index / ${session.slots.size}", Modifier.padding(start = 8.dp), color = SecondaryText, style = MaterialTheme.typography.labelMedium)
            if (!card) Countdown(model, current, Modifier.weight(1f).padding(start = 12.dp))
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val optionHeight = ((maxHeight - 210.dp) / 4).coerceIn(48.dp,
                (58.dp * LocalDensity.current.fontScale).coerceIn(58.dp, 88.dp))
            val viewport = if (maxHeight < 402.dp && !card)
                Modifier.verticalScroll(rememberScrollState()).height(402.dp) else Modifier
            Column(Modifier.fillMaxSize().then(viewport).padding(horizontal = 20.dp, vertical = 10.dp)) {
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    key(current.id, index) {
                        val explain = result != null && question.isTranslationChoice
                        Prompt(model, question, index, card, revealed, explain) { revealed = !revealed }
                    }
                }
                if (!card) {
                    Box(Modifier.fillMaxWidth().height(48.dp), contentAlignment = Alignment.CenterEnd) {
                        if (result != null && audible != null && question.format != Format.en_ja) {
                            Row(Modifier.align(Alignment.CenterStart), verticalAlignment = Alignment.CenterVertically) {
                                Speak(model, audible)
                                Text("正解の発音", color = SecondaryText, style = MaterialTheme.typography.labelMedium)
                            }
                            TextButton(onClick = model::nextQuestion, enabled = !model.busy) {
                                Text("次へ  ›", color = Accent, style = MaterialTheme.typography.labelLarge)
                            }
                        } else TextButton(
                            onClick = { model.submit(Answer.UNKNOWN) },
                            enabled = !model.busy && result == null
                        ) { Text("わからない", color = SecondaryText, style = MaterialTheme.typography.labelMedium) }
                    }
                }
                if (card) {
                    Spacer(Modifier.height(14.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { model.submit(Answer.CARD_UNKNOWN) }, enabled = !model.busy,
                            modifier = Modifier.weight(1f).heightIn(min = 54.dp)) { Text("← わからない") }
                        Primary("覚えた →", Modifier.weight(1f), enabled = !model.busy) { model.submit(Answer.CARD_KNOWN) }
                    }
                } else {
                    Choices(optionHeight, current, model.busy, revealed || result != null, onReveal = { revealed = true }) { choice ->
                        model.submit(if (choice == question.correctIndex) Answer.CORRECT else Answer.WRONG, choice)
                    }
                }
            }
        }
    }
}

@Composable private fun Countdown(model: KabosuViewModel, current: ActiveQuiz, modifier: Modifier) {
    val deadline = current.question.deadlineMs
    var elapsed by remember(current.id, current.question) { mutableLongStateOf(model.elapsed(current)) }
    LaunchedEffect(current, model.timing) {
        val result = current.result
        if (result != null) {
            elapsed = result.elapsedMs
            return@LaunchedEffect
        }
        do {
            if (model.quiz != current) return@LaunchedEffect
            elapsed = model.elapsed(current)
            if (!model.timing || elapsed >= deadline) break
            delay(100)
        } while (true)
    }
    val remaining = (deadline - elapsed).coerceIn(0, deadline)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) { ProgressTrack(remaining.toFloat() / deadline, 3.dp) }
        Box(Modifier.widthIn(min = 40.dp), contentAlignment = Alignment.CenterEnd) {
            Text(((remaining + 999) / 1000).toString() + " 秒", color = SecondaryText,
                style = MaterialTheme.typography.labelMedium)
        }
    }
}

@Composable internal fun AnswerDetails(sense: Sense, align: TextAlign = TextAlign.Start) {
    val width = Modifier.fillMaxWidth()
    Text(sense.meaning_ja, width, textAlign = align, style = MaterialTheme.typography.titleMedium)
    if (sense.englishAnswer != sense.lemma && sense.englishAnswer != sense.phrase.en) {
        Text(sense.englishAnswer, width, textAlign = align, style = MaterialTheme.typography.bodyMedium)
    }
    if (sense.phrase.en != sense.lemma) {
        Text(sense.phrase.en, width, textAlign = align, style = MaterialTheme.typography.bodyMedium)
    }
    sense.phrase.ja?.takeIf { it != sense.meaning_ja }?.let {
        Text(it, width, textAlign = align, color = SecondaryText, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable private fun Prompt(model: KabosuViewModel, question: Question, index: Int,
    card: Boolean, revealed: Boolean, explain: Boolean, flip: () -> Unit) {
    val sense = question.sense
    val onSwipe by rememberUpdatedState<(Answer) -> Unit>({ model.submit(it) })
    val interaction = if (!card) Modifier else Modifier.clickable(role = Role.Button, onClickLabel = "カードをめくる", onClick = flip)
        .pointerInput(index) {
            var distance = 0f
            detectHorizontalDragGestures(
                onDragStart = { distance = 0f },
                onHorizontalDrag = { change, drag -> change.consume(); distance += drag },
                onDragEnd = {
                    if (distance > 70.dp.toPx()) onSwipe(Answer.CARD_KNOWN)
                    if (distance < -70.dp.toPx()) onSwipe(Answer.CARD_UNKNOWN)
                }
            )
        }
    val clue = when (question.format) {
        Format.en_ja, Format.card -> sense.lemma
        Format.ja_en -> sense.meaning_ja
        Format.cloze -> checkNotNull(sense.cloze).en
        Format.word_form -> checkNotNull(sense.word_form).en
    }
    Pane(interaction.fillMaxSize().testTag("quiz-prompt"), PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
        val promptScroll = key(explain) { rememberScrollState() }
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(promptScroll),
            verticalArrangement = Arrangement.Center) {
            if (explain) {
                Text(sense.lemma, Modifier.fillMaxWidth(), textAlign = TextAlign.Center,
                    style = MaterialTheme.typography.titleLarge)
                AnswerDetails(sense, TextAlign.Center)
            } else Box(Modifier.fillMaxWidth().heightIn(min = 76.dp), contentAlignment = Alignment.Center) {
                Text(if (card && revealed) sense.meaning_ja else clue, textAlign = TextAlign.Center,
                    style = when {
                        question.format.sentence -> MaterialTheme.typography.headlineSmall
                        question.format == Format.ja_en || card && revealed -> MaterialTheme.typography.headlineMedium
                        else -> MaterialTheme.typography.displayMedium
                    })
            }
            if (!explain && (question.format == Format.en_ja || card && !revealed)) {
                // Reserve the same line even when the short context is absent.
                Text(sense.prompt_en.orEmpty(), modifier = Modifier.fillMaxWidth(), textAlign = TextAlign.Center,
                    color = Paper, style = MaterialTheme.typography.bodyLarge)
            }
        }
        val saved = model.snapshot.progress(sense.sense_id).bookmarked
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            if (question.format == Format.en_ja || card && !revealed) Speak(model, sense.sense_id)
            Spacer(Modifier.weight(1f))
            IconButton(onClick = { model.setBookmark(sense.sense_id) }, modifier = Modifier
                .glassSurface(GlassDepth.Quiet, 24.dp, interactive = true)) {
                Text(if (saved) "★" else "☆", color = if (saved) Paper else SecondaryText,
                    modifier = Modifier.clearAndSetSemantics { contentDescription = if (saved) "保存済み" else "保存" },
                    style = MaterialTheme.typography.titleLarge)
            }
        }
    }
}

@Composable private fun Choices(height: androidx.compose.ui.unit.Dp, current: ActiveQuiz, busy: Boolean, visible: Boolean, onReveal: () -> Unit, choose: (Int) -> Unit) {
    val question = current.question
    val result = current.result
    Box {
        val visibility = if (visible) Modifier else Modifier.alpha(0f).clearAndSetSemantics {}
        Column(visibility.fillMaxWidth().testTag("quiz-options"), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            question.options.forEachIndexed { index, option ->
                val status = when {
                    result == null -> null
                    question.correctIndex == index -> true
                    result.answer == Answer.WRONG && result.selected == index -> false
                    else -> null
                }
                key(current.id, current.question, index) {
                    AnswerOption(height, index, option, status, result != null && status == null,
                        visible && result == null && !busy) { choose(index) }
                }
            }
        }
        if (!visible) Box(Modifier.matchParentSize(), contentAlignment = Alignment.Center) {
            OutlinedButton(onClick = onReveal, enabled = !busy) { Text("選択肢を表示") }
        }
    }
}

@Composable private fun AnswerOption(height: androidx.compose.ui.unit.Dp, index: Int, value: String, status: Boolean?, dim: Boolean, enabled: Boolean, choose: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    val palette = LocalPalette.current
    val border = when (status) { true -> Correct.copy(alpha = .65f); false -> Miss.copy(alpha = .4f); null -> palette.choiceOutline }
    val face = when (status) { true -> palette.correctWash; false -> palette.missWash; null -> palette.elevated }
    val color = when (status) { true -> Correct; false -> Miss; null -> SecondaryText }
    Row(
        Modifier.fillMaxWidth().height(height).clip(shape)
            .glassSurface(if (dim) GlassDepth.Quiet else GlassDepth.Surface, 16.dp, edge = border, interactive = enabled, face = face)
            .semantics { if (status != null) stateDescription = if (status) "正解" else "誤答" }
            .clickable(enabled = enabled, role = Role.Button, onClick = choose).padding(horizontal = 14.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Box(Modifier.size(26.dp), contentAlignment = Alignment.Center) {
            val mark = when (status) { true -> "○"; false -> "×"; null -> (index + 1).toString() }
            Text(mark, color = color, style = MaterialTheme.typography.titleSmall)
        }
        Text(value, modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()), color = if (dim) SecondaryText else Paper, style = MaterialTheme.typography.bodyLarge)
    }
}
