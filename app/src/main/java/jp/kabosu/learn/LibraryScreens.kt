package jp.kabosu.learn

import android.Manifest
import android.app.TimePickerDialog
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import java.time.LocalDate
import java.time.LocalTime
import jp.kabosu.engine.*

@Composable internal fun SetupScreen(model: KabosuViewModel, engine: StudyEngine, initial: StudyOptions) {
    var options by remember(initial) { mutableStateOf(initial) }
    var expanded by remember { mutableStateOf(false) }
    val defaultCard = options.scope == Scope.AUTO
    val choices = engine.eligible(model.snapshot, options)
    val title = when {
        options.reviewStage -> "復習ステージ"
        options.chapter != null -> chapterName(checkNotNull(options.chapter))
        else -> currentChapter(engine.curriculum, model.snapshot)?.let(::chapterName) ?: "学習設定"
    }
    Column(Modifier.fillMaxSize()) {
        BackTitle(title, model::back)
        Body(Modifier.weight(1f)) {
            Section("出題範囲")
            Scope.entries.chunked(2).forEach { scopes ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    scopes.forEach { item ->
                        val count = engine.eligible(model.snapshot, options.copy(scope = item)).size
                        SelectChip(item.label + "  " + count + " 語", options.scope == item, Modifier.weight(1f)) {
                            options = options.copy(scope = item)
                        }
                    }
                }
            }
            if (defaultCard) Text("復習期限が来た語義を優先し、余った枠に新しい語義を出題します。",
                color = SecondaryText, style = MaterialTheme.typography.bodySmall)
            if (options.reviewStage) {
                Section("習熟度")
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SelectChip("すべて", options.reviewMastery == null, Modifier.weight(1f), reflectSelection = false) { options = options.copy(reviewMastery = null) }
                    SelectChip("苦手", options.reviewMastery == Mastery.WEAK, Modifier.weight(1f), reflectSelection = false) { options = options.copy(reviewMastery = Mastery.WEAK) }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(Mastery.LEARNING, Mastery.ALMOST, Mastery.KNOWN).forEach { mastery ->
                        SelectChip(mastery.label, options.reviewMastery == mastery, Modifier.weight(1f), reflectSelection = false) {
                            options = options.copy(reviewMastery = mastery)
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Section("学習モード")
                Text("既定  英日4択", color = SecondaryText, style = MaterialTheme.typography.labelMedium)
            }
            Mode.entries.chunked(2).forEach { modes ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    modes.forEach { item ->
                        SelectChip(item.label, options.mode == item, Modifier.weight(1f)) { options = options.copy(mode = item) }
                    }
                }
            }
            if (options.mode == Mode.MIX || options.mode == Mode.CHOICE) {
                Section("出題形式")
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (direction in listOf(Format.en_ja, Format.ja_en)) {
                        SelectChip(direction.label, options.direction == direction, Modifier.weight(1f)) { options = options.copy(direction = direction) }
                    }
                }
            }
            if (options.mode == Mode.CLOZE) {
                Text("確認済みの穴埋めがある語義を出題します（${choices.size} 語義）。",
                    color = SecondaryText, style = MaterialTheme.typography.bodySmall)
            }
            TextButton(onClick = { expanded = !expanded }) {
                Text(if (expanded) "▾ 詳細設定" else "▸ 詳細設定", color = SecondaryText)
            }
            if (expanded) {
                NumberSetting("単語の制限時間", options.wordSeconds, 3..120, "秒") { options = options.copy(wordSeconds = it) }
                NumberSetting("例文の制限時間", options.sentenceSeconds, 8..180, "秒") { options = options.copy(sentenceSeconds = it) }
                NumberSetting("1回の語数", options.size, 5..100, "問") { options = options.copy(size = it) }
                LearningSwitches(model)
            }
        }
        FixedAction {
            Primary("スタート", enabled = choices.isNotEmpty() && !model.busy) { model.start(options) }
        }
    }
}

@Composable private fun SelectChip(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    reflectSelection: Boolean = true,
    onClick: () -> Unit
) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier.heightIn(min = 48.dp).clip(shape)
            .glassSurface(if (selected) GlassDepth.Surface else GlassDepth.Quiet, 14.dp,
                edge = if (selected) AccentLine else Line, interactive = true)
            .then(if (selected && reflectSelection) Modifier.prismRim(14.dp, 1.55.dp, .84f, seed = label.hashCode()) else Modifier)
            .selectable(selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, modifier = Modifier.weight(1f), color = if (selected) Accent else Paper,
            style = MaterialTheme.typography.labelLarge)
        if (selected) Text("✓", color = Accent, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable internal fun WordsScreen(model: KabosuViewModel, curriculum: Curriculum, chapter: Int?) {
    BackTitle(chapter?.let(::chapterName) ?: "単語一覧", model::back)
    val senses = if (chapter == null) curriculum.senses else curriculum.chapters[chapter].orEmpty()
    if (senses.isEmpty()) {
        Body { Title("未提供", "このチャプターの教材は今後追加されます。") }
        return
    }
    LazyColumn(contentPadding = PaddingValues(horizontal = 20.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            val unlocked = chapter == null || chapter in model.snapshot.unlocked
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(senses.size.toString() + " 語義" + if (unlocked) "" else "  ·  🔒 ロック中", color = SecondaryText)
                if (unlocked) Primary("学習設定") { model.show(Page.Setup(model.preferences.options(chapter))) }
                if (chapter != null) {
                    OutlinedButton(onClick = { model.start(model.preferences.options(chapter).copy(chapterTest = true)) },
                        enabled = senses.size >= 10 && !model.busy, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
                        Text("チャプター確認テスト  10問", color = SecondaryText)
                    }
                    Text(if (chapter == 10) "8問以上の正解で合格" else "8問以上の正解で次のチャプターを解放",
                        color = SecondaryText, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        items(senses, key = { it.sense_id }) { sense -> SenseRow(model, sense) }
    }
}

@Composable internal fun SenseRow(model: KabosuViewModel, sense: Sense, badge: String? = null) {
    val progress = model.snapshot.progress(sense.sense_id)
    Pane(Modifier.clickable { model.show(Page.Word(sense.headword_id)) }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(sense.lemma, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(listOfNotNull(sense.pos?.let(::partName), sense.meaning_ja).joinToString("  "),
                    style = MaterialTheme.typography.bodyMedium)
                Text(badge ?: progress.mastery.label, color = SecondaryText, style = MaterialTheme.typography.bodySmall)
            }
            Speak(model, sense.sense_id)
            Bookmark(progress.bookmarked) { model.setBookmark(sense.sense_id) }
        }
    }
}

@Composable internal fun Bookmark(bookmarked: Boolean, onClick: () -> Unit) {
    TextButton(onClick = onClick, contentPadding = PaddingValues(horizontal = 10.dp)) {
        Text(if (bookmarked) "★ 保存済み" else "☆ 保存", color = if (bookmarked) Accent else SecondaryText)
    }
}

@Composable internal fun WordScreen(model: KabosuViewModel, curriculum: Curriculum, id: String) {
    BackTitle("単語詳細", model::back)
    val head = curriculum.headwords[id] ?: return
    Body {
        val senses = curriculum.byHeadword[id].orEmpty()
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Title(head.lemma, head.ipa) }
            senses.singleOrNull()?.let { Speak(model, it.sense_id) }
        }
        for (sense in senses) {
            Pane {
                val progress = model.snapshot.progress(sense.sense_id)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Section(sense.meaning_ja)
                        Text(listOfNotNull(sense.pos?.let(::partName), progress.mastery.label).joinToString(" · "),
                            color = SecondaryText)
                    }
                    if (senses.size > 1) Speak(model, sense.sense_id)
                    Bookmark(progress.bookmarked) { model.setBookmark(sense.sense_id) }
                }
                HorizontalDivider(color = Line)
                Text(sense.phrase.en, fontWeight = FontWeight.Bold)
                sense.phrase.ja?.let { Text(it, color = SecondaryText) }
                sense.cloze?.let {
                    Text(it.en.replace("___", it.answer))
                    Text(it.ja, color = SecondaryText)
                }
                for (related in sense.related_phrases) {
                    HorizontalDivider(color = Line)
                    Text(related.en, fontWeight = FontWeight.Bold)
                    related.ja?.let { Text(it, color = SecondaryText) }
                }
            }
        }
        if (head.word_family.isNotEmpty()) Pane {
            Section("語族")
            for (family in head.word_family) Text(family.form + "  ·  " + partName(family.pos))
        }
        if (head.note.isNotBlank()) Pane { Section("注記"); Text(head.note) }
        if (!head.etymology.isNullOrBlank()) Pane { Section("成り立ち"); Text(checkNotNull(head.etymology)) }
    }
}

@Composable internal fun StatsScreen(model: KabosuViewModel, curriculum: Curriculum) = Body {
    Title("学習データ")
    val snapshot = model.snapshot
    val today = LocalDate.parse(model.today)
    val day = snapshot.day(model.today)
    val days = snapshot.daily.values.sortedBy { it.date }
    val rank = curriculum.senses.groupingBy { snapshot.progress(it.sense_id).mastery }.eachCount()
    val achieved = days.filter { it.quota_met }.map { LocalDate.parse(it.date) }
    var best = 0
    var run = 0
    var previous: LocalDate? = null
    for (date in achieved) {
        run = if (previous?.plusDays(1) == date) run + 1 else 1
        best = maxOf(best, run)
        previous = date
    }
    val activeStreak = if (previous == today || previous == today.minusDays(1)) run else 0
    Pane {
        Section("今日のノルマ")
        Quota(day, model.preferences, showRemaining = true)
    }
    MasteryCard(rank)
    val metrics = listOf(
        "連続学習日数" to "$activeStreak 日",
        "今日の学習時間" to duration(day.study_ms),
        "覚えた語義数" to ((rank[Mastery.KNOWN] ?: 0).toString() + " 語義"),
        "累計学習問題数" to (snapshot.progress.values.sumOf { it.total_answered.toLong() }.toString() + " 問"),
        "自己ベスト" to "$best 日",
        "合計学習時間" to duration(days.sumOf { it.study_ms }),
        "学習した日数" to (days.count { it.answered > 0 || it.study_ms > 0 || it.quota_met }.toString() + " 日")
    )
    Pane {
        Section("直近1週間")
        val week = (6L downTo 0L).map { today.minusDays(it) }
        val scale = maxOf(model.preferences.morningGoal + model.preferences.afternoonGoal,
            week.maxOf { snapshot.day(it.toString()).answered })
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            week.forEach { date ->
                val value = snapshot.day(date.toString()).answered
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(value.toString(), style = MaterialTheme.typography.labelSmall)
                    Box(Modifier.height(76.dp).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                        Box(Modifier.width(14.dp).height(if (value == 0) 2.dp else (76f * value / scale).dp)
                            .background(if (value == 0) Line else if (date == today) Accent else AccentLine, RoundedCornerShape(5.dp)))
                    }
                    Text(date.dayOfMonth.toString() + "日", style = MaterialTheme.typography.labelSmall, color = SecondaryText)
                }
            }
        }
    }
    Section("学習の記録")
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        metrics.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, value) in pair) MetricCard(label, value, Modifier.weight(1f))
            }
        }
    }
}

@Composable private fun MetricCard(label: String, value: String, modifier: Modifier = Modifier) {
    Pane(modifier.heightIn(min = 78.dp), padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), depth = GlassDepth.Quiet) {
        Text(label, color = SecondaryText, style = MaterialTheme.typography.labelMedium)
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(value.substringBefore(' '), style = MaterialTheme.typography.titleLarge)
            Text(value.substringAfter(' ', ""), color = SecondaryText, style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.padding(bottom = 2.dp))
        }
    }
}

@Composable private fun MasteryCard(rank: Map<Mastery, Int>) {
    val colors = listOf(Color(0xFF49494F), Color(0xFF67676D), Color(0xFF85858D), Color(0xFFA7A7AE), Accent)
    Pane {
        Section("習熟度")
        Row(Modifier.fillMaxWidth().height(8.dp).clip(CircleShape).background(Line),
            horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            for ((index, level) in Mastery.entries.withIndex()) {
                val count = rank[level] ?: 0
                if (count > 0) Spacer(Modifier.weight(count.toFloat()).fillMaxHeight().background(colors[index]))
            }
        }
        for ((index, level) in Mastery.entries.withIndex()) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).background(colors[index], CircleShape))
                Text(level.label, modifier = Modifier.weight(1f), color = SecondaryText, style = MaterialTheme.typography.bodySmall)
                Text((rank[level] ?: 0).toString() + " 語義", style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}

internal fun duration(ms: Long): String {
    val seconds = ms / 1000
    val minutes = seconds / 60
    val hours = minutes / 60
    return if (hours > 0) "$hours 時間 " + (minutes % 60) + " 分"
    else if (minutes > 0) "$minutes 分 " + (seconds % 60) + " 秒" else "$seconds 秒"
}

@Composable internal fun SettingsScreen(model: KabosuViewModel) {
    var reset by remember { mutableStateOf(false) }
    var confirmImport by remember { mutableStateOf(false) }
    val getFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let(model::import) }
    val createFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri -> uri?.let(model::export) }
    val permissions = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val context = LocalContext.current
    val prefs = model.preferences
    Body {
        Title("マイページ")
        Pane {
            Section("ノルマ")
            NumberSetting("午前", prefs.morningGoal, 1..500, "問") { model.savePreferences(model.preferences.copy(morningGoal = it)) }
            NumberSetting("午後", prefs.afternoonGoal, 1..500, "問") { model.savePreferences(model.preferences.copy(afternoonGoal = it)) }
        }
        Pane {
            Section("学習の既定値")
            NumberSetting("1回の語数", prefs.setSize, 5..100, "問") { model.savePreferences(model.preferences.copy(setSize = it)) }
            NumberSetting("単語の制限時間", prefs.wordSeconds, 3..120, "秒") { model.savePreferences(model.preferences.copy(wordSeconds = it)) }
            NumberSetting("例文の制限時間", prefs.sentenceSeconds, 8..180, "秒") { model.savePreferences(model.preferences.copy(sentenceSeconds = it)) }
            LearningSwitches(model)
        }
        Pane {
            Section("単語の発音")
            Toggle("音声", prefs.voice) { model.savePreferences(model.preferences.copy(voice = it)) }
            Toggle("自動再生", prefs.autoVoice, prefs.voice) { model.savePreferences(model.preferences.copy(autoVoice = it)) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("音量　${prefs.voiceVolume}%", Modifier.weight(1f),
                    color = if (prefs.voice) Paper else SecondaryText)
                Text("試聴  invoice", color = SecondaryText, style = MaterialTheme.typography.labelMedium)
                Speak(model, "kabosu-s0103")
            }
            Slider(value = prefs.voiceVolume.toFloat(), enabled = prefs.voice, valueRange = 0f..100f,
                modifier = Modifier.semantics { contentDescription = "発音の音量" },
                onValueChange = { value ->
                    val percent = (value + .5f).toInt().coerceIn(0, 100)
                    if (model.preferences.voiceVolume != percent)
                        model.savePreferences(model.preferences.copy(voiceVolume = percent))
                })
        }
        Pane {
            Section("リマインダー")
            SettingLine("通知時刻（日本時間）", prefs.reminder ?: "オフ") {
                val initial = prefs.reminder?.let(LocalTime::parse) ?: LocalTime.of(19, 0)
                TimePickerDialog(context, { _, hour, min ->
                    model.savePreferences(model.preferences.copy(reminder = LocalTime.of(hour, min).toString()))
                    if (Build.VERSION.SDK_INT >= 33) permissions.launch(Manifest.permission.POST_NOTIFICATIONS)
                }, initial.hour, initial.minute, true).show()
            }
            if (prefs.reminder != null) TextButton(onClick = { model.savePreferences(model.preferences.copy(reminder = null)) }) {
                Text("リマインダーをオフ")
            }
        }
        Pane {
            Section("学習進捗")
            SettingLine("エクスポート", "›") { createFile.launch("kabosu-progress-" + model.today + ".json") }
            SettingLine("インポート", "›") { confirmImport = true }
            TextButton(onClick = { reset = true }, enabled = !model.busy) { Text("学習ステータスをリセット", color = Miss) }
        }
    }
    if (reset) GlassAlertDialog(onDismissRequest = { reset = false }, title = { Text("学習進捗をリセットしますか？") },
        text = { Text("習熟度、学習記録、チャプターの解放、ブックマークを初期状態に戻します。") },
        confirmButton = { TextButton(onClick = { reset = false; model.reset() }) { Text("リセット", color = Miss) } },
        dismissButton = { TextButton(onClick = { reset = false }) { Text("キャンセル") } })
    if (confirmImport) GlassAlertDialog(onDismissRequest = { confirmImport = false }, title = { Text("学習進捗をインポート") },
        text = { Text("選択したファイルの進捗で、現在の学習記録を置き換えます。") },
        confirmButton = { TextButton(onClick = { confirmImport = false; getFile.launch(arrayOf("application/json", "text/*", "application/octet-stream")) }) { Text("ファイルを選ぶ") } },
        dismissButton = { TextButton(onClick = { confirmImport = false }) { Text("キャンセル") } })
}

@Composable private fun LearningSwitches(model: KabosuViewModel) {
    val prefs = model.preferences
    Toggle("暗記シート", prefs.memorizationSheet) { model.savePreferences(model.preferences.copy(memorizationSheet = it)) }
    Toggle("効果音", prefs.sound) { model.savePreferences(model.preferences.copy(sound = it)) }
    Toggle("触覚", prefs.haptic) { model.savePreferences(model.preferences.copy(haptic = it)) }
}

@Composable private fun Toggle(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, color = if (enabled) Paper else SecondaryText)
        Box(contentAlignment = Alignment.Center) {
            Switch(checked, onCheckedChange = onChange, enabled = enabled,
                modifier = Modifier.semantics { contentDescription = label },
                colors = SwitchDefaults.colors(
                    checkedThumbColor = Accent, checkedTrackColor = Color(0xFF28282C), checkedBorderColor = AccentLine
                ))
            if (checked && enabled) {
                // The track is centered inside Material's minimum interactive bounds.
                Box(Modifier.size(52.dp, 32.dp).prismRim(16.dp, 1.4.dp, .94f, seed = label.hashCode()))
            }
        }
    }
}

@Composable private fun NumberSetting(label: String, value: Int, limits: IntRange, unit: String, onChange: (Int) -> Unit) {
    var editing by remember { mutableStateOf(false) }
    SettingLine(label, "$value $unit  ›") { editing = true }
    if (!editing) return
    var text by remember(value) { mutableStateOf(value.toString()) }
    val valid = text.toIntOrNull()?.takeIf { it in limits }
    GlassAlertDialog(onDismissRequest = { editing = false }, title = { Text(label) }, text = {
        OutlinedTextField(value = text, onValueChange = { text = it.filter(Char::isDigit).take(3) },
            supportingText = { Text(limits.first.toString() + "〜" + limits.last + " " + unit) }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
    }, confirmButton = {
        TextButton(enabled = valid != null, onClick = { valid?.let(onChange); editing = false }) { Text("保存") }
    }, dismissButton = { TextButton(onClick = { editing = false }) { Text("キャンセル") } })
}

@Composable private fun SettingLine(label: String, value: String, onClick: (() -> Unit)? = null) {
    val modifier = if (onClick == null) Modifier else Modifier.clickable(onClick = onClick).heightIn(min = 45.dp)
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, modifier = Modifier.weight(1f))
        Text(value, color = SecondaryText)
    }
}
