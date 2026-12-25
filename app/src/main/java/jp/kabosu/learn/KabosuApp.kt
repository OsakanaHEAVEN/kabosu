package jp.kabosu.learn

import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.Velocity
import jp.kabosu.engine.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

internal val Corner = RoundedCornerShape(18.dp)
@Composable fun KabosuApp(model: KabosuViewModel, staticGlass: Boolean = false, stillPrism: Boolean = false) {
    val snackbar = remember { SnackbarHostState() }
    var closeQuiz by rememberSaveable { mutableStateOf(false) }
    val showClose: (Boolean) -> Unit = { value ->
        closeQuiz = value
        model.onInterruptionPrompt(value)
    }
    val page = model.page
    DisposableEffect(page) { onDispose { model.voice.stop() } }
    val showTabs = page == Page.Home || page == Page.Stats || page == Page.Settings
    val sampleBackdrop = Build.VERSION.SDK_INT >= 33 && !staticGlass && LocalView.current.isHardwareAccelerated
    val backdrop = rememberGraphicsLayer()
    val motion = rememberGlassMotion(model.foreground)
    val prismTime = rememberPrismTime(motion && !stillPrism && (showTabs || page is Page.Setup))
    val scrollLight = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val settledMotion by rememberUpdatedState(motion)
    val scrollObserver = remember {
        object : NestedScrollConnection {
            override suspend fun onPostFling(consumed: Velocity, available: Velocity): Velocity {
                if (settledMotion && kotlin.math.abs(consumed.y) > 24f) scope.launch {
                    scrollLight.snapTo(if (consumed.y > 0f) .35f else -.35f)
                    scrollLight.animateTo(0f, tween(240))
                }
                return Velocity.Zero
            }
        }
    }
    LaunchedEffect(model.error) {
        val message = model.error ?: return@LaunchedEffect
        snackbar.showSnackbar(message)
        model.dismissError()
    }
    LaunchedEffect(model.foreground) {
        if (model.foreground) while (true) {
            model.tickDate()
            delay(15_000)
        }
    }
    BackHandler(enabled = page != Page.Home) {
        if (!model.busy) {
            if (page == Page.Quiz) showClose(true) else model.back()
        }
    }
    KabosuTheme(model.preferences.theme) {
        CompositionLocalProvider(
            LocalGlassMotion provides motion,
            LocalPrismTime provides prismTime,
            LocalNavClearance provides if (showTabs) GlassNavClearance else 0.dp
        ) {
            Scaffold(containerColor = Deep, contentColor = Paper, snackbarHost = {
                SnackbarHost(snackbar, modifier = Modifier.padding(bottom = LocalNavClearance.current))
            }) { padding ->
                Box(Modifier.fillMaxSize().padding(padding)) {
                    val captured = if (showTabs && sampleBackdrop) Modifier.recordBackdrop(backdrop) else Modifier
                    val scroll = if (showTabs && motion) Modifier.nestedScroll(scrollObserver) else Modifier
                    Box(Modifier.fillMaxSize().then(captured).then(scroll)
                        .background(Deep), contentAlignment = Alignment.TopCenter) {
                        Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().fillMaxHeight()) {
                            val engine = model.engine
                            if (engine == null) {
                                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                    if (model.busy) CircularProgressIndicator()
                                    else Text("教材を開けませんでした", color = Miss)
                                }
                            } else key(page::class) {
                                when (page) {
                                    Page.Home -> HomeScreen(model, engine)
                                    Page.Stats -> StatsScreen(model, engine.curriculum)
                                    Page.Settings -> SettingsScreen(model)
                                    is Page.Setup -> SetupScreen(model, engine, page.selection)
                                    is Page.Words -> WordsScreen(model, engine.curriculum, page.chapter)
                                    is Page.Word -> WordScreen(model, engine.curriculum, page.headwordId)
                                    Page.Quiz -> model.quiz?.let { QuizScreen(model, it) { showClose(true) } }
                                    Page.ImmediateReview -> model.run?.let { ImmediateReviewScreen(model, it) }
                                    Page.Results -> model.run?.let { ResultsScreen(model, it) }
                                    Page.Finished -> FinishedScreen(model)
                                }
                            }
                        }
                    }
                    if (showTabs) Box(Modifier.align(Alignment.BottomCenter)) {
                        GlassNavigation(page, backdrop, !sampleBackdrop, model::tab, scrollLight = { scrollLight.value }) { target, color ->
                            TabGlyph(target, color)
                        }
                    }
                }
            }
            if (closeQuiz && page == Page.Quiz) GlassAlertDialog(
                onDismissRequest = { showClose(false) },
                title = { Text("このセットを中断しますか？") },
                text = { Text("解答済みの問題は保存されます。") },
                confirmButton = { TextButton(onClick = { closeQuiz = false; model.interrupt() }) { Text("中断する") } },
                dismissButton = { TextButton(onClick = { showClose(false) }) { Text("続ける") } }
            )
        }
    }
}

@Composable private fun TabGlyph(page: Page, color: Color) {
    Canvas(Modifier.size(22.dp)) {
        val unit = size.width / 24f
        val stroke = Stroke(1.8f * unit, cap = StrokeCap.Round, join = StrokeJoin.Round)
        fun at(x: Float, y: Float) = Offset(x * unit, y * unit)
        when (page) {
            Page.Home -> {
                drawRoundRect(color, at(5f, 3f), Size(14f * unit, 18f * unit), CornerRadius(2f * unit), style = stroke)
                drawLine(color, at(9f, 8f), at(15f, 8f), stroke.width, StrokeCap.Round)
                drawLine(color, at(9f, 12f), at(15f, 12f), stroke.width, StrokeCap.Round)
            }
            Page.Stats -> {
                val path = Path().apply { moveTo(4f * unit, 4f * unit); lineTo(4f * unit, 20f * unit); lineTo(21f * unit, 20f * unit) }
                drawPath(path, color, style = stroke)
                for ((x, y) in listOf(8f to 13f, 13f to 10f, 18f to 6f)) {
                    drawLine(color, at(x, 17f), at(x, y), stroke.width, StrokeCap.Round)
                }
            }
            else -> {
                drawCircle(color, 3.5f * unit, at(12f, 7.5f), style = stroke)
                val path = Path().apply {
                    moveTo(5f * unit, 20f * unit)
                    cubicTo(5f * unit, 12.5f * unit, 19f * unit, 12.5f * unit, 19f * unit, 20f * unit)
                }
                drawPath(path, color, style = stroke)
            }
        }
    }
}

@Composable internal fun Title(text: String, info: String? = null) {
    Text(text, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
    if (info != null) Text(info, color = SecondaryText, style = MaterialTheme.typography.bodyMedium)
}

@Composable internal fun Section(text: String) {
    Text(text, color = Paper, style = MaterialTheme.typography.titleMedium)
}

@Composable internal fun BackTitle(title: String, back: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = back) { Text("‹ 戻る", color = SecondaryText) }
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 8.dp))
    }
}

@Composable internal fun Pane(
    modifier: Modifier = Modifier,
    padding: PaddingValues = PaddingValues(18.dp),
    depth: GlassDepth = GlassDepth.Surface,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(modifier.fillMaxWidth().glassSurface(depth).padding(padding),
        verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
}

@Composable internal fun Body(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.fillMaxWidth().verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 14.dp + LocalNavClearance.current),
        verticalArrangement = Arrangement.spacedBy(14.dp), content = content
    )
}

@Composable internal fun Primary(text: String, modifier: Modifier = Modifier, enabled: Boolean = true,
    prism: Boolean = false, onClick: () -> Unit) {
    val shape = RoundedCornerShape(17.dp)
    Button(onClick = onClick, enabled = enabled, shape = shape,
        colors = ButtonDefaults.buttonColors(containerColor = Accent, contentColor = OnAccent,
            disabledContainerColor = Panel, disabledContentColor = Quiet),
        modifier = modifier.fillMaxWidth().heightIn(min = 54.dp).clip(shape)
            .glassSurface(GlassDepth.Raised, 17.dp, prism = prism, interactive = enabled)) {
        Text(text, style = MaterialTheme.typography.titleMedium)
    }
}

@Composable internal fun FixedAction(content: @Composable ColumnScope.() -> Unit) {
    Surface(color = Deep, tonalElevation = 0.dp) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp), content = content)
    }
}

internal fun chapterName(chapter: Int): String = "チャプター " + chapter + " · " + when (chapter) {
    in 1..4 -> "基礎"
    in 5..7 -> "頻出"
    in 8..9 -> "必須"
    else -> "発展"
}

internal fun partName(pos: String) = when (pos) {
    "verb" -> "動詞"
    "noun" -> "名詞"
    "adjective" -> "形容詞"
    "adverb" -> "副詞"
    "preposition" -> "前置詞"
    "conjunction" -> "接続詞"
    else -> pos
}

@Composable internal fun Quota(day: Daily, prefs: Preferences, showRemaining: Boolean = false) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
        for ((am, name, goal) in listOf(Triple(true, "午前", prefs.morningGoal), Triple(false, "午後", prefs.afternoonGoal))) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(name + "  " + day.count(am) + " / " + goal +
                    if (day.met(am, goal)) " ✓" else "", color = SecondaryText, style = MaterialTheme.typography.labelMedium)
                ProgressTrack(if (day.met(am, goal)) 1f else day.count(am).toFloat() / goal, 4.dp)
                if (showRemaining) Text(
                    if (day.met(am, goal)) "達成済み" else "あと " + (goal - day.count(am)).coerceAtLeast(0) + " 問",
                    color = SecondaryText, style = MaterialTheme.typography.labelSmall
                )
            }
        }
    }
}

@Composable internal fun ProgressTrack(value: Float, height: androidx.compose.ui.unit.Dp) {
    val amount = value.coerceIn(0f, 1f)
    val palette = LocalPalette.current
    Canvas(Modifier.fillMaxWidth().height(height).clip(CircleShape).semantics {
        progressBarRangeInfo = ProgressBarRangeInfo(amount, 0f..1f)
    }) {
        drawRect(palette.outline)
        if (amount > 0) drawRoundRect(palette.accent,
            size = Size(size.width * amount, size.height), cornerRadius = CornerRadius(size.height / 2))
    }
}

@Composable private fun HomeHeading(text: String, size: Int, modifier: Modifier = Modifier) {
    androidx.compose.material3.Text(text, modifier, fontFamily = FontFamily.Serif, fontSize = size.sp,
        fontWeight = FontWeight.Normal, lineHeight = (size * 1.22f).sp, letterSpacing = (-.35).sp)
}

@Composable private fun HomeScreen(model: KabosuViewModel, engine: StudyEngine) = Body {
    val curriculum = engine.curriculum
    val prefs = model.preferences
    val snapshot = model.snapshot
    val day = snapshot.day(model.today)
    val am = model.morning
    val chapters = remember(curriculum, snapshot.progress) {
        curriculum.chapters.mapValues { (_, senses) ->
            snapshot.distribution(senses.mapTo(hashSetOf()) { it.sense_id })
        }
    }
    val current = chapters.entries.firstOrNull { it.value.learned < it.value.total } ?: chapters.entries.lastOrNull()
    Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        HomeHeading("kabosu", 27, Modifier.weight(1f))
        IconButton(onClick = { model.show(Page.Setup(prefs.options())) }, enabled = !model.busy,
            modifier = Modifier.semantics { contentDescription = "学習設定" }) {
            val color = Paper
            Canvas(Modifier.size(24.dp)) {
                val unit = size.minDimension / 24
                drawCircle(color, 7.2f * unit, style = Stroke(1.7f * unit))
                drawCircle(color, 1.8f * unit)
                repeat(8) {
                    rotate(it * 45f) {
                        drawLine(color, center - Offset(0f, 7.5f * unit), center - Offset(0f, 9.7f * unit), 1.6f * unit)
                    }
                }
            }
        }
    }
    if (current != null) {
        Spacer(Modifier.height(6.dp))
        ChapterSummary(current.key, current.value)
    }
    val period = if (am) "午前" else "午後"
    val goal = if (am) prefs.morningGoal else prefs.afternoonGoal
    Text("$period  ${day.count(am)} / $goal    ·    今日  ${day.answered} / ${prefs.morningGoal + prefs.afternoonGoal} 問",
        Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodyMedium)
    Button(onClick = model::begin, enabled = current != null && !model.busy,
        shape = RoundedCornerShape(7.dp), modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)) {
        Text(if (model.hasCheckpoint) "はじめる  ·  続きから" else "はじめる",
            style = MaterialTheme.typography.titleMedium)
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        val mode = Mode.entries.firstOrNull { it.name == prefs.normalMode } ?: Mode.CHOICE
        val format = if (mode != Mode.CHOICE) mode.label else
            if (prefs.normalDirection == Format.ja_en.name) "日英" else "英日・日英"
        val seconds = if (mode == Mode.CLOZE) prefs.sentenceSeconds else prefs.wordSeconds
        Text("$format  ·  ${seconds}秒", Modifier.weight(1f), color = SecondaryText)
        TextButton(onClick = { model.show(Page.Words(null)) }) { Text("単語一覧") }
    }
    val perfect = chapters.values.sumOf { it.counts.first() }
    HomeHeading("完璧  $perfect / ${curriculum.senses.size}", 17)
    Column {
        chapters.forEach { (chapter, distribution) ->
            ChapterRow(chapter, distribution, chapter == current?.key, chapter == chapters.keys.first(),
                chapter == chapters.keys.last()) { model.show(Page.Words(chapter)) }
        }
    }
    OutlinedButton(onClick = { model.show(Page.Setup(prefs.options().copy(reviewStage = true))) },
        modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)) { Text("復習ステージ") }
}

@Composable private fun ChapterSummary(chapter: Int, dist: Distribution) {
    val palette = LocalPalette.current
    val labels = listOf("完璧", "ちょっとわかる", "うろ覚え", "苦手")
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.heightIn(min = 34.dp), contentAlignment = Alignment.CenterStart) {
            HomeHeading("Chapter " + chapter.toString().padStart(2, '0'), 24)
        }
        Canvas(Modifier.fillMaxWidth().height(9.dp)) {
            drawRect(palette.outline)
            var left = 0f
            dist.counts.forEachIndexed { i, count ->
                val width = size.width * dist.fraction(count.toFloat())
                drawRect(palette.spectrum[i], Offset(left, 0f), Size(width, size.height))
                left += width
            }
        }
        Text("学習済み  ${dist.learned} / ${dist.total}語    ·    未学習 ${dist.total - dist.learned}",
            color = SecondaryText, style = MaterialTheme.typography.bodyLarge)
        Column {
            for (pair in labels.indices.chunked(2)) {
                Row(Modifier.fillMaxWidth()) {
                    for (i in pair) {
                        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(8.dp).background(palette.spectrum[i]))
                            Spacer(Modifier.width(7.dp))
                            Text("${labels[i]}  ${dist.counts[i]}", style = MaterialTheme.typography.bodySmall)
                        }
                    }
                }
            }
        }
    }
}

@Composable private fun ChapterRow(chapter: Int, dist: Distribution, current: Boolean, first: Boolean,
    last: Boolean, open: () -> Unit) {
    val line = Line
    Row(Modifier.fillMaxWidth().heightIn(min = 62.dp)
        .semantics { contentDescription = "第${chapter}章の詳細" }
        .clickable(role = Role.Button, onClick = open)
        .drawBehind {
            val x = 16.dp.toPx()
            val half = size.height / 2
            if (!first) drawLine(line, Offset(x, 0f), Offset(x, half - x), 1.dp.toPx())
            if (!last) {
                drawLine(line, Offset(x, half + x), Offset(x, size.height), 1.dp.toPx())
                drawLine(line, Offset(48.dp.toPx(), size.height), Offset(size.width, size.height), .5.dp.toPx())
            }
        }, verticalAlignment = Alignment.CenterVertically) {
        val badge = RoundedCornerShape(3.dp)
        Box(Modifier.size(32.dp).background(if (current) AccentWash else Deep, badge)
            .border(1.dp, if (current) Accent else Line, badge), contentAlignment = Alignment.Center) {
            HomeHeading(chapter.toString().padStart(2, '0'), 15)
        }
        Spacer(Modifier.width(16.dp))
        Text(chapterName(chapter).substringAfter(" · "), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        HomeHeading("${dist.counts.first()} / ${dist.total}", 16)
    }
}

@Composable private fun FinishedScreen(model: KabosuViewModel) = Body {
    Mascot(Modifier.align(Alignment.CenterHorizontally).size(108.dp))
    Title("今日は終わり", "この時間帯のノルマを達成しました。")
    Pane { Quota(model.snapshot.day(model.today), model.preferences) }
    Primary("教材に戻る") { model.tab(Page.Home) }
}
