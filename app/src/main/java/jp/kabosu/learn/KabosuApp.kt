package jp.kabosu.learn

import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Velocity
import jp.kabosu.engine.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

internal val Deep = Color(0xFF0D0E12)
internal val Ink = Color(0xFF121318)
internal val Panel = Color(0xFF1A1B21)
internal val Line = Color.White.copy(alpha = .07f)
internal val Accent = Color(0xFFE5E5EB)
internal val AccentWash = Color.White.copy(alpha = .055f)
internal val AccentLine = Color.White.copy(alpha = .16f)
internal val OnAccent = Color(0xFF171719)
internal val Paper = Color(0xFFF5F5F7)
internal val SecondaryText = Color(0xFFA5A6B0)
internal val Quiet = Color(0xFF686A75)
internal val Miss = Color(0xFFDE9298)
internal val Correct = Color(0xFF91C8AC)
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
    MaterialTheme(
        typography = KabosuType,
        colorScheme = darkColorScheme(
            primary = Accent, onPrimary = OnAccent, primaryContainer = Color(0xFF242428),
            onPrimaryContainer = Accent, background = Ink, onBackground = Paper,
            surface = Panel, onSurface = Paper, surfaceVariant = Panel, onSurfaceVariant = SecondaryText,
            surfaceContainer = Panel, surfaceContainerHigh = Color(0xFF202024),
            error = Miss, onError = Ink, outline = Quiet, outlineVariant = Line,
            secondary = Accent, onSecondary = OnAccent, secondaryContainer = Color(0xFF242428), onSecondaryContainer = Accent
        )
    ) {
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
                        .background(Brush.verticalGradient(listOf(Deep, Ink, Deep))), contentAlignment = Alignment.TopCenter) {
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
            if (closeQuiz) GlassAlertDialog(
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
    prism: Boolean = false, emphasized: Boolean = false, onClick: () -> Unit) {
    val shape = RoundedCornerShape(17.dp)
    Button(onClick = onClick, enabled = enabled, shape = shape,
        colors = ButtonDefaults.buttonColors(containerColor = if (emphasized) Color.White.copy(alpha = .09f) else Color.Transparent,
            contentColor = Paper, disabledContainerColor = Panel, disabledContentColor = Quiet),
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

internal fun currentChapter(curriculum: Curriculum, snapshot: Snapshot): Int? =
    curriculum.chapters.keys.filter { it in snapshot.unlocked }.maxOrNull()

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
    Canvas(Modifier.fillMaxWidth().height(height).clip(CircleShape).semantics {
        progressBarRangeInfo = ProgressBarRangeInfo(amount, 0f..1f)
    }) {
        drawRect(Line)
        if (amount > 0) drawRoundRect(Brush.horizontalGradient(Spectrum, endX = size.width * amount),
            size = Size(size.width * amount, size.height), cornerRadius = CornerRadius(size.height / 2))
    }
}

@Composable private fun PrismMark() {
    Canvas(Modifier.size(38.dp)) {
        val d = size.width
        drawCircle(Color(0xFF19191E))
        drawCircle(Brush.sweepGradient(Spectrum.map { it.copy(alpha = .32f) } + Spectrum.first().copy(alpha = .32f)),
            radius = d * .47f, style = Stroke(1.dp.toPx()))
        val facet = Path().apply {
            moveTo(d * .23f, d * .60f)
            lineTo(d * .36f, d * .32f)
            lineTo(d * .61f, d * .28f)
            lineTo(d * .78f, d * .51f)
            lineTo(d * .66f, d * .73f)
            lineTo(d * .39f, d * .77f)
            close()
        }
        drawPath(facet, Brush.linearGradient(Spectrum.map { it.copy(alpha = .51f) }))
        val leaf = Path().apply {
            moveTo(d * .51f, d * .31f)
            quadraticTo(d * .55f, d * .14f, d * .72f, d * .16f)
            quadraticTo(d * .68f, d * .29f, d * .51f, d * .31f)
        }
        drawPath(leaf, Color(0xFFB7B1BF))
    }
}

@Composable private fun HomeScreen(model: KabosuViewModel, engine: StudyEngine) = Body {
    val curriculum = engine.curriculum
    val total = curriculum.senses.size
    val known = curriculum.senses.count { model.snapshot.progress(it.sense_id).state == State.graduated }
    val next = currentChapter(curriculum, model.snapshot)
    val day = model.snapshot.day(model.today)
    val am = model.morning
    val goal = if (am) model.preferences.morningGoal else model.preferences.afternoonGoal
    val count = day.count(am)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text("kabosu", style = MaterialTheme.typography.headlineMedium)
        PrismMark()
    }
    Pane {
        Text("TOEIC 600 単語", style = MaterialTheme.typography.titleLarge)
        Text(if (am) "午前のノルマ" else "午後のノルマ", color = SecondaryText, style = MaterialTheme.typography.labelLarge)
        Text(if (day.met(am, goal)) "達成済み" else "あと ${(goal - count).coerceAtLeast(0)} 問",
            style = MaterialTheme.typography.displayMedium)
        Quota(day, model.preferences)
        Spacer(Modifier.height(8.dp))
        Primary("はじめる" + if (next != null) "  ·  " + chapterName(next) else "",
            enabled = next != null, prism = true, emphasized = true) {
            model.show(Page.Setup(model.preferences.options()))
        }
    }
    Pane(depth = GlassDepth.Quiet) {
        Text("卒業した語義  $known / $total", style = MaterialTheme.typography.labelLarge)
        ProgressTrack(if (total == 0) 0f else known.toFloat() / total, 4.dp)
    }
    Section("チャプター")
    for (chapter in 1..10) {
        val senses = curriculum.chapters[chapter].orEmpty()
        val unlocked = chapter in model.snapshot.unlocked
        val available = senses.isNotEmpty() && unlocked
        Pane(padding = PaddingValues(horizontal = 14.dp, vertical = 9.dp), depth = GlassDepth.Quiet) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(36.dp).background(if (available) AccentWash else Ink, CircleShape)
                    .border(1.dp, if (available) AccentLine else Line, CircleShape),
                    contentAlignment = Alignment.Center) {
                    Text(chapter.toString(), color = if (available) Accent else SecondaryText,
                        style = MaterialTheme.typography.labelLarge)
                }
                Column(Modifier.weight(1f).alpha(if (available) 1f else .72f)) {
                    Text(chapterName(chapter), style = MaterialTheme.typography.titleSmall)
                    Text(when {
                        senses.isEmpty() -> "未提供"
                        !unlocked -> "🔒 ロック中"
                        else -> senses.count { model.snapshot.progress(it.sense_id).state == State.graduated }.toString() +
                            " / " + senses.size + " 覚えた"
                    }, color = SecondaryText, style = MaterialTheme.typography.bodySmall)
                }
                TextButton(onClick = { model.show(Page.Words(chapter)) }) {
                    Text("詳細", color = if (available) Accent else SecondaryText)
                }
            }
        }
    }
    OutlinedButton(onClick = { model.show(Page.Setup(model.preferences.options().copy(reviewStage = true))) },
        modifier = Modifier.fillMaxWidth().heightIn(min = 54.dp)) { Text("復習ステージ") }
}

@Composable private fun FinishedScreen(model: KabosuViewModel) = Body {
    Mascot(Modifier.align(Alignment.CenterHorizontally).size(108.dp))
    Title("今日は終わり", "この時間帯のノルマを達成しました。")
    Pane { Quota(model.snapshot.day(model.today), model.preferences) }
    Primary("教材に戻る") { model.tab(Page.Home) }
}
