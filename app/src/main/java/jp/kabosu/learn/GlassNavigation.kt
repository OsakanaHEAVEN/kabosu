package jp.kabosu.learn

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.roundToInt

internal val GlassNavClearance = 84.dp

internal fun Modifier.recordBackdrop(layer: GraphicsLayer) = drawWithContent {
    layer.record { this@drawWithContent.drawContent() }
    drawLayer(layer)
}

@Composable internal fun GlassNavigation(
    page: Page, source: GraphicsLayer, staticOnly: Boolean,
    go: (Page) -> Unit, scrollLight: () -> Float, icon: @Composable (Page, Color) -> Unit
) {
    val tabs = listOf(Page.Home to "教材", Page.Stats to "学習データ", Page.Settings to "マイページ")
    val index = tabs.indexOfFirst { it.first == page }.coerceAtLeast(0)
    val motion = LocalGlassMotion.current
    val position = remember { Animatable(index.toFloat()) }
    val tabPresses = remember { MutableInteractionSource() }
    var touch by remember { mutableStateOf(Offset.Unspecified) }
    val pressed by tabPresses.collectIsPressedAsState()
    val rimPressure = animateFloatAsState(if (motion && pressed) 1f else 0f,
        animationSpec = tween(if (!motion || pressed) 0 else 160), label = "navigation rim pressure")
    LaunchedEffect(index, motion) {
        if (motion) position.animateTo(index.toFloat(), tween(210))
        else position.snapTo(index.toFloat())
    }
    // The installed navigation is flat at rest. Retain the existing transition and press effects.
    val highlight = {
        if (motion) maxOf(rimPressure.value, abs(position.value - index)).coerceIn(0f, 1f) else 0f
    }
    BoxWithConstraints(
        Modifier.fillMaxWidth().background(Deep).padding(vertical = 8.dp)
            .height(66.dp).selectableGroup()
            .pointerInput(Unit) {
                awaitEachGesture { touch = awaitFirstDown(false, PointerEventPass.Initial).position }
            }
    ) {
        val tabWidth = maxWidth / tabs.size
        val density = LocalDensity.current
        val tabPixels = with(density) { tabWidth.toPx() }
        val inset = with(density) { 5.dp.toPx() }
        GlassBackdrop(source, staticOnly, Modifier.matchParentSize().graphicsLayer { alpha = highlight() * .25f })
        Box(Modifier.offset {
            IntOffset((tabWidth.toPx() * position.value + 5.dp.toPx()).roundToInt(), 5.dp.roundToPx())
        }.width(tabWidth - 10.dp).height(56.dp)
            .graphicsLayer {
                alpha = highlight()
                scaleX = if (motion) 1f + abs(position.value - index).coerceAtMost(1f) * .055f else 1f
            }
            .clip(RoundedCornerShape(19.dp))
            .glassSurface(GlassDepth.Lens, 19.dp, specularEdge = false)
            .prismRim(19.dp, 1.85.dp, 1f,
                deflection = { if (motion) index - position.value + scrollLight() * .14f else 0f },
                pressure = { if (motion) rimPressure.value else 0f },
                contact = { if (touch == Offset.Unspecified) touch else touch - Offset(tabPixels * position.value + inset, inset) }))
        Row(Modifier.fillMaxSize()) {
            for ((target, label) in tabs) {
                val selected = page == target
                // The pressed highlight belongs to the moving island. A bounded ripple reveals the tab's rectangular hit area.
                val item = Modifier.weight(1f).fillMaxHeight().selectable(
                    selected = selected, interactionSource = tabPresses, indication = null, role = Role.Tab
                ) { go(target) }
                Column(item, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    icon(target, if (selected) Accent else SecondaryText)
                    Spacer(Modifier.height(8.dp))
                    Text(label, color = if (selected) Accent else SecondaryText, style = MaterialTheme.typography.labelMedium)
                }
            }
        }
    }
}

@Composable private fun GlassBackdrop(source: GraphicsLayer, staticOnly: Boolean, modifier: Modifier) {
    val density = LocalDensity.current.density
    val view = LocalView.current
    val bottom = 8f * density
    if (Build.VERSION.SDK_INT < 33 || staticOnly || !view.isHardwareAccelerated) {
        Box(modifier.testTag("static-glass"))
        return
    }
    var pane by remember { mutableStateOf(IntSize.Zero) }
    val effect = remember(pane, density) {
        if (pane.width <= 0 || pane.height <= 0) null
        else runCatching { navEffect(pane, density) }.getOrNull()
    }
    Canvas(modifier.onSizeChanged { pane = it }.testTag(if (effect == null) "static-glass" else "optical-glass")
        .graphicsLayer {
            compositingStrategy = CompositingStrategy.Offscreen
            renderEffect = effect
        }) {
        if (effect != null) {
            translate(left = -(source.size.width - size.width) / 2f, top = size.height + bottom - source.size.height) {
                drawLayer(source)
            }
        }
    }
}

@RequiresApi(33)
private fun navEffect(pane: IntSize, density: Float): androidx.compose.ui.graphics.RenderEffect {
    val shader = RuntimeShader(NAV_SHADER)
    shader.setFloatUniform("extent", pane.width.toFloat(), pane.height.toFloat())
    shader.setFloatUniform("density", density)
    val blur = RenderEffect.createBlurEffect(8f * density, 8f * density, android.graphics.Shader.TileMode.CLAMP)
    return RenderEffect.createChainEffect(RenderEffect.createRuntimeShaderEffect(shader, "backdrop"), blur)
        .asComposeRenderEffect()
}

// The shader samples the composed page, including scrolling text, only within the navigation strip.
private const val NAV_SHADER = """
uniform shader backdrop;
uniform float2 extent;
uniform float density;

half4 main(float2 p) {
    float radius = 24.0 * density;
    float2 centered = p - extent * 0.5;
    float2 q = abs(centered) - (extent * 0.5 - radius);
    float edge = radius - length(max(q, 0.0)) - min(max(q.x, q.y), 0.0);
    float strength = 1.0 - smoothstep(0.0, 12.0 * density, edge);
    float2 axis = (max(q.x, q.y) > 0.0 ? normalize(max(q, 0.0)) :
        (q.x > q.y ? float2(1, 0) : float2(0, 1))) * sign(centered);
    float2 s = p - axis * (2.8 * density * strength);
    return backdrop.eval(clamp(s, float2(0.5), extent - float2(0.5)));
}
"""
