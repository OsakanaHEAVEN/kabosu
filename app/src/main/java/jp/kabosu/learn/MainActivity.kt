package jp.kabosu.learn

import android.Manifest
import android.app.AlarmManager
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.time.Clock
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.UUID
import jp.kabosu.engine.*
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable

class MainActivity : ComponentActivity() {
    private val model: KabosuViewModel by viewModels()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val transparent = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = transparent, navigationBarStyle = transparent)
        setContent {
            KabosuApp(model,
                staticGlass = BuildConfig.DEBUG && intent.getBooleanExtra("staticGlass", false),
                stillPrism = BuildConfig.DEBUG && intent.getBooleanExtra("stillPrism", false))
        }
    }
    override fun onStart() {
        super.onStart()
        model.onVisibilityChanged(true)
    }
    override fun onStop() {
        model.onVisibilityChanged(false)
        super.onStop()
    }
}

@Serializable data class Preferences(
    val setSize: Int = 10, val wordSeconds: Int = 10, val sentenceSeconds: Int = 20,
    val morningGoal: Int = 100, val afternoonGoal: Int = 100,
    val memorizationSheet: Boolean = false, val sound: Boolean = false, val haptic: Boolean = true,
    val reminder: String? = null,
    val voice: Boolean = true, val autoVoice: Boolean = true, val voiceVolume: Int = 100
) {
    fun options(chapter: Int? = null) = StudyOptions(chapter = chapter, size = setSize, mode = Mode.CHOICE,
        wordSeconds = wordSeconds, sentenceSeconds = sentenceSeconds, amGoal = morningGoal, pmGoal = afternoonGoal)
}

sealed interface Page {
    data object Home : Page
    data object Stats : Page
    data object Settings : Page
    data class Setup(val selection: StudyOptions) : Page
    data class Words(val chapter: Int?) : Page
    data class Word(val headwordId: String) : Page
    data object Quiz : Page
    data object ImmediateReview : Page
    data object Results : Page
    data object Finished : Page
}

data class ActiveQuiz(
    val id: String, val session: Session, val question: Question, val result: Result? = null,
    val phaseStartedAt: Long = SystemClock.elapsedRealtime(), val spentBeforePause: Long = 0,
    val sheet: Boolean, val feedbackMs: Long = 550L
)

internal fun feedbackDuration(elapsed: Long, duration: Int): Long =
    if (duration <= 0) 550L else (elapsed + duration + 50L).coerceIn(550L, 1500L)

data class StudyRun(
    val firstSet: Session,
    val remaining: List<Sense>,
    val resultId: String,
    val before: Distribution,
    val after: Distribution,
    val answerTimeMs: Long = firstSet.results.sumOf { it.elapsedMs }
) {
    val missed: List<Sense> get() = missedWords(firstSet)

    companion object {
        fun missedWords(session: Session): List<Sense> = session.results
            .filterNot { it.correct }.map { it.question.sense }.distinctBy { it.sense_id }
    }
}

class KabosuViewModel(application: Application) : AndroidViewModel(application) {
    private val database = ProgressDatabase.open(application)
    private val repo = ProgressRepository(database)
    private val store = application.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private var pages by mutableStateOf<List<Page>>(listOf(Page.Home))
    val page get() = pages.last()
    var engine by mutableStateOf<StudyEngine?>(null)
        private set
    var snapshot by mutableStateOf(Snapshot())
        private set
    var today by mutableStateOf("")
        private set
    var morning by mutableStateOf(true)
        private set
    var preferences by mutableStateOf(readPreferences(application))
        private set
    internal val voice = PronunciationPlayer(application, viewModelScope, ::onVoiceStarted).apply { configure(preferences) }
    var quiz by mutableStateOf<ActiveQuiz?>(null)
        private set
    internal var lastSpectrumId: String? = null
    var run by mutableStateOf<StudyRun?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var foreground by mutableStateOf(false)
        private set
    private var interruptionPrompt by mutableStateOf(false)
    val timing get() = foreground && !interruptionPrompt

    init {
        perform("教材または進捗を読み込めませんでした") {
            val curriculum = withContext(Dispatchers.IO) { application.assets.loadCurriculum() }
            voice.load()
            snapshot = repo.read()
            engine = StudyEngine(curriculum, Clock.systemUTC(), Random.Default)
            tickDate()
        }
    }

    fun tickDate() {
        val now = engine?.now() ?: return
        today = now.toLocalDate().toString()
        morning = now.hour < 12
    }
    fun show(page: Page) { pages = pages + page }
    fun tab(page: Page) { pages = listOf(page) }
    fun back() { if (pages.size > 1) pages = pages.dropLast(1) else tab(Page.Home) }
    fun quizFinishedBack() { quiz = null; run = null; back() }
    fun finishStudy() { quiz = null; run = null; tab(Page.Home) }

    fun onVisibilityChanged(value: Boolean) {
        voice.foreground = value
        changeTiming { foreground = value }
        if (value) tickDate()
    }

    fun onInterruptionPrompt(value: Boolean) = changeTiming {
        if (value) voice.stop()
        interruptionPrompt = value
    }

    private inline fun changeTiming(change: () -> Unit) {
        val wasTiming = timing
        val current = quiz?.takeIf { page == Page.Quiz }
        val spent = current?.let(::elapsed)
        change()
        if (current != null && wasTiming != timing) {
            quiz = current.copy(phaseStartedAt = SystemClock.elapsedRealtime(), spentBeforePause = checkNotNull(spent))
        }
    }

    fun elapsed(current: ActiveQuiz): Long = current.spentBeforePause +
        if (timing) (SystemClock.elapsedRealtime() - current.phaseStartedAt).coerceAtLeast(0) else 0

    fun savePreferences(next: Preferences) {
        val changed = next.reminder != preferences.reminder
        preferences = next
        voice.configure(next)
        store.edit { putString("values", kabosuJson.encodeToString(next)) }
        if (changed) Reminders.schedule(getApplication(), next.reminder)
    }

    fun setBookmark(id: String) = perform("ブックマークの保存に失敗しました") {
        snapshot = repo.update { state -> state.withProgress(state.progress(id).let { it.copy(bookmarked = !it.bookmarked) }) }
    }

    private var initialDistribution = Distribution(emptyList(), 0)

    fun start(settings: StudyOptions) = perform("セットを開始できませんでした") {
        val study = engine ?: return@perform
        var planned: Start? = null
        snapshot = repo.update { state -> study.start(state, settings.copy(reviewAtEnd = true)).also { planned = it }.snapshot }
        tickDate()
        val start = checkNotNull(planned)
        val session = start.session
        if (session == null) {
            if (start.finished) {
                pages = pages.dropLastWhile { it == Page.Results || it == Page.Quiz } + Page.Finished
            } else {
                error = "この範囲に出題できる語義がありません。"
            }
            return@perform
        }
        run = null
        initialDistribution = snapshot.distribution(study.curriculum.byId.keys)
        openQuiz(study, session)
        pages = pages.dropLastWhile { it == Page.Results || it == Page.Quiz || it == Page.Finished } + Page.Quiz
    }

    fun startImmediateReview() {
        val summary = run ?: return
        val study = engine ?: return
        if (busy || (page != Page.ImmediateReview && page != Page.Results)) return
        val words = summary.remaining
        if (words.isEmpty()) return
        val now = study.now()
        val options = summary.firstSet.settings.copy(
            mode = Mode.CHOICE, direction = Format.en_ja, chapterTest = false, reviewAtEnd = true
        )
        openQuiz(study, Session(options, now.toLocalDate(), now.hour < 12,
            words.map { Slot(it.sense_id, Format.en_ja, retry = true) }))
        pages = pages.dropLast(1) + Page.Quiz
    }

    fun showStudyResults() {
        if (page == Page.ImmediateReview) pages = pages.dropLast(1) + Page.Results
    }

    private fun openQuiz(study: StudyEngine, session: Session) {
        quiz = ActiveQuiz(UUID.randomUUID().toString(), session, study.question(snapshot, session),
            sheet = preferences.memorizationSheet && run == null)
    }

    fun submit(outcome: Answer, selected: Int? = null) {
        val current = quiz ?: return
        if (!timing || current.result != null || page != Page.Quiz) return
        val study = engine ?: return
        val elapsed = elapsed(current)
        if (outcome == Answer.TIMEOUT && elapsed < current.question.deadlineMs) return
        perform("解答を保存できませんでした") {
            val isCard = current.question.format == Format.card
            val sequence = current.session.results.size * 2
            val write = repo.record(current.id, sequence) { state ->
                val turn = study.answer(state, current.session, current.question, outcome, elapsed, selected)
                study.withStudyTime(turn.snapshot, turn.session, elapsed) to turn.session
            } ?: return@perform
            snapshot = write.first
            val session = write.second
            val result = session.results.last()
            quiz = checkNotNull(quiz).copy(session = session, result = result,
                phaseStartedAt = SystemClock.elapsedRealtime(), spentBeforePause = 0)
            if (isCard) advanceQuiz()
        }
    }

    private fun onVoiceStarted(id: String, duration: Int) {
        val current = quiz ?: return
        if (page != Page.Quiz || current.result == null || current.question.format == Format.en_ja ||
            current.question.format == Format.card || current.question.sense.sense_id != id) return
        // Count from the actual start, including preparation, without waiting for completion.
        quiz = current.copy(feedbackMs = feedbackDuration(elapsed(current), duration))
    }

    fun nextQuestion() {
        if (!timing || page != Page.Quiz || busy || quiz?.result == null) return
        voice.stop()
        perform("出題を続けられませんでした") { advanceQuiz() }
    }

    private suspend fun advanceQuiz(interrupt: Boolean = false) {
        val current = quiz ?: return
        val study = engine ?: return
        if (current.result == null) return
        // Feedback time is recorded separately from the reaction time, using the same set date.
        val feedback = elapsed(current)
        val write = repo.record(current.id, current.session.results.size * 2 - 1) { state ->
            study.withStudyTime(state, current.session, feedback) to Unit
        }
        if (write != null) {
            snapshot = write.first
        }
        voice.stop()
        if (interrupt) return
        if (current.session.done) {
            val missed = StudyRun.missedWords(current.session)
            val previous = run
            run = if (previous == null) StudyRun(current.session, missed,
                current.id, initialDistribution, snapshot.distribution(study.curriculum.byId.keys)) else previous.copy(
                remaining = missed, answerTimeMs = previous.answerTimeMs + current.session.results.sumOf { it.elapsedMs }
            )
            quiz = null
            val review = missed.isNotEmpty() && current.session.settings.mode != Mode.CARD
            pages = pages.dropLast(1) + if (review) Page.ImmediateReview else Page.Results
        } else {
            quiz = current.copy(question = study.question(snapshot, current.session), result = null, feedbackMs = 550L,
                phaseStartedAt = SystemClock.elapsedRealtime(), spentBeforePause = 0)
        }
    }

    fun interrupt() = perform("中断を保存できませんでした") {
        try {
            val activeRoundOnInterrupt = quiz?.session
            if (quiz?.result != null) advanceQuiz(interrupt = true)
            quiz = null
            val summary = run
            if (summary != null) {
                // Answers already saved still clear or retain the corresponding items when a retry is interrupted.
                val returned = summary.remaining
                val round = activeRoundOnInterrupt
                val cleared = round?.results.orEmpty().filter { it.correct }.mapTo(hashSetOf()) { it.question.sense.sense_id }
                val remaining = returned.filterNot { it.sense_id in cleared }
                run = summary.copy(remaining = remaining,
                    answerTimeMs = summary.answerTimeMs + round?.results.orEmpty().sumOf { it.elapsedMs })
                pages = pages.dropLast(1) + if (remaining.isEmpty()) Page.Results else Page.ImmediateReview
            } else back()
        } finally {
            onInterruptionPrompt(false)
        }
    }

    fun export(uri: Uri) = perform("進捗を書き出せませんでした") {
        val study = engine ?: return@perform
        val value = ProgressTransfer.export(repo.read(), study.now())
        withContext(Dispatchers.IO) {
            val output = getApplication<Application>().contentResolver.openOutputStream(uri, "wt") ?: error("URI")
            output.bufferedWriter().use { it.write(value) }
        }
        error = "進捗を書き出しました。"
    }

    fun import(uri: Uri) = perform("進捗を読み込めませんでした。JSON形式を確認してください。") {
        val state = withContext(Dispatchers.IO) {
            val input = getApplication<Application>().contentResolver.openInputStream(uri) ?: error("URI")
            val contents = input.bufferedReader().use { it.readText() }
            ProgressTransfer.read(contents)
        }
        repo.replace(state)
        snapshot = repo.read()
        error = "進捗を読み込みました。"
    }

    fun reset() = perform("進捗をリセットできませんでした") {
        repo.replace(Snapshot())
        snapshot = repo.read()
    }

    fun dismissError() { error = null }
    fun showMessage(message: String) { error = message }

    private fun perform(message: String, action: suspend () -> Unit) {
        if (busy) return
        busy = true
        viewModelScope.launch {
            try { action() }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) {
                android.util.Log.e("Kabosu", message, failure)
                error = message
            } finally { busy = false }
        }
    }

    override fun onCleared() { voice.stop(); database.close() }
}

internal fun readPreferences(context: Context): Preferences = runCatching {
    val data = context.getSharedPreferences("settings", Context.MODE_PRIVATE).getString("values", null)
    if (data == null) Preferences() else kabosuJson.decodeFromString<Preferences>(data)
}.getOrDefault(Preferences())

object Reminders {
    private const val CHANNEL = "study-reminders"
    fun schedule(context: Context, time: String?) {
        val alarm = context.getSystemService(AlarmManager::class.java)
        val pending = PendingIntent.getBroadcast(context, 1, Intent(context, ReminderReceiver::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        alarm.cancel(pending)
        if (time == null) return
        val now = ZonedDateTime.now(ZoneId.of("Asia/Tokyo"))
        val next = now.with(LocalTime.parse(time)).let { if (it.isAfter(now)) it else it.plusDays(1) }
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.toInstant().toEpochMilli(), pending)
    }

    fun notify(context: Context) {
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "学習リマインダー", NotificationManager.IMPORTANCE_DEFAULT))
        val open = PendingIntent.getActivity(context, 2, Intent(context, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        manager.notify(1, Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_kabosu).setContentTitle("kabosu")
            .setContentText("今日の単語を復習しましょう").setContentIntent(open).setAutoCancel(true).build())
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val time = readPreferences(context).reminder
        if (time != null && intent.action == null) Reminders.notify(context)
        Reminders.schedule(context, time)
    }
}
