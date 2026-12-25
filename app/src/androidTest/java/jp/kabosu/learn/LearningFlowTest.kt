package jp.kabosu.learn

import android.os.Build
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasScrollToIndexAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.lifecycle.ViewModelProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import jp.kabosu.engine.Format
import jp.kabosu.engine.Mode
import jp.kabosu.engine.StudyOptions
import org.junit.Rule
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LearningFlowTest {
    @get:Rule val compose = createAndroidComposeRule<MainActivity>()

    @Test fun bundledLedgerDisplaysAllTenChapterLists() {
        await("はじめる", substring = true)
        val activity = compose.activity
        val model = compose.runOnIdle { ViewModelProvider(activity)[KabosuViewModel::class.java] }
        for (chapter in 1..10) {
            val first = compose.runOnIdle {
                model.tab(Page.Home)
                model.show(Page.Words(chapter))
                checkNotNull(model.engine).curriculum.chapters.getValue(chapter).first().lemma
            }
            compose.onNodeWithText("100 語義", substring = true).assertIsDisplayed()
            compose.onNodeWithText(first).assertIsDisplayed()
        }
    }

    @Test fun feedbackStaysInPlaceAndImmediateReviewRepeatsUntilCorrect() {
        await("はじめる", substring = true)
        if (Build.VERSION.SDK_INT >= 33) compose.onNodeWithTag("optical-glass", useUnmergedTree = true).assertExists()
        val activity = compose.activity
        val model = compose.runOnIdle { ViewModelProvider(activity)[KabosuViewModel::class.java] }
        // A previous test can intentionally leave a paused five-question round.
        if (compose.runOnIdle { model.hasCheckpoint }) {
            compose.runOnIdle { model.start(model.preferences.options().copy(alternateDirections = true)) }
            await("1 / 10")
            compose.runOnIdle { model.interrupt() }
            await("続きから", substring = true)
        }
        compose.onNodeWithText("はじめる", substring = true).performClick()
        await("1 / 10")
        val prompt = compose.onNodeWithTag("quiz-prompt", useUnmergedTree = true)
        val choices = compose.onNodeWithTag("quiz-options", useUnmergedTree = true)
        val promptBefore = prompt.fetchSemanticsNode().boundsInRoot
        val choicesBefore = choices.fetchSemanticsNode().boundsInRoot
        val initialCount = compose.runOnIdle { model.snapshot.day(model.today).answered }
        compose.onNodeWithContentDescription("閉じる").performClick()
        compose.onNodeWithText("このセットを中断しますか？").assertIsDisplayed()
        compose.onNodeWithText("解答済みの問題は保存されます。").assertIsDisplayed()
        compose.onNodeWithText("続ける").performClick()
        await("1 / 10")
        compose.mainClock.autoAdvance = false
        try {
            choose(correct = false)
            compose.waitUntil(3000) { model.quiz?.result != null }
            compose.mainClock.advanceTimeByFrame()
            assertEquals(promptBefore, prompt.fetchSemanticsNode().boundsInRoot)
            assertEquals(choicesBefore, choices.fetchSemanticsNode().boundsInRoot)
        } finally {
            compose.mainClock.autoAdvance = true
        }
        await("2 / 10")
        compose.onNodeWithText("わからない").performClick()
        for (number in 3..10) {
            await("$number / 10")
            choose(correct = true)
        }
        await("間違えた単語を復習（2問）")
        compose.activityRule.scenario.recreate()
        await("間違えた単語を復習（2問）")
        compose.onNodeWithText("間違えた単語を復習（2問）").performClick()
        await("1 / 2")
        choose(correct = false)
        await("2 / 2")
        choose(correct = true)
        await("間違えた単語を復習（1問）")
        compose.onNodeWithText("結果画面へ").performClick()
        await("8 / 10")
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("1問を復習"))
        compose.onNodeWithText("1問を復習").performScrollTo().performClick()
        await("1 / 1")
        choose(correct = true)
        await("8 / 10")
        compose.onNodeWithText("8 / 10").assertIsDisplayed()
        compose.onNode(hasScrollToIndexAction()).performScrollToNode(hasText("復習済み"))
        await("復習済み")
        compose.onNodeWithText("1問を復習").assertDoesNotExist()
        compose.onNodeWithText("2問を復習").assertDoesNotExist()
        compose.onNodeWithText("教材へ戻る").performClick()
        compose.onNodeWithText("学習データ").performClick()
        await("今日のノルマ")
        val answered = compose.runOnIdle { model.snapshot.day(model.today).answered }
        assertEquals(initialCount + 13, answered)
    }

    @Test fun nextSetKeepsOriginalModeAfterEnglishToJapaneseReview() {
        await("はじめる", substring = true)
        val activity = compose.activity
        val model = compose.runOnIdle { ViewModelProvider(activity)[KabosuViewModel::class.java] }
        val cases = listOf(
            StudyOptions(chapter = 1, size = 5, mode = Mode.CLOZE),
            StudyOptions(chapter = 1, size = 5, mode = Mode.CHOICE, direction = Format.ja_en)
        )
        for (settings in cases) {
            compose.runOnIdle { model.start(settings) }
            await("1 / 5")
            compose.onNodeWithText("わからない").performClick()
            for (number in 2..5) {
                await("$number / 5")
                choose(correct = true)
            }
            await("間違えた単語を復習（1問）")
            compose.onNodeWithText("間違えた単語を復習（1問）").performClick()
            await("1 / 1")
            assertEquals(Format.en_ja, compose.runOnIdle { model.quiz?.question?.format })
            choose(correct = true)
            await("次のセット")
            compose.onNodeWithText("次のセット").performClick()
            await("1 / 5")
            assertEquals(settings, compose.runOnIdle { model.quiz?.session?.settings })
            compose.runOnIdle { model.interrupt() }
            await("はじめる", substring = true)
        }
    }

    @Test fun rapidPauseResumeTimeoutAndDoubleTap() {
        await("はじめる", substring = true)
        val activity = compose.activity
        val model = compose.runOnIdle { ViewModelProvider(activity)[KabosuViewModel::class.java] }
        compose.runOnIdle { model.start(StudyOptions(chapter = 9, size = 5, mode = Mode.CHOICE, wordSeconds = 3)) }
        await("1 / 5")
        val initial = compose.runOnIdle { model.snapshot.day(model.today).answered }
        val first = compose.runOnIdle {
            model.onInterruptionPrompt(true)
            checkNotNull(model.quiz)
        }
        Thread.sleep(350)
        compose.runOnIdle {
            assertEquals(first.spentBeforePause, model.elapsed(first))
            model.onInterruptionPrompt(false)
            model.onVisibilityChanged(false)
            model.onVisibilityChanged(true)
        }
        compose.waitUntil(10000) { model.quiz?.session?.results?.size == 1 && model.quiz?.result == null && !model.busy }
        compose.runOnIdle {
            val current = checkNotNull(model.quiz)
            assertEquals(jp.kabosu.engine.Answer.TIMEOUT, current.session.results.single().answer)
            repeat(5) { model.submit(jp.kabosu.engine.Answer.CORRECT, current.question.correctIndex) }
        }
        await("3 / 5")
        assertEquals(initial + 2, compose.runOnIdle { model.snapshot.day(model.today).answered })
        val question = compose.runOnIdle { checkNotNull(model.quiz).question }
        compose.runOnIdle { model.interrupt() }
        await("続きから", substring = true)
        compose.onNodeWithText("はじめる", substring = true).performClick()
        await("3 / 5")
        assertEquals(question, compose.runOnIdle { model.quiz!!.question })
    }

    private fun choose(correct: Boolean) {
        val activity = compose.activity
        val label = compose.runOnIdle {
            val model = ViewModelProvider(activity)[KabosuViewModel::class.java]
            val question = checkNotNull(model.quiz).question
            if (correct) question.options[question.correctIndex] else question.options.first { it != question.options[question.correctIndex] }
        }
        compose.onNodeWithText(label).performClick()
    }

    private fun await(label: String, substring: Boolean = false) {
        compose.waitUntil(timeoutMillis = 8000) {
            compose.onAllNodesWithText(label, substring = substring).fetchSemanticsNodes().isNotEmpty()
        }
    }
}
