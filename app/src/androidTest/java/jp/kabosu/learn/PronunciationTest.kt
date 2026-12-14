package jp.kabosu.learn

import android.graphics.Bitmap
import android.media.AudioFocusRequest
import android.media.AudioManager
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.runBlocking
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.lifecycle.ViewModelProvider
import androidx.test.platform.app.InstrumentationRegistry
import jp.kabosu.engine.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import java.io.File

class PronunciationTest {
    @get:Rule val ui = createAndroidComposeRule<MainActivity>()
    private fun ready(): KabosuViewModel {
        val activity = ui.activity
        val m = ui.runOnIdle { ViewModelProvider(activity)[KabosuViewModel::class.java] }
        ui.waitUntil(15000) { m.engine != null && m.foreground && !m.busy }
        return m
    }

    private fun capture(name: String) {
        ui.waitForIdle()
        Thread.sleep(if (name == "answer") 130 else 280)
        val test = InstrumentationRegistry.getInstrumentation()
        val image = checkNotNull(test.uiAutomation.takeScreenshot())
        File(test.targetContext.cacheDir, "$name.png").outputStream().use {
            check(image.compress(Bitmap.CompressFormat.PNG, 100, it))
        }
        image.recycle()
    }

    @Test fun policyAndMigration() {
        val model = ready()
        val prefs = kabosuJson.decodeFromString<Preferences>("""{"sound":true,"setSize":15}""")
        assertTrue(prefs.voice && prefs.autoVoice && prefs.sound && prefs.setSize == 15)
        for (v in listOf(-5,0,50,100,120))
            assertEquals(v.coerceIn(0,100)*.01f, prefs.copy(voiceVolume=v).gain(), .001f)
        assertEquals(550L,feedbackDuration(0,300))
        assertEquals(920L,feedbackDuration(70,800))
        assertEquals(1500L,feedbackDuration(600,1200))
        val curriculum = model.engine!!.curriculum
        for (s in curriculum.senses) {
            assertTrue(model.voice.available(s.sense_id))
            for (f in Format.entries) {
                val q = Question(s,f,listOf(s.lemma),0,1000,false)
                assertEquals(if (f == Format.card || f == Format.en_ja) s.sense_id else null,
                    q.audibleSense(false,false))
                assertEquals(s.sense_id,q.audibleSense(true,false))
                if (f == Format.card) assertNull(q.audibleSense(false,true))
                if (f == Format.word_form) assertNull(q.copy(options=listOf("unmapped")).audibleSense(true,false))
            }
        }
        assertFalse(model.voice.available("absent"))
    }

    @Test fun unavailableAudioAndFocusLoss() {
        val m=ready()
        val activity=ui.activity
        val voice=ui.runOnIdle { PronunciationPlayer(activity.application,m.viewModelScope).apply { foreground=true } }
        runBlocking { voice.load { "invalid" } }
        assertFalse(voice.available("s"))
        for (name in listOf("missing.ogg","curriculum/toeic_600_all_senses.json")) {
            runBlocking { voice.load { """{"sense_to_pronunciation":{"s":"p"},"pronunciations":{"p":"$name"}}""" } }
            ui.runOnIdle { voice.play("s") }
            ui.waitUntil(4000) { !voice.available("s") }
            assertNull(voice.active)
        }
        val am=activity.getSystemService(AudioManager::class.java)
        val req=AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setOnAudioFocusChangeListener { }.build()
        try {
            ui.runOnIdle { m.voice.play("kabosu-s0103") }
            ui.waitUntil(4000) { m.voice.active!=null }
            assertEquals(AudioManager.AUDIOFOCUS_REQUEST_GRANTED,am.requestAudioFocus(req))
            Thread.sleep(200)
            assertNull(m.voice.active)
        } finally {
            am.abandonAudioFocusRequest(req)
        }
        Thread.sleep(150)
        assertNull(m.voice.active)
    }

    @Test fun cardFlipAndCloze() {
        val m=ready()
        ui.runOnIdle { m.start(StudyOptions(chapter=1,mode=Mode.CARD,size=5)) }
        ui.waitUntil(6000) { m.voice.active!=null }
        val prompt=ui.onNodeWithTag("quiz-prompt",useUnmergedTree=true)
        prompt.performClick()
        ui.onNodeWithContentDescription("発音を再生").assertDoesNotExist()
        assertNull(m.voice.active)
        prompt.performClick()
        ui.onNodeWithContentDescription("発音を再生").assertExists()
        Thread.sleep(160)
        assertNull(m.voice.active)
        ui.runOnIdle { m.interrupt() }
        ui.waitUntil(5000) { !m.busy && m.quiz==null }
        ui.runOnIdle { m.start(StudyOptions(chapter=1,mode=Mode.CLOZE,size=5)) }
        ui.waitUntil(5000) { !m.busy && m.quiz!=null }
        ui.onNodeWithContentDescription("発音を再生").assertDoesNotExist()
        val question=m.quiz!!.question
        ui.runOnIdle { m.submit(Answer.WRONG,(question.correctIndex+1)%4) }
        ui.waitUntil(4000) { m.voice.active==question.sense.sense_id }
        ui.onNodeWithContentDescription("発音を再生").assertExists()
    }

    @Test fun manualVolumeAndLifecycle() {
        val m = ready()
        val p = m.voice
        val original = m.preferences
        val id = "kabosu-s0103"
        try {
            ui.runOnIdle {
                m.tab(Page.Settings)
                m.savePreferences(original.copy(voice=true,autoVoice=true,voiceVolume=100))
            }
            ui.onNodeWithText("通知時刻（日本時間）",substring=true).performScrollTo()
            ui.waitForIdle()
            capture("settings")
            ui.runOnIdle {
                repeat(15) { p.play("kabosu-s0061") }
                p.play(id)
            }
            ui.waitUntil(4000) { p.active==id }
            ui.runOnUiThread {
                m.savePreferences(m.preferences.copy(autoVoice=false,voiceVolume=50))
                assertEquals(id,p.active)
                m.savePreferences(m.preferences.copy(voice=false))
                assertNull(p.active)
                p.play(id)
                assertNull(p.active)
            }
            assertEquals(m.preferences,readPreferences(ui.activity))
            ui.onNodeWithContentDescription("自動再生").assertIsNotEnabled()
            ui.onNodeWithContentDescription("発音の音量").assertIsNotEnabled()
            ui.runOnIdle {
                m.savePreferences(m.preferences.copy(voice=true))
                assertEquals(50,m.preferences.voiceVolume)
                assertFalse(m.preferences.autoVoice)
                p.onQuestion("test",1,id)
            }
            Thread.sleep(150)
            assertNull(p.active)
            ui.runOnIdle {
                m.savePreferences(m.preferences.copy(autoVoice=true))
                p.onQuestion("test",1,id)
            }
            Thread.sleep(150)
            assertNull(p.active)
            ui.runOnIdle { p.onQuestion("test",2,id) }
            ui.waitUntil(4000) { p.active==id }
            ui.runOnUiThread {
                m.savePreferences(m.preferences.copy(autoVoice=false))
                assertNull(p.active)
                p.play(id)
                m.onVisibilityChanged(false)
                m.onVisibilityChanged(true)
            }
            Thread.sleep(200)
            assertNull(p.active)
            ui.runOnIdle { m.show(Page.Words(1)) }
            ui.onAllNodesWithContentDescription("発音を再生").onFirst().assertIsDisplayed()
            capture("list")
            ui.runOnIdle { m.show(Page.Word(m.engine!!.curriculum.byId.getValue(id).headword_id)) }
            ui.onNodeWithContentDescription("発音を再生").performClick()
            ui.waitUntil(4000) { p.active==id }
            capture("detail")
            ui.runOnIdle { m.back() }
            ui.waitForIdle()
            assertNull(p.active)
        } finally {
            ui.runOnUiThread { m.savePreferences(original) }
        }
    }

    @Test fun timeoutAndCorrectAnswerAdvance() {
        val m=ready()
        ui.runOnIdle {
            m.start(StudyOptions(chapter=1,size=5,mode=Mode.CHOICE,direction=Format.ja_en,wordSeconds=3))
        }
        ui.waitUntil(6000) { m.quiz!=null && !m.busy }
        val first=m.quiz!!.question
        assertNull(m.voice.active)
        ui.waitUntil(10000) { m.voice.active==first.sense.sense_id }
        assertEquals(Answer.TIMEOUT,m.quiz!!.result!!.answer)
        val feedback=m.quiz!!.feedbackMs
        assertTrue(feedback in 550L..1500L)
        ui.waitUntil(3000) { m.quiz?.question !== first && !m.busy }
        assertNull(m.voice.active)
        val second=m.quiz!!.question
        ui.runOnIdle { m.submit(Answer.CORRECT,second.correctIndex) }
        ui.waitUntil(2500) { m.voice.active==second.sense.sense_id }
        assertTrue(m.quiz!!.result!!.correct)
        ui.waitUntil(3000) { m.quiz?.question !== second && !m.busy }
        assertNull(m.voice.active)
        assertEquals(2,m.quiz!!.session.results.size)
    }

    @Test fun longHeadwordAndControls() {
        val m=ready()
        val longest=m.engine!!.curriculum.senses.maxBy { it.lemma.length }
        ui.runOnIdle { m.show(Page.Word(longest.headword_id)) }
        ui.onNodeWithText(longest.lemma).assertIsDisplayed()
        ui.onAllNodesWithContentDescription("発音を再生").onFirst().assertIsDisplayed()
        capture("long")
        ui.runOnIdle { m.tab(Page.Settings) }
        ui.onNodeWithText("リマインダー").performScrollTo()
        ui.onNodeWithContentDescription("発音の音量").assertIsDisplayed()
        capture("controls")
        ui.runOnIdle { m.show(Page.Word(m.engine!!.curriculum.byId.getValue("kabosu-s0183").headword_id)) }
        val buttons=ui.onAllNodesWithContentDescription("発音を再生")
        buttons.assertCountEquals(2)
        buttons[0].performClick()
        ui.waitUntil(4000) { m.voice.active=="kabosu-s0183" }
        buttons[1].performClick()
        ui.waitUntil(4000) { m.voice.active=="kabosu-s0479" }
        capture("permit")
    }

    @Test fun quizScreens() {
        val m=ready()
        val old=m.preferences
        try {
            ui.runOnIdle {
                m.savePreferences(old.copy(voice=true,autoVoice=true))
                m.start(StudyOptions(chapter=1,size=5,mode=Mode.CHOICE))
            }
            ui.waitUntil(8000) { m.voice.active!=null }
            assertEquals(m.quiz!!.question.sense.sense_id,m.voice.active)
            ui.onNodeWithContentDescription("発音を再生").assertIsDisplayed()
            capture("english")
            ui.activityRule.scenario.recreate()
            ui.waitForIdle()
            assertNull(m.voice.active)
            ui.runOnIdle { m.interrupt() }
            ui.waitUntil(5000) { !m.busy && m.quiz==null }
            ui.runOnIdle { m.start(StudyOptions(chapter=1,size=5,mode=Mode.CHOICE,direction=Format.ja_en)) }
            ui.waitUntil(5000) { m.quiz!=null && !m.busy }
            ui.onNodeWithContentDescription("発音を再生").assertDoesNotExist()
            assertNull(m.voice.active)
            capture("japanese")
            val id=m.quiz!!.question.sense.sense_id
            ui.runOnIdle { m.submit(Answer.UNKNOWN) }
            ui.waitUntil(3000) { m.voice.active==id }
            assertTrue(m.quiz!!.feedbackMs in 550L..1500L)
            capture("answer")
            ui.onNodeWithText("次へ  ›").performClick()
            ui.waitUntil(4000) { m.quiz?.session?.results?.size==1 && m.quiz?.result==null }
            assertNull(m.voice.active)
        } finally {
            ui.runOnUiThread { m.savePreferences(old) }
        }
    }
}
