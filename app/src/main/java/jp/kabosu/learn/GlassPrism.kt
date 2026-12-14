package jp.kabosu.learn

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlin.math.atan2
import kotlin.math.abs

private val Cyan = Color(0xFF62DFF5)
private val Violet = Color(0xFFA395FA)
private val Pink = Color(0xFFF38CC6)
private val Gold = Color(0xFFF5D47C)
private val Lime = Color(0xFFB9E78C)
private val Highlight = Color(0xFFF0F2FF)

private fun prismDrift(nanos: Long, seed: Int): Float {
    if (nanos == 0L) return 0f
    val interval = 4_700_000_000L
    val index = nanos / interval
    val t = (nanos % interval).toFloat() / interval
    fun sample(step: Long): Float {
        if (step == 0L) return 0f
        var hash = step.toInt() * 0x45d9f3b + seed
        hash = (hash xor (hash ushr 16)) * 0x45d9f3b
        return ((hash xor (hash ushr 16)) and 0xffff) / 32767.5f - 1f
    }
    val ease = t * t * t * (t * (t * 6f - 15f) + 10f)
    val start = sample(index)
    return start + (sample(index + 1) - start) * ease
}

internal val LocalPrismTime = compositionLocalOf<() -> Long> { { 0L } }

@Composable
internal fun rememberPrismTime(running: Boolean): () -> Long {
    val elapsed = remember { mutableLongStateOf(0) }
    LaunchedEffect(running) {
        if (!running) {
            elapsed.longValue = 0
            return@LaunchedEffect
        }
        val start = withFrameNanos { it }
        while (true) {
            withFrameNanos { elapsed.longValue = it - start }
            delay(24)
        }
    }
    return remember { { elapsed.longValue } }
}

@Composable
internal fun Modifier.prismRim(
    radius: Dp,
    width: Dp,
    strength: Float,
    deflection: (() -> Float)? = null,
    pressure: (() -> Float)? = null,
    contact: (() -> Offset)? = null,
    seed: Int = 173
): Modifier {
    val time = LocalPrismTime.current
    return drawWithCache {
        val strokeWidth = width.toPx()
        val inset = strokeWidth / 2 + .2.dp.toPx()
        val curve = (radius.toPx().coerceAtMost(size.minDimension / 2) - inset).coerceAtLeast(0f)
        val right = size.width - inset
        val bottom = size.height - inset
        val leftStraight = size.height * .5f - inset - curve
        val contour = Path().apply {
            moveTo(inset, size.height * .5f)
            arcTo(Rect(inset, inset, inset + 2 * curve, inset + 2 * curve), 180f, 90f, false)
            arcTo(Rect(right - 2 * curve, inset, right, inset + 2 * curve), 270f, 90f, false)
            arcTo(Rect(right - 2 * curve, bottom - 2 * curve, right, bottom), 0f, 90f, false)
            arcTo(Rect(inset, bottom - 2 * curve, inset + 2 * curve, bottom), 90f, 90f, false)
            close()
        }
        val measure = PathMeasure().apply { setPath(contour, true) }
        val length = measure.length
        fun wrap(distance: Float): Float = (distance % length + length) % length
        val samples = List(64) { measure.getPosition(length * it / 64f) }
        val segment = Path()
        val feather = Stroke(strokeWidth)
        val core = Stroke(strokeWidth * .61f)
        fun segmentAround(center: Float, half: Float): Pair<Offset, Offset> {
            val start = wrap(center - half)
            val end = wrap(center + half)
            segment.reset()
            if (start < end) measure.getSegment(start, end, segment, true)
            else {
                measure.getSegment(start, length, segment, true)
                measure.getSegment(0f, end, segment, false)
            }
            return measure.getPosition(start) to measure.getPosition(end)
        }

        onDrawWithContent {
            drawContent()
            val drift = prismDrift(time(), seed)
            val navigation = deflection != null
            val tilt = (deflection?.invoke() ?: 0f).coerceIn(-1f, 1f)
            // The upper-left arc turns from a left-facing normal to an upward one.
            val lightAngle = atan2(.9f, .44f - .21f * tilt)
            val light = leftStraight + curve * lightAngle + minOf(curve * .9f, size.width * .08f)
            val center = light + length * ((if (navigation) .026f else .010f) * drift + .038f * tilt)
            val spread = .153f + .012f * abs(tilt) + (if (navigation) .008f else .004f) * drift
            val sheen = strength * (.86f + (if (navigation) .069f else .032f) * drift)
            val (start, end) = segmentAround(center, length * spread)
            val upper = Brush.linearGradient(
                0f to Cyan.copy(alpha = 0f), .17f to Cyan, .39f to Violet, .50f to Highlight,
                .64f to Pink, .79f to Gold, .91f to Lime.copy(alpha = .48f), 1f to Lime.copy(alpha = 0f),
                start = start, end = end)
            drawPath(segment, upper, alpha = sheen * .35f, style = feather)
            drawPath(segment, upper, alpha = sheen, style = core)

            val (farStart, farEnd) = segmentAround(light + length * (.5f - .009f * drift), length * .123f)
            val lower = Brush.linearGradient(0f to Violet.copy(alpha = 0f), .27f to Violet, .50f to Gold,
                .74f to Lime, 1f to Lime.copy(alpha = 0f), start = farStart, end = farEnd)
            drawPath(segment, lower, alpha = sheen * .43f, style = feather)

            val pressed = pressure?.invoke() ?: 0f
            val point = contact?.invoke() ?: Offset.Unspecified
            if (pressed > 0f && point.isSpecified) {
                val nearest = samples.indices.minBy { (samples[it] - point).getDistanceSquared() }
                val (touchStart, touchEnd) = segmentAround(length * nearest / samples.size, length * .058f)
                val flash = Brush.linearGradient(
                    0f to Highlight.copy(alpha = 0f), .5f to Highlight, 1f to Highlight.copy(alpha = 0f),
                    start = touchStart, end = touchEnd)
                drawPath(segment, flash, alpha = pressed * .58f, style = core)
            }
        }
    }
}
