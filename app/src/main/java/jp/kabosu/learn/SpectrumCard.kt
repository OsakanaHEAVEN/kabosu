package jp.kabosu.learn

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlin.math.roundToInt

private val labels = listOf("完璧", "ちょっとわかる", "うろ覚え", "苦手")
private val colors = listOf(
    listOf(0xFF52DCEB, 0xFF579FF5, 0xFF777DEB, 0xFFB18AF0),
    listOf(0xFFB4DE78, 0xFF68D69D, 0xFF50D8D6, 0xFF62A9EF),
    listOf(0xFFF3A664, 0xFFEFD36B, 0xFFBCDC70, 0xFF72CF93),
    listOf(0xFFD9669D, 0xFFEA747C, 0xFFF39B62, 0xFFF1CB70)
).map { row -> row.map { Color(it) } }

@Composable internal fun SpectrumCard(model: KabosuViewModel, run: StudyRun) {
    var played by rememberSaveable(run.resultId) { mutableStateOf(model.lastSpectrumId == run.resultId) }
    val clock = remember(run.resultId) { Animatable(if (played) 1450f else 0f) }
    LaunchedEffect(run.resultId) {
        model.lastSpectrumId = run.resultId
        played = true
        clock.animateTo(1450f, tween(1450, easing = LinearEasing))
    }
    val ms = clock.value
    val t = FastOutSlowInEasing.transform(((ms - 150f) / 1000f).coerceIn(0f, 1f))
    val fade = ((ms - 300f) / 350f).coerceIn(0f, 1f)
    val total = run.after.total
    val scale = LocalDensity.current.fontScale
    Pane(Modifier.alpha((ms / 150f).coerceAtMost(1f))) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("習熟度の変化", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            Text("全%,d語義".format(total), color = SecondaryText, style = MaterialTheme.typography.labelMedium)
        }
        // Round cumulative boundaries so the four displayed counts always add up.
        var sum = 0f
        labels.forEachIndexed { i, label ->
            val start = run.before.counts[i]
            val delta = run.after.counts[i] - start
            val value = start + delta * t
            val count = (sum + value).roundToInt() - sum.roundToInt()
            sum += value
            val sign = when {
                delta > 0 -> "+$delta"
                delta < 0 -> "−${-delta}"
                else -> "±0"
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Text("${count}語", style = MaterialTheme.typography.titleSmall)
                Text(sign, Modifier.width(54.dp * scale).alpha(fade), textAlign = TextAlign.End,
                    style = MaterialTheme.typography.labelMedium,
                    color = if (delta == 0) SecondaryText else colors[i][1])
            }
            SpectrumBar(colors[i], run.after.fraction(value), if (delta > 0) (ms - 1150f) / 300f else -1f)
            Spacer(Modifier.height(1.dp))
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("学習済み", Modifier.weight(1f), color = SecondaryText, style = MaterialTheme.typography.labelMedium)
            Text("%,d / %,d語".format(sum.roundToInt(), total), style = MaterialTheme.typography.titleSmall)
        }
    }
}

@Composable private fun SpectrumBar(palette: List<Color>, fraction: Float, sweep: Float) {
    val track = if (SecondaryText.luminance() > .32f) Color.White.copy(.08f) else SecondaryText.copy(.14f)
    val gloss = remember { Brush.verticalGradient(0f to Color.White.copy(.22f),
        .12f to Color.White.copy(.1f), .65f to Color.Transparent, 1f to Color.Black.copy(.08f)) }
    Canvas(Modifier.fillMaxWidth().height(13.dp)) {
        val radius = CornerRadius(size.height / 2)
        drawRoundRect(track, cornerRadius = radius)
        val width = size.width * fraction
        if (width <= 0f) return@Canvas
        val fill = Size(width, size.height)
        val cap = CornerRadius(minOf(width, size.height) / 2)
        drawRoundRect(Brush.horizontalGradient(palette, endX = width), size = fill, cornerRadius = cap, alpha = .94f)
        drawRoundRect(gloss, size = fill, cornerRadius = cap)
        if (sweep > 0f && sweep < 1f) {
            val x = width * (1.5f * sweep - .25f)
            drawRoundRect(Brush.horizontalGradient(listOf(Color.Transparent, Color.White.copy(.25f), Color.Transparent),
                x - width / 4, x + width / 4), size = fill, cornerRadius = cap)
        }
    }
}
