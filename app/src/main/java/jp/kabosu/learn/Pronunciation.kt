package jp.kabosu.learn

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.material3.IconButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import jp.kabosu.engine.*
import kotlinx.coroutines.*
import kotlinx.serialization.Serializable

@Serializable
private data class AudioIndex(
    val sense_to_pronunciation: Map<String, String>,
    val pronunciations: Map<String, String>
)

internal fun Preferences.gain() = voiceVolume.coerceIn(0, 100) / 100f

internal fun Question.audibleSense(answered: Boolean, flipped: Boolean): String? {
    val allowed = when (format) {
        Format.en_ja -> true
        Format.card -> !flipped
        Format.ja_en, Format.cloze -> answered
        Format.word_form -> answered && options.getOrNull(correctIndex) == sense.lemma
    }
    return sense.sense_id.takeIf { allowed }
}

// All player transitions and callbacks run on the main thread. IO only opens local assets.
internal class PronunciationPlayer(private val context: Context, private val scope: CoroutineScope,
    private val started: (String, Int) -> Unit = { _, _ -> }
) {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private var paths by mutableStateOf<Map<String, String>>(emptyMap())
    private val broken = mutableStateMapOf<String, Boolean>()
    private var player: MediaPlayer? = null
    private var focus: AudioFocusRequest? = null
    private var opening: Job? = null
    private var automatic = false
    private var prefs = Preferences()
    private var previous: Pair<String, Int>? = null
    var active by mutableStateOf<String?>(null)
        private set
    var foreground = false
        set(value) {
            field = value
            if (!value) stop()
        }

    suspend fun load(readIndex: () -> String = {
        context.assets.open("pronunciation.json").bufferedReader().use { it.readText() }
    }) {
        paths = withContext(Dispatchers.IO) {
            runCatching {
                val index = kabosuJson.decodeFromString<AudioIndex>(readIndex())
                index.sense_to_pronunciation.mapNotNull { (sense, id) ->
                    index.pronunciations[id]?.let { sense to it }
                }.toMap()
            }.getOrDefault(emptyMap())
        }
    }

    fun available(id: String) = paths[id]?.let { broken[it] != true } == true

    fun configure(next: Preferences) {
        prefs = next
        if (!next.voice || automatic && !next.autoVoice) stop()
        else runCatching { player?.setVolume(next.gain(), next.gain()) }.onFailure { stop() }
    }

    fun onQuestion(session: String, number: Int, id: String) {
        val event = session to number
        if (previous == event) return
        previous = event
        if (prefs.autoVoice) play(id, true)
    }

    fun stop() {
        opening?.cancel()
        opening = null
        val previousPlayer = player
        player = null
        active = null
        automatic = false
        runCatching { previousPlayer?.release() }
        focus?.let { runCatching { manager.abandonAudioFocusRequest(it) } }
        focus = null
    }

    fun play(id: String, auto: Boolean = false) {
        stop()
        if (!foreground || !prefs.voice || !available(id) || (auto && !prefs.autoVoice)) return
        val path = paths[id] ?: return
        automatic = auto
        opening = scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    context.assets.openFd(path).use { fd ->
                        withContext(Dispatchers.Main.immediate) {
                            val mp = MediaPlayer()
                            player = mp
                            mp.setAudioAttributes(attributes)
                            mp.setDataSource(fd.fileDescriptor, fd.startOffset, fd.length)
                            mp.setOnErrorListener { source, _, _ ->
                                if (player === source) {
                                    broken[path] = true
                                    stop()
                                }
                                true
                            }
                            mp.setOnCompletionListener { if (player === it) stop() }
                            mp.setOnPreparedListener { if (player === it) start(it, id) }
                            mp.prepareAsync()
                        }
                    }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (isActive) {
                    broken[path] = true
                    stop()
                }
            }
        }
    }

    private fun start(mp: MediaPlayer, id: String) {
        try {
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                .setAudioAttributes(attributes)
                .setWillPauseWhenDucked(true)
                .setOnAudioFocusChangeListener { change ->
                    if (change < 0 && player === mp) stop()
                }.build()
            focus = req
            if (manager.requestAudioFocus(req) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return stop()
            mp.setVolume(prefs.gain(), prefs.gain())
            mp.start()
            active = id
            if (prefs.gain() > 0f) started(id, mp.duration)
        } catch (_: Exception) {
            stop()
        }
    }
}

@Composable internal fun Speak(model: KabosuViewModel, id: String) {
    val voice = model.voice
    val enabled = model.preferences.voice && voice.available(id)
    val color = when {
        !enabled -> SecondaryText.copy(alpha = .38f)
        voice.active == id -> Correct
        else -> Accent
    }
    IconButton(onClick = { voice.play(id) }, enabled = enabled,
        modifier = Modifier.size(48.dp).semantics {
            contentDescription = if (enabled) "発音を再生" else "発音を利用できません"
        }) {
        Canvas(Modifier.size(22.dp)) {
            val u = size.width / 24
            val stroke = Stroke(1.8f*u, cap = StrokeCap.Round, join = StrokeJoin.Round)
            drawPath(Path().apply {
                moveTo(2*u, 9*u); lineTo(6*u, 9*u); lineTo(11*u, 5*u)
                lineTo(11*u, 19*u); lineTo(6*u, 15*u); lineTo(2*u, 15*u); close()
            }, color, style = stroke)
            for (r in listOf(5f, 9f)) drawArc(color, -45f, 90f, false,
                Offset((12-r)*u, (12-r)*u), Size(2*r*u, 2*r*u), style = stroke)
        }
    }
}
