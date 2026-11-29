package com.classroom.teacher

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Android 1.3.0: the server and website changes of Nov 25–29, and the Android-only extras. */
class Nov29ParityTest {
    private fun repoFile(rel: String): File? {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val f = File(dir, rel)
            if (f.exists()) return f
            dir = dir.parentFile
        }
        return null
    }

    @Test
    fun rosterMic_threeStates_likeTheWeb() {
        val locked = ClassLogic.micView("Asha", mutedByTeacher = true, micLive = false, camOn = false)
        assertEquals(ClassLogic.MicState.LOCKED, locked.state)
        assertTrue(locked.disabled)
        assertTrue(locked.label.endsWith(ClassLogic.CAMERA_REQUIRED))
        val canAllow = ClassLogic.micView("Asha", mutedByTeacher = true, micLive = false, camOn = true)
        assertFalse(canAllow.disabled)
        assertTrue(canAllow.allow)
        assertEquals(ClassLogic.MicState.ALLOWED, ClassLogic.micView("Asha", false, false, true).state)
        val live = ClassLogic.micView("Asha", false, true, true)
        assertEquals(ClassLogic.MicState.LIVE, live.state)
        assertFalse(live.allow)
    }

    @Test
    fun videoTiles_followTheServerPage_noRotation() {
        val page = ClassLogic.parseVideoPage(JSONObject("""{"page":1,"pages":3,"total":14,"order":["c","a","zz"]}"""))!!
        assertEquals(1, page.page)
        assertEquals(3, page.pages)
        val names = mapOf("a" to "Asha", "b" to "Bilal", "c" to "Chen", "d" to "Dev 10", "e" to "Dev 2")
        val tiles = ClassLogic.pageTiles(listOf("a", "b", "c", "d", "e"), listOf("b"), page.order, { names[it] ?: it }, 4)
        // Pins first, then the server's order (ids not publishing are skipped), then by natural name order.
        assertEquals(listOf("b", "c", "a", "e"), tiles)
        assertNull(ClassLogic.parseVideoPage(null))
    }

    @Test
    fun adhoc_severalCampuses_divisionsInEveryCampus() {
        val choices = listOf(
            GradeChoice("MAIN", "7", "7", listOf("A" to "A", "B" to "B"), false),
            GradeChoice("NORTH", "7", "7", listOf("A" to "A"), false),
            GradeChoice("MAIN", "8", "8", emptyList(), true),
            GradeChoice("NORTH", "8", "8", emptyList(), true),
        )
        assertEquals(listOf("7", "8"), ClassLogic.adhocGrades(choices).map { it.first })
        assertEquals(listOf("MAIN", "NORTH"), ClassLogic.adhocCampuses(choices, "7"))
        val (divs, whole) = ClassLogic.adhocDivisions(choices, "7", listOf("MAIN", "NORTH"))
        assertEquals(listOf("A"), divs.map { it.first })
        assertFalse(whole)
        assertTrue(ClassLogic.adhocDivisions(choices, "8", listOf("MAIN", "NORTH")).second)
        assertEquals("Choose at least one campus.", ClassLogic.adhocProblem(emptyList(), "7", false, listOf("A")))
        assertNull(ClassLogic.adhocProblem(listOf("MAIN"), "7", false, listOf("A")))
    }

    @Test
    fun handOrder_ordinals() {
        assertEquals(listOf("1st", "2nd", "3rd", "4th", "11th", "12th", "21st"), listOf(1, 2, 3, 4, 11, 12, 21).map { ClassLogic.ordinal(it) })
    }

    @Test
    fun slideSnapshots_sameRulesAsTheWeb() {
        val a = ByteArray(64 * 36) { 10 }
        val b = a.copyOf().also { it[0] = 200.toByte() }
        assertFalse(SlideSnapshots.changed(a, a))
        assertTrue(SlideSnapshots.changed(null, a))
        // One pixel of a 64×36 thumbnail is below the threshold of 1 (mean absolute difference).
        assertFalse(SlideSnapshots.changed(a, b))
        assertTrue(SlideSnapshots.changed(a, ByteArray(64 * 36) { 120 }))
        assertFalse(SlideSnapshots.shouldUpload(changed = true, now = 5_000, lastUploadAt = 0, pendingChange = false))
        assertTrue(SlideSnapshots.shouldUpload(changed = false, now = 10_000, lastUploadAt = 0, pendingChange = true))
        assertEquals(1280 to 720, SlideSnapshots.size(1920, 1080))
        assertEquals(800 to 600, SlideSnapshots.size(800, 600))
        val web = repoFile("apps/web/src/lib/slideSnapshot.ts")?.readText() ?: return
        assertTrue(web.contains("SNAPSHOT_CHECK_MS = 4_000"))
        assertTrue(web.contains("MIN_UPLOAD_GAP_MS = 10_000"))
        assertTrue(web.contains("SNAPSHOT_MAX_BYTES = 350_000"))
    }

    @Test
    fun reminders_fiveMinutesBefore_onlyFuture() {
        val now = java.time.Instant.parse("2026-11-30T09:00:00Z").toEpochMilli()
        assertEquals(java.time.Instant.parse("2026-11-30T09:25:00Z").toEpochMilli(), Reminders.remindAt("2026-11-30T09:30:00Z", now))
        // Starts in 2 minutes: remind right away.
        assertEquals(now + 1_000, Reminders.remindAt("2026-11-30T09:02:00Z", now))
        assertNull(Reminders.remindAt("2026-11-30T08:59:00Z", now))
        assertNull(Reminders.remindAt(null, now))
        assertNull(Reminders.remindAt("not a date", now))
    }

    @Test
    fun annotation_colorsCycle() {
        var c = AnnotateOverlay.COLORS[0]
        repeat(AnnotateOverlay.COLORS.size) { c = AnnotateOverlay.nextColor(c) }
        assertEquals(AnnotateOverlay.COLORS[0], c)
    }

    @Test
    fun classIcons_areTheWebIcons() {
        val web = repoFile("apps/web/src/components/ui/Icons.tsx")?.readText() ?: return
        val drawables = repoFile("apps/android/app/src/main/res/drawable") ?: return
        val names = Regex("""export function Icon(\w+)\(p: P\)""").findAll(web).map { it.groupValues[1] }.toList()
        assertTrue(names.size > 20)
        for (n in names) {
            val file = File(drawables, "ui_" + n.replace(Regex("([a-z0-9])([A-Z])"), "$1_$2").lowercase() + ".xml")
            assertTrue("missing ${file.name} (run scripts/ui-icons-android.mjs)", file.exists())
            assertTrue(file.readText().contains("from web Icon$n."))
        }
    }

    @Test
    fun noWaitingRoom_noStudentInkOnShare_inTheApp() {
        val main = repoFile("apps/android/app/src/main/java/com/classroom/teacher/MainActivity.kt")?.readText() ?: return
        assertFalse(main.contains("admitAll("))
        assertFalse(main.contains("setWaitingRoom"))
        assertFalse(main.contains("InkOverlay"))
        assertTrue(main.contains("stream = AV_STREAM"))
        assertTrue(main.contains("createConfigForUserChoice()"))
        assertTrue(main.contains("INTERRUPTION_FILTER_ALARMS"))
        assertTrue(main.contains("enterPictureInPictureMode"))
        val panels = repoFile("apps/android/app/src/main/java/com/classroom/teacher/ClassPanels.kt")!!.readText()
        // Remove is the last control of a roster row.
        assertTrue(panels.indexOf("R.drawable.ui_user_minus") > panels.indexOf("R.drawable.ui_star"))
        assertNotNull(Regex("Mute all").find(panels))
    }
}
