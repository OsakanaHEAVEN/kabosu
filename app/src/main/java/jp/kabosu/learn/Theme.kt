package jp.kabosu.learn

import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.LocalActivity
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import kotlinx.serialization.Serializable

@Serializable enum class ThemeMode(val label: String) {
    SYSTEM("システムに合わせる"), LIGHT("ライト"), DARK("ダーク")
}

internal class KabosuColors(
    val background: Color, val surface: Color, val elevated: Color, val outline: Color,
    val primary: Color, val secondary: Color, val quiet: Color,
    val accent: Color, val onAccent: Color, val muted: Color,
    val correct: Color, val correctWash: Color, val miss: Color, val missWash: Color,
    val choiceOutline: Color, val dialog: Color,
    val mastery: List<Color>, val spectrum: List<Color>
)

// Keep the same light and dark palettes and saved theme names as Android 0.2.0.
internal val DayColors = KabosuColors(
    Color.White, Color(0xFFF4F6F4), Color(0xFFF8F9F8), Color(0xFFDCE1DC),
    Color(0xFF101411), Color(0xFF505950), Color(0xFF626A62),
    Color(0xFF10603F), Color.White, Color(0xFFDCF3E8),
    Color(0xFF10603F), Color(0xFFDCF3E8), Color(0xFFAF2424), Color(0xFFFCEBE9),
    Color(0xFFB7C1BC), Color.White,
    listOf(Color(0xFF49494F), Color(0xFF67676D), Color(0xFF85858D), Color(0xFFA7A7AE), Color(0xFF10603F)),
    listOf(Color(0xFF336DA5), Color(0xFF137864), Color(0xFF936200), Color(0xFFBD4531))
)

internal val NightColors = KabosuColors(
    Color(0xFF1B1D22), Color(0xFF22242A), Color(0xFF26282E), Color(0xFF36383F),
    Color(0xFFF0EFEB), Color(0xFF92949C), Color(0xFF92949C),
    Color(0xFFC6A477), Color(0xFF1B1D22), Color(0xFF382F26),
    Color(0xFF82D5AD), Color(0xFF203A31), Color(0xFFFF9995), Color(0xFF422A2E),
    Color(0xFF36383F), Color(0xFF26282E),
    listOf(Color(0xFF60626B), Color(0xFF83858E), Color(0xFFA6A8B0), Color(0xFFD0D1D6), Color(0xFF82D5AD)),
    listOf(Color(0xFF88BDF1), Color(0xFF72D6B8), Color(0xFFF1C45C), Color(0xFFFF9986))
)

internal val LocalPalette = staticCompositionLocalOf { DayColors }
internal val Deep @Composable get() = LocalPalette.current.background
internal val Ink @Composable get() = LocalPalette.current.background
internal val Panel @Composable get() = LocalPalette.current.surface
internal val Line @Composable get() = LocalPalette.current.outline
internal val Accent @Composable get() = LocalPalette.current.accent
internal val AccentWash @Composable get() = LocalPalette.current.muted
internal val AccentLine @Composable get() = LocalPalette.current.accent
internal val OnAccent @Composable get() = LocalPalette.current.onAccent
internal val Paper @Composable get() = LocalPalette.current.primary
internal val SecondaryText @Composable get() = LocalPalette.current.secondary
internal val Quiet @Composable get() = LocalPalette.current.quiet
internal val Miss @Composable get() = LocalPalette.current.miss
internal val Correct @Composable get() = LocalPalette.current.correct

@Composable internal fun KabosuTheme(mode: ThemeMode, content: @Composable () -> Unit) {
    val dark = when (mode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.DARK -> true
        ThemeMode.LIGHT -> false
    }
    val activity = LocalActivity.current as? ComponentActivity
    DisposableEffect(activity, dark) {
        val clear = android.graphics.Color.TRANSPARENT
        val bars = if (dark) SystemBarStyle.dark(clear) else SystemBarStyle.light(clear, clear)
        activity?.enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
        onDispose {}
    }
    val palette = if (dark) NightColors else DayColors
    val colors = remember(palette) {
        val base = if (dark) darkColorScheme() else lightColorScheme()
        with(palette) {
            base.copy(
                primary = accent, onPrimary = onAccent, primaryContainer = muted, onPrimaryContainer = accent,
                secondary = accent, onSecondary = onAccent, secondaryContainer = muted, onSecondaryContainer = accent,
                tertiary = accent, onTertiary = onAccent, tertiaryContainer = muted, onTertiaryContainer = accent,
                background = background, onBackground = primary, surface = surface, onSurface = primary,
                surfaceVariant = surface, onSurfaceVariant = secondary, surfaceContainer = surface,
                surfaceContainerHigh = surface, surfaceContainerHighest = elevated,
                surfaceContainerLow = surface, surfaceContainerLowest = background,
                surfaceTint = accent, inversePrimary = accent, inverseSurface = primary, inverseOnSurface = background,
                error = miss, onError = background, outline = quiet, outlineVariant = outline
            )
        }
    }
    CompositionLocalProvider(LocalPalette provides palette) {
        MaterialTheme(typography = KabosuType, colorScheme = colors, content = content)
    }
}

@Composable internal fun ThemeSettings(model: KabosuViewModel) {
    Pane {
        Section("外観")
        for (mode in ThemeMode.entries) {
            SelectChip(mode.label, model.preferences.theme == mode, Modifier.fillMaxWidth()) {
                model.savePreferences(model.preferences.copy(theme = mode))
            }
        }
    }
}
