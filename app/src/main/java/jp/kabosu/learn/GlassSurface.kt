package jp.kabosu.learn

import android.animation.ValueAnimator
import android.database.ContentObserver
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.isSpecified
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog

internal enum class GlassDepth(val opacity: Float, val reflection: Float) {
    Quiet(.96f, .13f), Surface(.95f, .23f), Raised(.94f, .40f), Backdrop(.73f, .30f), Lens(.68f, .45f)
}

internal val LocalGlassMotion = compositionLocalOf { false }
internal val LocalNavClearance = compositionLocalOf { 0.dp }
internal val Spectrum = listOf(Color(0xFFB0D8E4), Color(0xFFE2BBDA), Color(0xFFBCCD9D),
    Color(0xFFB8BDF5), Color(0xFFE4EBFF), Color(0xFFB4A2E6))
private val GlassEasing = CubicBezierEasing(.22f, .61f, .36f, 1f)

@Composable internal fun rememberGlassMotion(foreground: Boolean): Boolean {
    val resolver = LocalContext.current.contentResolver
    var enabled by remember { mutableStateOf(ValueAnimator.areAnimatorsEnabled()) }
    DisposableEffect(resolver, foreground) {
        enabled = ValueAnimator.areAnimatorsEnabled()
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) { enabled = ValueAnimator.areAnimatorsEnabled() }
        }
        if (foreground) resolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, observer)
        onDispose { if (foreground) resolver.unregisterContentObserver(observer) }
    }
    return foreground && enabled
}

@Composable internal fun Modifier.glassSurface(
    depth: GlassDepth = GlassDepth.Surface,
    radius: Dp = 18.dp,
    prism: Boolean = false,
    edge: Color = Line,
    interactive: Boolean = false,
    specularEdge: Boolean = true,
    face: Color = when (depth) {
        GlassDepth.Raised -> LocalPalette.current.dialog
        GlassDepth.Lens -> AccentWash
        GlassDepth.Surface -> Panel
        GlassDepth.Quiet, GlassDepth.Backdrop -> Deep
    }
): Modifier {
    val motion = LocalGlassMotion.current
    var pressed by remember { mutableStateOf(false) }
    var touch by remember { mutableStateOf(Offset.Unspecified) }
    val press = animateFloatAsState(if (pressed && motion) 1f else 0f,
        animationSpec = if (motion) tween(170, easing = GlassEasing) else tween(0), label = "glass pressure")
    val input = if (interactive && motion) Modifier.pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
            touch = down.position
            pressed = true
            try { waitForUpOrCancellation(pass = PointerEventPass.Final) } finally { pressed = false }
        }
    } else Modifier
    return this.then(input).drawWithCache {
        val r = radius.toPx().coerceAtMost(size.minDimension / 2f)
        val bounds = CornerRadius(r)
        val perimeter = Path().apply {
            addRoundRect(RoundRect(0.5.dp.toPx(), .5.dp.toPx(), size.width - .5.dp.toPx(),
                size.height - .5.dp.toPx(), bounds))
        }
        val measure = PathMeasure().apply { setPath(perimeter, true) }
        fun segment(a: Float, b: Float) = Path().also { measure.getSegment(measure.length * a, measure.length * b, it, true) }
        val top = segment(.015f, .34f)
        val lower = segment(.51f, .79f)
        val specular = Brush.linearGradient(0f to Color.Transparent, .20f to Color(0xFFE4EBFF),
            .49f to Color.Transparent, end = Offset(size.width, size.height * .65f))
        val dispersion = Brush.horizontalGradient(0f to Color.Transparent, .18f to Spectrum[0],
            .34f to Spectrum[3], .62f to Color.Transparent, .8f to Spectrum[1], 1f to Color.Transparent)
        onDrawWithContent {
            val amount = if (motion) press.value else 0f
            val opacity = if (depth == GlassDepth.Backdrop || depth == GlassDepth.Lens) depth.opacity else 1f
            drawRoundRect(face, cornerRadius = bounds, alpha = opacity)
            if (amount > 0f) drawRoundRect(Color.Black, cornerRadius = bounds, alpha = .13f * amount)
            drawRoundRect(edge, cornerRadius = bounds, style = Stroke(1.dp.toPx()))
            if (specularEdge) drawPath(top, specular, alpha = depth.reflection * (1f - .42f * amount),
                style = Stroke(1.dp.toPx(), cap = StrokeCap.Round))
            if (prism) {
                drawPath(lower, dispersion, alpha = depth.reflection * 1.36f,
                    style = Stroke(.9.dp.toPx(), cap = StrokeCap.Round))
                drawPath(top, dispersion, alpha = depth.reflection * .78f,
                    style = Stroke(.65.dp.toPx(), cap = StrokeCap.Round))
            }
            val point = touch
            if (amount > 0f && point.isSpecified) {
                drawRoundRect(Brush.radialGradient(listOf(Color(0x55DCE4FF), Color.Transparent),
                    center = point, radius = size.height * .85f), cornerRadius = bounds, alpha = amount * .44f)
            }
            drawContent()
        }
    }
}

@Composable internal fun GlassAlertDialog(
    onDismissRequest: () -> Unit,
    title: @Composable () -> Unit,
    text: @Composable () -> Unit,
    confirmButton: @Composable () -> Unit,
    dismissButton: @Composable () -> Unit
) {
    Dialog(onDismissRequest = onDismissRequest) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().glassSurface(GlassDepth.Raised, 24.dp, prism = true)
                .verticalScroll(rememberScrollState()).padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            CompositionLocalProvider(LocalContentColor provides Paper) {
                androidx.compose.material3.ProvideTextStyle(MaterialTheme.typography.titleLarge.copy(color = Paper), title)
            }
            CompositionLocalProvider(LocalContentColor provides SecondaryText) {
                androidx.compose.material3.ProvideTextStyle(MaterialTheme.typography.bodyMedium.copy(color = SecondaryText), text)
            }
            CompositionLocalProvider(LocalContentColor provides Paper) {
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                    dismissButton()
                    confirmButton()
                }
            }
        }
    }
}
