package jp.kabosu.learn

import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.Text as MaterialText
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp

private const val Tabular = "tnum"
private val Latin = Regex("[\\u0020-\\u024F]+")

@OptIn(ExperimentalTextApi::class)
private fun variableFamily(resource: Int) = FontFamily(
    listOf(FontWeight.Normal, FontWeight.Medium, FontWeight.SemiBold, FontWeight.Bold, FontWeight.Black).map { weight ->
        Font(resource, weight = weight, variationSettings = FontVariation.Settings(FontVariation.weight(weight.weight)))
    }
)

private val Inter = variableFamily(R.font.inter)
private val Noto = variableFamily(R.font.noto_sans_jp)

private fun type(size: Int, line: Int, weight: FontWeight = FontWeight.Normal) = TextStyle(
    fontFamily = Noto, fontSize = size.sp, lineHeight = line.sp, fontWeight = weight, fontFeatureSettings = Tabular
)

internal val KabosuType = Typography(
    displayLarge = type(56, 62, FontWeight.SemiBold),
    displayMedium = type(40, 48, FontWeight.Bold),
    displaySmall = type(34, 42, FontWeight.Bold),
    headlineLarge = type(30, 38, FontWeight.Bold),
    headlineMedium = type(26, 35, FontWeight.Bold),
    headlineSmall = type(23, 32, FontWeight.SemiBold),
    titleLarge = type(20, 28, FontWeight.SemiBold),
    titleMedium = type(16, 23, FontWeight.SemiBold),
    titleSmall = type(14, 21, FontWeight.SemiBold),
    bodyLarge = type(16, 24),
    bodyMedium = type(14, 22),
    bodySmall = type(13, 20),
    labelLarge = type(14, 20, FontWeight.SemiBold),
    labelMedium = type(12, 18, FontWeight.Medium),
    labelSmall = type(11, 16, FontWeight.Medium)
)

@Composable internal fun Text(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    fontWeight: FontWeight? = null,
    textAlign: TextAlign? = null,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
    style: TextStyle = LocalTextStyle.current
) {
    val localized = remember(text) {
        buildAnnotatedString {
            append(text)
            for (match in Latin.findAll(text)) {
                addStyle(SpanStyle(fontFamily = Inter, fontFeatureSettings = Tabular), match.range.first, match.range.last + 1)
            }
        }
    }
    MaterialText(localized, modifier, color, fontWeight = fontWeight,
        textAlign = textAlign, maxLines = maxLines, overflow = overflow,
        style = style.copy(fontFamily = Noto, fontFeatureSettings = Tabular))
}
