package com.classroom.teacher

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.ComponentCallbacks
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Point
import android.graphics.drawable.GradientDrawable
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ContextThemeWrapper
import android.view.WindowManager
import android.view.View
import android.view.ViewGroup
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.appcompat.widget.PopupMenu
import com.google.android.material.button.MaterialButton
import io.livekit.android.room.participant.Participant
import io.livekit.android.room.track.RemoteTrackPublication
import io.livekit.android.room.track.VideoQuality
import io.livekit.android.room.track.VideoTrack
import com.classroom.teacher.databinding.ActivityMainBinding
import io.livekit.android.AudioOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.audio.AudioProcessorOptions
import io.livekit.android.events.DisconnectReason
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.participant.VideoTrackPublishOptions
import io.livekit.android.room.track.CameraPosition
import io.livekit.android.room.track.CustomVideoPreset
import io.livekit.android.room.track.LocalScreencastVideoTrack
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.LocalTrackPublication
import io.livekit.android.room.track.DataPublishReliability
import io.livekit.android.room.track.LocalVideoTrackOptions
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoCaptureParameter
import io.livekit.android.room.track.VideoEncoding
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.channels.Channel
import org.json.JSONArray
import org.json.JSONObject
import com.classroom.teacher.wb.Doc
import com.classroom.teacher.wb.Item
import com.classroom.teacher.wb.Wb
import com.classroom.teacher.wb.WbHost
import com.classroom.teacher.wb.WbOps
import com.classroom.teacher.wb.WhiteboardScreen
import com.classroom.teacher.wb.WbCodec
import com.classroom.teacher.wb.WbFiles
import com.classroom.teacher.wb.WbStyle

/**
 * Teacher client for Android. Mobile browsers do not implement getDisplayMedia,
 * so screen share goes through MediaProjection and the LiveKit Android SDK into
 * the same room students join on the website.
 *
 * Screens: sign in → classes (rejoin the live class, start today's timetabled
 * class, or an extra ad-hoc class) → in class (share screen, microphone,
 * waiting students + Admit all, chat, leave / end) → "continued on another
 * device" when the same account takes the class elsewhere.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private var api: ClassroomApi? = null

    private var room: Room? = null
    private var roomJob: Job? = null
    private var code: String = ""
    private var classLabel: String = ""
    private var micOn = false
    private var sharing = false
    private var pollJob: Job? = null
    /** Server "state changed" / chat pushes (LiveKit data) wake the poll loop early. */
    private val pollWake = Channel<Unit>(Channel.CONFLATED)
    @Volatile private var chatDue = false
    private var pendingCapture = false
    /** Set while this device deliberately leaves, so the Disconnected event is not shown as an error. */
    private var leaving = false
    private var grades: List<GradeChoice> = emptyList()

    // Camera
    private var cameraOn = false
    private var cameraTrack: LocalVideoTrack? = null
    private var cameraPosition = CameraPosition.FRONT

    // Screen share (published by hand so frames pass through the mask processor)
    private var screenTrack: LocalScreencastVideoTrack? = null
    private val maskProcessor = ScreenMaskProcessor()
    /** Teacher mic: voice focus after the phone's own processing (docs/AUDIO.md). Long-press the mic to toggle. */
    private val voiceFocus = VoiceFocusProcessor()

    // Floating toolbar
    private var toolbar: FloatingToolbar? = null
    private var toolbarWanted = true
    private var overlayExplained = false
    private var pendingShareAfterOverlay = false
    private var appVisible = false
    private var handsRaised = 0
    private var focusAlerts = 0
    private var recentChat: List<String> = emptyList()
    private var chatIds: List<String> = emptyList()
    private var lastSeenChatId: String? = null
    private var unreadChat = 0

    // In-class screen: icon rail, video column, chat / roster panel
    private lateinit var railShare: RailButton
    private lateinit var railMic: RailButton
    private lateinit var railCamera: RailButton
    private lateinit var railSwitch: RailButton
    private lateinit var railChat: RailButton
    private lateinit var railRoster: RailButton
    private lateinit var railMuteAll: RailButton
    private lateinit var railBubble: RailButton
    private lateinit var railLeave: RailButton
    private lateinit var tileGrid: TileGrid
    private val tiles = ArrayList<VideoTile>()
    private var panel: ClassPanel? = null
    private var panelKind: ClassPanel.Kind? = null
    private var chatText = ""
    private var students: List<StudentInfo> = emptyList()
    private var visibleIdentities: List<String> = emptyList()
    private var maxVisible = ClassLogic.HOME_STUDENT_TILES
    private var speakingId: String? = null
    /** Student-video page from the server (pins, then this page in roster order). */
    private var videoPage: ClassLogic.VideoPage? = null
    private var toastJob: Job? = null

    // Share pause (projection kept), spotlight, speaking queue, drawing.
    private var sharePaused = false
    private var keepSharingOnReturn = false
    private var spotlightId: String? = null
    private var spotlightName: String? = null
    private var micQueue: List<ClassLogic.MicWaiter> = emptyList()
    private val drawAllowed = HashMap<String, Long>()
    /** Teacher annotation over the share (marks are in the capture; tools in the bubble). */
    private var annotate: AnnotateOverlay? = null
    private var annotating = false
    private var chatMessages: List<JSONObject> = emptyList()
    private var chatSince: String? = null
    /** (participant id, name) when the newest chat message is a student's private question. */
    private var chatQuestion: Pair<String, String>? = null
    /** The server's MEDIA_PROFILE (sent with the LiveKit token): camera / share bitrates. */
    private var mediaProfile = Media.Profile.STANDARD
    /** Last /api/auth/me (renews the sliding 24 h session). */
    private var lastRenew = 0L
    private var videoPanelSent: Boolean? = null
    private val errorReporter = ErrorReporter()

    // Whiteboard (this device hosts it).
    private var wbHost: WbHost? = null
    private var wbScreen: WhiteboardScreen? = null
    private var wbServerOn = false
    private var wbSaveJob: Job? = null
    private var wbStoreJob: Job? = null
    private var wbSavedVersion = -1
    private var wbStoredVersion = -1
    private var wbLastStore = 0L
    private lateinit var railBoard: RailButton

    /** Display rotations / size changes reach the application even while this activity is in the background. */
    private val displayCallbacks = object : ComponentCallbacks {
        override fun onConfigurationChanged(newConfig: Configuration) {
            updateDisplaySize()
            toolbar?.keepOnScreen()
        }

        @Deprecated("Deprecated in Java")
        override fun onLowMemory() = Unit
    }

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        if (pendingCapture) {
            pendingCapture = false
            launchCapture()
        }
    }

    private val micPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) toggleMic() else showError("Microphone permission is required to speak.")
    }

    private val cameraPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) toggleCamera() else showError("Camera permission is required to show your video.")
    }

    /** Whiteboard: insert a picture or a PDF (pages stack down the board) from the gallery / files. */
    private val boardImagePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        val pdf = contentResolver.getType(uri) == "application/pdf" || uri.toString().lowercase().endsWith(".pdf")
        if (pdf) importPdf(uri) else insertBoardPicture { WbFiles.decodeImage(contentResolver, uri) }
    }

    /** Whiteboard: take a photo (a page of a book, the blackboard) and put it on the board. */
    private var photoUri: Uri? = null
    private val boardPhoto = registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val uri = photoUri ?: return@registerForActivityResult
        if (ok) insertBoardPicture { WbFiles.decodeImage(contentResolver, uri) }
    }

    /** Upload a picture for the class (web whiteboard assets), then place it; a small data URL if the upload fails. */
    private fun insertBoardPicture(load: () -> android.graphics.Bitmap?) {
        val board = wbScreen?.board ?: return
        val c = api
        val cc = code
        lifecycleScope.launch {
            val bmp = withContext(Dispatchers.IO) { load()?.let { board.fitBitmap(it) } }
                ?: return@launch showError("That picture could not be opened.")
            val src = withContext(Dispatchers.IO) { uploadAsset(c, cc, bmp) }
            board.insertImage(bmp, src)
        }
    }

    private fun uploadAsset(c: ClassroomApi?, cc: String, bmp: android.graphics.Bitmap): String? {
        if (c == null) return null
        val out = java.io.ByteArrayOutputStream()
        bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, out)
        var bytes = out.toByteArray()
        if (bytes.size > 1_400_000) {
            out.reset()
            bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 60, out)
            bytes = out.toByteArray()
        }
        return try { c.whiteboardAsset(cc, bytes, "image/jpeg")?.let { "asset:$it" } } catch (_: Exception) { null }
    }

    /** PDF pages as pictures (Android PdfRenderer, at most 40), uploaded and stacked down the long page (web importPdf). */
    private fun importPdf(uri: Uri) {
        val board = wbScreen?.board ?: return
        val c = api ?: return
        val cc = code
        showToast("Adding the PDF pages…")
        lifecycleScope.launch {
            val pages = withContext(Dispatchers.IO) {
                val out = ArrayList<Triple<String, Int, Int>>()
                try {
                    contentResolver.openFileDescriptor(uri, "r")?.use { fd ->
                        android.graphics.pdf.PdfRenderer(fd).use { pdf ->
                            for (i in 0 until minOf(pdf.pageCount, 40)) {
                                pdf.openPage(i).use { page ->
                                    val w = 1600
                                    val h = maxOf(1, (page.height.toFloat() / page.width * w).toInt())
                                    val bmp = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888)
                                    bmp.eraseColor(android.graphics.Color.WHITE)
                                    page.render(bmp, null, null, android.graphics.pdf.PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                    val src = uploadAsset(c, cc, bmp)
                                    if (src != null) {
                                        withContext(Dispatchers.Main) { board.assets[src.removePrefix("asset:")] = bmp }
                                        out.add(Triple(src, w, h))
                                    }
                                }
                            }
                        }
                    }
                } catch (e: Exception) {
                    android.util.Log.w(TAG, "pdf", e)
                }
                out
            }
            if (pages.isEmpty()) return@launch showError("That PDF could not be added.")
            board.insertPages(pages)
            showToast("${pages.size} PDF page${if (pages.size == 1) "" else "s"} added.")
        }
    }

    private val captureLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val data = result.data
        if (result.resultCode != RESULT_OK || data == null) {
            showError("Screen share was cancelled.")
            return@registerForActivityResult
        }
        lifecycleScope.launch { publishScreen(data) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        // targetSdk 35 draws edge to edge on Android 15: keep content clear of
        // the status / navigation bars and display cutouts.
        val insetTypes = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
        ViewCompat.setOnApplyWindowInsetsListener(binding.scroll) { v, insets ->
            val bars = insets.getInsets(insetTypes)
            v.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        // The class screen keeps every edge clear of bars, cutouts (landscape
        // notch on the rail side) and the keyboard (chat input in the panel).
        ViewCompat.setOnApplyWindowInsetsListener(binding.classScreen) { v, insets ->
            val bars = insets.getInsets(insetTypes)
            v.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        installCrashReporter()
        buildClassScreen()
        applyResponsiveLayout()

        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        voiceFocus.on = prefs.getBoolean(KEY_VOICE_FOCUS, true)
        binding.serverInput.setText(prefs.getString(KEY_SERVER, null) ?: ClassroomApi.DEFAULT_SERVER)
        binding.emailInput.setText(prefs.getString(KEY_EMAIL, "") ?: "")

        binding.loginButton.setOnClickListener { login() }
        binding.logoutButton.setOnClickListener { logout() }
        binding.refreshButton.setOnClickListener { loadHome() }
        binding.rejoinButton.setOnClickListener { binding.rejoinButton.tag?.toString()?.let { enterClass(it) } }
        binding.adhocButton.setOnClickListener { startAdHoc() }
        binding.letSpeakButton.setOnClickListener { letFirstHandSpeak() }
        binding.handsBanner.setOnClickListener { openPanel(ClassPanel.Kind.ROSTER) }
        binding.prevPageButton.setOnClickListener { turnVideoPage(-1) }
        binding.nextPageButton.setOnClickListener { turnVideoPage(1) }
        binding.sheetHost.setOnClickListener { closePanel() }
        binding.useHereButton.setOnClickListener { enterClass(code) }
        binding.handoffHomeButton.setOnClickListener { loadHome() }
        binding.gradeSpinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) = pickAdhocGrade()
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
        ShareStopReceiver.onStopRequested = { lifecycleScope.launch { stopScreenShare() } }
        application.registerComponentCallbacks(displayCallbacks)
        updateDisplaySize()
        renderRail()
        if (intent?.getBooleanExtra(EXTRA_STOP_SHARE, false) == true) intent.removeExtra(EXTRA_STOP_SHARE)

        // Resume a saved session (the server may have replaced it meanwhile).
        val savedCookie = CookieVault.open(prefs.getString(KEY_COOKIE, null))
        val savedServer = prefs.getString(KEY_SERVER, null)
        val serverProblem = savedServer?.let { ServerAddress.problem(it) }
        if (savedCookie != null && savedServer != null && serverProblem == null) {
            api = ClassroomApi(savedServer).also {
                it.teacherCookie = savedCookie
                it.onCookieChange = ::persistCookie
            }
            binding.helloText.text = prefs.getString(KEY_NAME, null)?.let { "Signed in as $it" } ?: ""
            loadHome()
        } else {
            if (savedCookie != null) forgetSession()
            showOnly(binding.loginGroup)
            serverProblem?.let { showError(it) }
        }
        // Keep the sliding session alive while the app is open (also in the background while sharing).
        lifecycleScope.launch {
            while (isActive) {
                delay(RENEW_MS)
                renewSession()
            }
        }
    }

    /**
     * The server signs teachers out after 24 h without use; /api/auth/me
     * renews the session. Called every 30 minutes and when the app comes back.
     */
    private fun renewSession() {
        val client = api ?: return
        if (client.teacherCookie == null) return
        val now = System.currentTimeMillis()
        if (now - lastRenew < RENEW_MS) return
        lastRenew = now
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { client.me() }
            } catch (e: SessionEndedException) {
                if (api === client) sessionEnded(e)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                lastRenew = 0L // offline: try again next time
                android.util.Log.w(TAG, "session renewal", e)
            }
        }
    }

    /**
     * Leaving the app during class (not sharing): a small picture-in-picture
     * window keeps the class videos in view (Nov 29). Never while sharing: the
     * window would be in what students see.
     */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (room == null || sharing || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        if (binding.classScreen.visibility != View.VISIBLE) return
        try {
            enterPictureInPictureMode(
                android.app.PictureInPictureParams.Builder().setAspectRatio(android.util.Rational(16, 9)).build(),
            )
        } catch (e: Exception) {
            android.util.Log.w(TAG, "pip", e)
        }
    }

    override fun onPictureInPictureModeChanged(inPip: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(inPip, newConfig)
        // Videos only in the small window.
        val hide = if (inPip) View.GONE else View.VISIBLE
        binding.railScroll.visibility = hide
        binding.classTitle.visibility = hide
        binding.classStatus.visibility = hide
        binding.filmHead.visibility = hide
        if (inPip) {
            binding.handsBanner.visibility = View.GONE
            closePanel()
        } else {
            renderHands()
            applyClassLayout()
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        applyResponsiveLayout()
        updateDisplaySize()
    }

    /** Notification "back to class" while sharing: open the app and pause the share (capture stays granted). */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.getBooleanExtra(EXTRA_STOP_SHARE, false)) {
            intent.removeExtra(EXTRA_STOP_SHARE)
            if (sharing && !sharePaused) lifecycleScope.launch { pauseShare() }
        }
    }

    override fun onStart() {
        super.onStart()
        appVisible = true
        // Back in the app while sharing: pause (students would otherwise see
        // this screen), unless the teacher chose "Open app (keep sharing)".
        if (sharing && !sharePaused && !keepSharingOnReturn) lifecycleScope.launch { pauseShare() }
        keepSharingOnReturn = false
        updateToolbar()
        renderVideos() // resubscribe the shown cameras
        syncVideoPanel()
        pollWake.trySend(Unit) // back to the visible poll cadence now
        renewSession()
    }

    override fun onStop() {
        appVisible = false
        updateToolbar()
        renderVideos() // drops student camera subscriptions while hidden
        syncVideoPanel()
        flushWhiteboardSave()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        getSystemService(NotificationManager::class.java).cancel(Notifications.WAITING_ID)
        if (panelKind == ClassPanel.Kind.CHAT) markChatSeen()
        renderRail()
        if (pendingShareAfterOverlay) {
            // Back from the "Display over other apps" settings page.
            pendingShareAfterOverlay = false
            if (room != null && !sharing) proceedToCapture()
        }
        updateToolbar()
    }

    override fun onDestroy() {
        pollJob?.cancel()
        ShareStopReceiver.onStopRequested = null
        application.unregisterComponentCallbacks(displayCallbacks)
        toolbar?.hide()
        toolbar = null
        releaseLocalVideo(unpublish = false)
        tiles.forEach { it.releaseRenderer() }
        room?.disconnect()
        room = null
        stopService(Intent(this, ClassAudioService::class.java))
        super.onDestroy()
    }

    /**
     * Phones (portrait): one column, full width. Wide windows (tablets,
     * landscape phones, split screen ≥ 720dp): content capped and centred, and
     * in class the controls and chat sit side by side.
     */
    private fun applyResponsiveLayout() {
        val cfg = resources.configuration
        val density = resources.displayMetrics.density
        val widthDp = cfg.screenWidthDp
        val maxDp = when {
            widthDp >= 1000 -> 960
            widthDp >= 600 -> 720
            else -> widthDp
        }
        binding.content.layoutParams = binding.content.layoutParams.apply {
            width = if (widthDp > maxDp) (maxDp * density).toInt() else ViewGroup.LayoutParams.MATCH_PARENT
        }
        applyClassLayout()
        // Short landscape phones: drop the subtitle to keep the controls visible.
        binding.appSubtitle.visibility = if (cfg.screenHeightDp < 480) View.GONE else View.VISIBLE
    }

    // ---- Sign in / classes ------------------------------------------------

    private fun login() {
        val server = binding.serverInput.text.toString().trim()
        val email = binding.emailInput.text.toString().trim()
        val password = binding.passwordInput.text.toString()
        ServerAddress.problem(server)?.let {
            showError(it)
            return
        }
        if (email.isBlank() || password.isBlank()) {
            showError("Enter your email and password.")
            return
        }
        val client = ClassroomApi(server)
        binding.loginButton.isEnabled = false
        clearError()
        lifecycleScope.launch {
            try {
                val me = withContext(Dispatchers.IO) { client.login(email, password) }
                api = client
                client.onCookieChange = ::persistCookie
                val name = me.optString("name", email)
                getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putString(KEY_SERVER, client.base)
                    .putString(KEY_EMAIL, email)
                    .putString(KEY_NAME, name)
                    .putString(KEY_COOKIE, client.teacherCookie?.let(CookieVault::seal))
                    .apply()
                lastRenew = System.currentTimeMillis()
                binding.passwordInput.setText("")
                binding.helloText.text = "Signed in as $name"
                loadHome()
            } catch (e: Exception) {
                showError(e.message ?: "Sign-in failed")
            } finally {
                binding.loginButton.isEnabled = true
            }
        }
    }

    private fun logout() {
        pollJob?.cancel()
        val client = api
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { client?.logout() }
            } catch (_: Exception) {
            }
        }
        forgetSession()
        showOnly(binding.loginGroup)
    }

    private fun persistCookie(cookie: String?) {
        val e = getSharedPreferences(PREFS, MODE_PRIVATE).edit()
        if (cookie == null) e.remove(KEY_COOKIE) else e.putString(KEY_COOKIE, CookieVault.seal(cookie))
        e.apply()
    }

    private fun forgetSession() {
        api?.teacherCookie = null
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_COOKIE).apply()
    }

    /** The server ended this device's session (another sign-in, admin, expiry). */
    private fun sessionEnded(e: SessionEndedException) {
        lifecycleScope.launch {
            disconnectRoom()
            forgetSession()
            showOnly(binding.loginGroup)
            showError(e.message ?: "Signed out")
        }
    }

    private fun loadHome() {
        val client = api ?: return showOnly(binding.loginGroup)
        pollJob?.cancel()
        showOnly(binding.homeGroup)
        binding.todayList.removeAllViews()
        binding.todayList.addView(note("Loading…"))
        lifecycleScope.launch {
            try {
                val s = withContext(Dispatchers.IO) { client.schedule() }
                renderHome(s)
                checkForUpdate(client)
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: Exception) {
                binding.todayList.removeAllViews()
                showError(e.message ?: "Could not load your classes")
            }
        }
    }

    private var updateBanner: View? = null
    private var updateCheckedAt = 0L
    private var updateCheckedFor: String? = null

    /** On the home screen, at most every 6 h per server: "update available / required" from the school's server. */
    private fun checkForUpdate(client: ClassroomApi) {
        val now = System.currentTimeMillis()
        if (client.base == updateCheckedFor && now - updateCheckedAt < 6 * 60 * 60 * 1000L) return
        updateCheckedAt = now
        updateCheckedFor = client.base
        lifecycleScope.launch {
            val notice = try {
                val (latest, minimum, url) = withContext(Dispatchers.IO) { client.appUpdate() }
                ClassLogic.updateNotice(BuildConfig.VERSION_NAME, latest, minimum, url)
            } catch (_: Exception) {
                null // an older server without the endpoint, or offline: say nothing
            }
            showUpdate(notice)
        }
    }

    private fun showUpdate(notice: ClassLogic.UpdateNotice?) {
        updateBanner?.let { binding.homeGroup.removeView(it) }
        updateBanner = null
        if (notice == null) return
        val text = if (notice.required) {
            "This app is too old for your school's classroom server. Install version ${notice.latest} to keep teaching."
        } else {
            "Version ${notice.latest} of the teacher app is available."
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = GradientDrawable().apply {
                cornerRadius = dp(12).toFloat()
                setColor(if (notice.required) 0xFF7F1D1D.toInt() else 0xFF1E3A5F.toInt())
            }
            addView(TextView(this@MainActivity).apply {
                this.text = text
                setTextColor(Color.WHITE)
                textSize = 15f
            })
            notice.url?.let { url ->
                addView(MaterialButton(this@MainActivity).apply {
                    this.text = if (notice.required) "Download the update" else "Download"
                    setOnClickListener {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                        } catch (_: Exception) {
                            showError("Open $url in a browser to download the update.")
                        }
                    }
                })
            }
        }
        binding.homeGroup.addView(card, 1, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(12) })
        updateBanner = card
    }

    private fun renderHome(s: Schedule) {
        if (s.activeCode != null) {
            binding.activeCard.visibility = View.VISIBLE
            binding.activeText.text = "Live now: ${s.activeLabel?.ifBlank { null } ?: "your class"} (${s.activeCode})"
            binding.rejoinButton.tag = s.activeCode
        } else {
            binding.activeCard.visibility = View.GONE
        }
        binding.todayList.removeAllViews()
        if (s.today.isEmpty()) binding.todayList.addView(note("No timetabled classes today."))
        for (c in s.today) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = android.view.Gravity.CENTER_VERTICAL
            }
            row.addView(note("${c.timeLabel}  ${c.subject} · ${c.audience}").apply {
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            if (c.canStart || c.live) {
                row.addView(Button(this).apply {
                    text = if (c.live) "Rejoin" else "Start"
                    setOnClickListener { startScheduled(c, this) }
                })
            }
            binding.todayList.addView(row)
        }
        grades = s.grades
        val hasGrades = grades.isNotEmpty()
        binding.adhocCard.visibility = if (hasGrades) View.VISIBLE else View.GONE
        binding.noGradesText.visibility = if (hasGrades) View.GONE else View.VISIBLE
        // Web ad-hoc form (Nov 25): grade first, then any mix of the campuses
        // assigned for it, then the divisions offered in every chosen campus.
        adhocGradeList = ClassLogic.adhocGrades(grades)
        binding.gradeSpinner.adapter = spinnerAdapter(adhocGradeList.map { "Grade ${it.second}" })
        pickAdhocGrade()
        Reminders.schedule(this, s.upcoming)
    }

    private var adhocGradeList: List<Pair<String, String>> = emptyList()
    private val adhoc = AdhocState()

    private class AdhocState {
        var grade = ""
        var campuses = mutableListOf<String>()
        var divisions = mutableListOf<String>()
        var all = false
    }

    private fun pickAdhocGrade() {
        val g = adhocGradeList.getOrNull(binding.gradeSpinner.selectedItemPosition)?.first ?: ""
        if (g != adhoc.grade) {
            adhoc.grade = g
            adhoc.campuses.clear()
            adhoc.divisions.clear()
            adhoc.all = false
        }
        renderAdhoc()
    }

    private fun check(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) =
        android.widget.CheckBox(this).apply {
            text = label
            isChecked = checked
            isEnabled = enabled
            setTextColor(0xFFE2E8F0.toInt())
            minHeight = dp(44)
            setOnCheckedChangeListener { _, on -> onChange(on) }
        }

    private fun renderAdhoc() {
        val campuses = ClassLogic.adhocCampuses(grades, adhoc.grade)
        adhoc.campuses.retainAll(campuses.toSet())
        // One campus for this grade: pick it. Several: the teacher ticks them.
        if (adhoc.campuses.isEmpty() && campuses.size == 1) adhoc.campuses.add(campuses[0])
        binding.campusChecks.removeAllViews()
        if (campuses.size > 1) {
            binding.campusChecks.addView(note("Campuses"))
            for (c in campuses) {
                binding.campusChecks.addView(check(c, c in adhoc.campuses) { on ->
                    if (on) adhoc.campuses.add(c) else adhoc.campuses.remove(c)
                    renderAdhoc()
                })
            }
        }
        val (divs, whole) = ClassLogic.adhocDivisions(grades, adhoc.grade, adhoc.campuses)
        adhoc.divisions.retainAll(divs.map { it.first }.toSet())
        if (!whole) adhoc.all = false
        if (adhoc.divisions.isEmpty() && !adhoc.all) divs.firstOrNull()?.let { adhoc.divisions.add(it.first) }
        binding.divisionChecks.removeAllViews()
        binding.divisionChecks.addView(note(if (adhoc.campuses.isEmpty()) "Divisions (choose a campus first)" else "Divisions"))
        for ((name, label) in divs) {
            binding.divisionChecks.addView(check("${adhoc.grade}-$label", name in adhoc.divisions, enabled = !adhoc.all) { on ->
                if (on) adhoc.divisions.add(name) else adhoc.divisions.remove(name)
            })
        }
        if (whole) {
            binding.divisionChecks.addView(check("All divisions of grade ${adhoc.grade}", adhoc.all) { on ->
                adhoc.all = on
                renderAdhoc()
            })
        }
    }

    private fun spinnerAdapter(items: List<String>) =
        ArrayAdapter(this, R.layout.spinner_item, items).apply { setDropDownViewResource(R.layout.spinner_dropdown_item) }


    private fun startScheduled(c: ClassChoice, button: Button) {
        val client = api ?: return
        button.isEnabled = false
        lifecycleScope.launch {
            try {
                val res = withContext(Dispatchers.IO) { client.startScheduled(c.key) }
                enterClass(res.optString("code"), "${c.subject} · ${c.audience}")
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: Exception) {
                showError(e.message ?: "Could not start the class")
            } finally {
                button.isEnabled = true
            }
        }
    }

    private fun startAdHoc() {
        val client = api ?: return
        val problem = ClassLogic.adhocProblem(adhoc.campuses, adhoc.grade, adhoc.all, adhoc.divisions)
        if (problem != null) return showError(problem)
        val subject = binding.subjectInput.text.toString().trim()
        binding.adhocButton.isEnabled = false
        clearError()
        lifecycleScope.launch {
            try {
                val res = withContext(Dispatchers.IO) { client.startAdHoc(adhoc.campuses.toList(), adhoc.grade, adhoc.divisions.toList(), adhoc.all, subject) }
                enterClass(res.optString("code"), res.optString("name"))
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: Exception) {
                showError(e.message ?: "Could not start the class")
            } finally {
                binding.adhocButton.isEnabled = true
            }
        }
    }

    // ---- In class ---------------------------------------------------------

    private fun enterClass(roomCode: String, label: String = classLabel) {
        val client = api ?: return
        if (roomCode.isBlank()) return showError("The server did not return a class code")
        pollJob?.cancel()
        code = roomCode.uppercase()
        classLabel = label
        showOnly(binding.classScreen)
        binding.classTitle.text = if (label.isNotBlank()) "$label · $code" else "Class $code"
        binding.classStatus.text = "Connecting…"
        students = emptyList()
        visibleIdentities = emptyList()
        speakingId = null
        videoPage = null
        chatMessages = emptyList()
        chatSince = null
        chatQuestion = null
        videoPanelSent = null
        spotlightId = null
        spotlightName = null
        micQueue = emptyList()
        drawAllowed.clear()
        renderRail()
        renderVideos()
        lifecycleScope.launch {
            try {
                disconnectRoom()
                val info = withContext(Dispatchers.IO) { client.token(code) }
                val url = info.optString("url")
                val token = info.optString("token")
                if (url.isBlank() || token.isBlank()) throw ApiException("The server did not return a media address.")
                mediaProfile = Media.parseProfile(info.opt("mediaProfile"))
                val connected = LiveKit.create(
                    applicationContext,
                    overrides = LiveKitOverrides(
                        audioOptions = AudioOptions(audioProcessorOptions = AudioProcessorOptions(capturePostProcessor = voiceFocus)),
                    ),
                )
                room = connected
                leaving = false
                listen(connected)
                connected.connect(url, token)
                binding.classStatus.text = "In class · students join muted"
                renderRail()
                renderVideos()
                updateToolbar()
                // The class home shows you + 5 students: the server samples as
                // many cameras as are on screen (web studentCapForSlots).
                launch(Dispatchers.IO) {
                    try {
                        client.setVideoCap(code, ClassLogic.HOME_STUDENT_TILES)
                    } catch (e: Exception) {
                        android.util.Log.w(TAG, "video cap", e)
                    }
                }
                if (needsNotificationPermission()) notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                syncVideoPanel()
                startPolling()
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                binding.classStatus.text = "Not connected"
                if ((e as? ApiException)?.status == 410) {
                    showError("This class has ended.")
                    loadHome()
                } else {
                    showError(e.message ?: "Could not join the class")
                }
            }
        }
    }

    private fun listen(connected: Room) {
        roomJob?.cancel()
        roomJob = lifecycleScope.launch {
            connected.events.collect { event ->
                if (connected !== room) return@collect
                when (event) {
                    is RoomEvent.Disconnected -> onDisconnected(event.reason)
                    is RoomEvent.ActiveSpeakersChanged -> onSpeakers(event.speakers)
                    is RoomEvent.TrackPublished, is RoomEvent.TrackUnpublished,
                    is RoomEvent.TrackSubscribed, is RoomEvent.TrackUnsubscribed,
                    is RoomEvent.TrackMuted, is RoomEvent.TrackUnmuted,
                    is RoomEvent.ParticipantDisconnected,
                    -> renderVideos()
                    is RoomEvent.ParticipantConnected -> {
                        renderVideos()
                        // Late joiner: send the open whiteboard straight away.
                        event.participant.identity?.value?.let { id -> wbHost?.sendSnapshot(listOf(id)) }
                    }
                    is RoomEvent.Reconnecting -> {
                        binding.classStatus.text = "Reconnecting…"
                        showToast("Reconnecting…")
                    }
                    is RoomEvent.Reconnected -> {
                        binding.classStatus.text = if (sharing && !sharePaused) "Sharing this device's screen with the class" else "In class · students join muted"
                        wbHost?.sendSnapshot()
                        pollWake.trySend(Unit)
                    }
                    is RoomEvent.DataReceived -> onData(event.participant?.identity?.value, event.topic, event.data)
                    else -> Unit
                }
            }
        }
    }

    private fun onDisconnected(reason: DisconnectReason?) {
        if (leaving || reason == DisconnectReason.CLIENT_INITIATED) return
        lifecycleScope.launch {
            room = null
            sharing = false
            releaseLocalVideo(unpublish = false)
            setMic(false)
            pollJob?.cancel()
            renderRail()
            updateToolbar()
            when (reason) {
                // Same account opened the class elsewhere (web tab / other phone).
                DisconnectReason.DUPLICATE_IDENTITY -> showHandoff(
                    "Class continued on another device",
                    "This class was opened with your account on another device or tab, so this one was disconnected. The class itself carries on there.",
                )
                DisconnectReason.ROOM_DELETED, DisconnectReason.ROOM_CLOSED -> {
                    showError("The class has ended.")
                    loadHome()
                }
                else -> {
                    // Removed by the server: a newer sign-in replaces this
                    // session, or the class ended. Ask the server which.
                    try {
                        val state = withContext(Dispatchers.IO) { api?.state(code) }
                        if (state == null || state.optBoolean("ended") || state.optString("status") == "ENDED") {
                            showError("The class has ended.")
                            loadHome()
                        } else {
                            showHandoff("Disconnected from the class", "The connection to the class was lost.")
                        }
                    } catch (e: SessionEndedException) {
                        sessionEnded(e)
                    } catch (e: Exception) {
                        if ((e as? ApiException)?.status == 410) {
                            showError("The class has ended.")
                            loadHome()
                        } else {
                            showHandoff("Disconnected from the class", e.message ?: "The connection to the class was lost.")
                        }
                    }
                }
            }
        }
    }

    /**
     * The SFU link can drop without a Disconnected event reaching us while the
     * SDK retries (slow device, network change). Show it, and after a lasting
     * DISCONNECTED state rejoin with a fresh token.
     */
    private var disconnectedPolls = 0

    private fun renderConnection() {
        val r = room ?: return
        when (r.state) {
            Room.State.CONNECTED -> {
                disconnectedPolls = 0
                if (binding.classStatus.text.startsWith("Reconnecting")) {
                    binding.classStatus.text = if (sharing) "Sharing this device's screen with the class" else "In class · students join muted"
                }
            }
            Room.State.RECONNECTING, Room.State.CONNECTING -> binding.classStatus.text = "Reconnecting to the class…"
            Room.State.DISCONNECTED -> {
                binding.classStatus.text = "Reconnecting to the class…"
                if (++disconnectedPolls >= 3) {
                    disconnectedPolls = 0
                    enterClass(code)
                }
            }
        }
    }

    private fun isConnected(): Boolean {
        if (room?.state == Room.State.CONNECTED) return true
        showError("Not connected to the class yet. Wait a moment and try again.")
        return false
    }

    private fun showHandoff(title: String, text: String) {
        showOnly(binding.handoffGroup)
        binding.handoffTitle.text = title
        binding.handoffText.text = text
    }

    private fun requestScreenShare() {
        if (room == null) return showError("Join the class before sharing.")
        if (!isConnected()) return
        if (needsNotificationPermission()) {
            pendingCapture = true
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        proceedToCapture()
    }

    /** Offers the floating toolbar once per run before the first share, then starts the capture consent. */
    /**
     * Do Not Disturb while sharing (Nov 29): calls and other apps'
     * notifications stay off the shared screen. Android asks the teacher once
     * for "Do Not Disturb access"; until then sharing works as before.
     */
    private var savedInterruptionFilter: Int? = null

    private fun quietNotifications(on: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        if (!nm.isNotificationPolicyAccessGranted) return
        try {
            if (on) {
                if (savedInterruptionFilter == null) savedInterruptionFilter = nm.currentInterruptionFilter
                nm.setInterruptionFilter(NotificationManager.INTERRUPTION_FILTER_ALARMS)
            } else {
                savedInterruptionFilter?.let { nm.setInterruptionFilter(it) }
                savedInterruptionFilter = null
            }
        } catch (e: Exception) {
            android.util.Log.w(TAG, "do not disturb", e)
        }
    }

    private fun askQuietOnce(then: () -> Unit) {
        val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.isNotificationPolicyAccessGranted || prefs.getBoolean(KEY_DND_ASKED, false)) return then()
        prefs.edit().putBoolean(KEY_DND_ASKED, true).apply()
        AlertDialog.Builder(this)
            .setTitle("Silence notifications while you share?")
            .setMessage("Calls and other apps' pop-ups would be seen by the class. Allow \"Do Not Disturb access\" for Classroom Teacher and the app turns Do Not Disturb on while you share, and back off after.")
            .setPositiveButton("Open setting") { _, _ ->
                try {
                    startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
                } catch (_: Exception) {
                    then()
                }
            }
            .setNegativeButton("Not now") { _, _ -> then() }
            .setOnCancelListener { then() }
            .show()
    }

    private fun proceedToCapture() {
        if (!getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean(KEY_DND_ASKED, false)) return askQuietOnce { proceedToCapture() }
        if (toolbarWanted && !Settings.canDrawOverlays(this) && !overlayExplained) {
            overlayExplained = true
            AlertDialog.Builder(this)
                .setTitle("Show class controls over other apps?")
                .setMessage(
                    "When you share, this app steps aside and leaves a small floating bubble on screen. It lights up " +
                        "for students waiting, raised hands and new messages. Tap it to stop sharing and come straight back " +
                        "to the class (long-press for more).\n\n" +
                        "Android needs the \"Display over other apps\" permission for this. The bubble is blacked out " +
                        "of what students see.\n\nWithout it, sharing still works: tap the \"Screen share\" notification " +
                        "to stop and come back.",
                )
                .setPositiveButton("Allow") { _, _ ->
                    pendingShareAfterOverlay = true
                    openOverlaySettings()
                }
                .setNegativeButton("Not now") { _, _ -> launchCapture() }
                .setOnCancelListener { launchCapture() }
                .show()
            return
        }
        launchCapture()
    }

    private fun openOverlaySettings() {
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        } catch (e: Exception) {
            pendingShareAfterOverlay = false
            showError("Could not open the \"Display over other apps\" setting on this device.")
        }
    }

    private fun needsNotificationPermission(): Boolean =
        Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED

    private fun launchCapture() {
        val manager = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        // Android 14+: the teacher may share one app only (notifications and
        // other apps stay out of the picture) or the entire screen.
        val intent = if (Build.VERSION.SDK_INT >= 34) {
            manager.createScreenCaptureIntent(android.media.projection.MediaProjectionConfig.createConfigForUserChoice())
        } else {
            manager.createScreenCaptureIntent()
        }
        captureLauncher.launch(intent)
    }

    /**
     * The consent result is used exactly once (Android 14+ rejects reuse).
     * Same steps as LiveKit's setScreenShareEnabled (mediaProjection
     * foreground service first, then capture, then publish), done by hand so
     * every frame passes through [maskProcessor], which blacks out the
     * floating toolbar before encoding. The capture keeps the display's aspect
     * ratio (long side ≤ 1920) so toolbar coordinates map 1:1.
     */
    private suspend fun publishScreen(data: Intent) {
        val connected = room ?: return
        clearError()
        var track: LocalScreencastVideoTrack? = null
        try {
            updateDisplaySize()
            val (dw, dh) = maskProcessor.displaySize
            val (cw, ch) = MaskMath.captureSize(dw, dh)
            val preset = Media.share(mediaProfile)
            track = connected.localParticipant.createScreencastTrack(
                "screen",
                data,
                LocalVideoTrackOptions(true, null, CameraPosition.FRONT, VideoCaptureParameter(cw, ch, preset.fps, true)),
                maskProcessor,
            ) { lifecycleScope.launch { onShareStoppedBySystem() } }
            track.startForegroundService(Notifications.SHARE_ID, Notifications.screenShare(this))
            maskProcessor.paused = false
            maskProcessor.resetSecureCheck()
            track.startCapture()
            // Top layer 2 Mbps / 15 fps (low profile: 1 Mbps / 10 fps), plus a
            // 720p layer so phones / weak links get a readable share (web screenShareSimulcastFor).
            val low = Realtime.shareLowLayer(cw, ch)
            val ok = connected.localParticipant.publishVideoTrack(
                track,
                VideoTrackPublishOptions(
                    name = "screen",
                    videoEncoding = VideoEncoding(preset.maxBitrate, preset.fps),
                    simulcast = low != null,
                    source = Track.Source.SCREEN_SHARE,
                    simulcastLayers = if (low != null) {
                        listOf(
                            CustomVideoPreset(
                                VideoCaptureParameter(low.first, low.second, preset.lowLayerFps, true),
                                VideoEncoding(preset.lowLayerBitrate, preset.lowLayerFps),
                            ),
                        )
                    } else {
                        emptyList()
                    },
                ),
            )
            if (!ok) throw ApiException("Screen share did not start (state: ${connected.state.name.lowercase()})")
            screenTrack = track
            sharing = true
            sharePaused = false
            startSnapshots()
            quietNotifications(true)
            renderRail()
            updateToolbar()
            binding.classStatus.text = "Sharing this device's screen with the class"
            // Step aside so the teacher lands on what they want to show; the
            // bubble (or the notification) brings them back and stops the share.
            val bubble = toolbarWanted && Settings.canDrawOverlays(this)
            if (!bubble) {
                showError(
                    if (!Settings.canDrawOverlays(this)) "Sharing. The floating bubble needs the \"Display over other apps\" permission, so to come back tap the \"Sharing your screen\" notification: it stops the share and opens the class."
                    else "Sharing. To come back, tap the \"Sharing your screen\" notification: it stops the share and opens the class.",
                )
            }
            // Give the teacher time to read the hint when there is no bubble.
            delay(if (bubble) 350 else 3000)
            if (sharing) moveTaskToBack(true)
            startInk()
            withContext(Dispatchers.IO) { api?.stage(code, "screen", desktopInk = false) }
        } catch (e: SessionEndedException) {
            sessionEnded(e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (screenTrack == null && track != null) disposeScreenTrack(track, connected, unpublish = true)
            sharing = false
            renderRail()
            updateToolbar()
            showError(e.message ?: "Could not share the screen")
        }
    }

    private fun disposeScreenTrack(track: LocalScreencastVideoTrack, r: Room?, unpublish: Boolean) {
        if (unpublish) {
            try {
                r?.localParticipant?.unpublishTrack(track, true)
            } catch (e: Exception) {
                android.util.Log.w(TAG, "unpublish screen", e)
            }
        }
        try { track.stopCapture() } catch (_: Exception) {}
        try { track.stop() } catch (_: Exception) {}
        try { track.dispose() } catch (_: Exception) {}
    }

    /** The user stopped the capture from the system UI (status-bar chip / cast tile). */
    private suspend fun onShareStoppedBySystem() {
        if (!sharing) return
        stopScreenShare()
    }

    private suspend fun stopScreenShare() {
        clearError()
        screenTrack?.let {
            screenTrack = null
            disposeScreenTrack(it, room, unpublish = true)
        }
        maskProcessor.paused = false
        stopInk()
        setPhoneSound(false)
        stopSnapshots()
        quietNotifications(false)
        val was = sharing
        sharing = false
        sharePaused = false
        renderRail()
        updateToolbar()
        if (room != null) binding.classStatus.text = "Screen share stopped"
        if (was) {
            try {
                withContext(Dispatchers.IO) { api?.stage(code, "idle") }
            } catch (_: Exception) {
            }
        }
    }

    private fun ensureMicThenToggle() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            micPermission.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        toggleMic()
    }

    private fun toggleMic() {
        val connected = room ?: return
        if (!isConnected()) return
        val next = !micOn
        lifecycleScope.launch {
            try {
                setMicPublished(connected, next)
                setMic(next)
            } catch (e: Exception) {
                showError(e.message ?: "Could not change the microphone")
            }
        }
    }

    /** The published microphone (kept so phone sound can be mixed into it while sharing). */
    private var micTrack: io.livekit.android.room.track.LocalAudioTrack? = null
    /** Phone sound while sharing (Android 10+): mixed into the microphone stream. */
    private var shareAudio: io.livekit.android.audio.ScreenAudioCapturer? = null

    /**
     * Lip sync (web, Nov 29): the microphone and the camera publish under one
     * stream name, so students' browsers play them as one synchronised pair
     * (server LiveKit `room.sync_streams: true`). Published by hand because
     * setMicrophoneEnabled has no stream option.
     */
    private suspend fun setMicPublished(r: Room, on: Boolean) {
        val lp = r.localParticipant
        if (on) {
            val existing = micTrack
            if (existing != null) {
                (lp.getTrackPublication(Track.Source.MICROPHONE) as? LocalTrackPublication)?.muted = false
                existing.enabled = true
                return
            }
            val track = lp.createAudioTrack("microphone")
            track.enabled = true
            val ok = lp.publishAudioTrack(
                track,
                io.livekit.android.room.participant.AudioTrackPublishOptions(
                    name = "microphone",
                    source = Track.Source.MICROPHONE,
                    stream = AV_STREAM,
                ),
            )
            if (!ok) {
                track.stop()
                throw ApiException("The microphone did not start")
            }
            micTrack = track
            shareAudio?.let { track.setAudioBufferCallback(it) }
        } else {
            val track = micTrack ?: return
            micTrack = null
            try {
                lp.unpublishTrack(track, true)
            } catch (e: Exception) {
                android.util.Log.w(TAG, "unpublish mic", e)
            }
            try { track.stop() } catch (_: Exception) {}
        }
    }

    /** Long-press on the mic: voice focus on or off for this phone (saved). */
    private fun toggleVoiceFocus() {
        voiceFocus.on = !voiceFocus.on
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(KEY_VOICE_FOCUS, voiceFocus.on).apply()
        showToast(
            if (voiceFocus.on) "Voice focus on: voices and sounds well below yours are turned down between your sentences."
            else "Voice focus off: the phone's own noise suppression only.",
        )
        renderRail()
    }

    private fun setMic(on: Boolean) {
        micOn = on
        if (!on && room == null) micTrack = null
        updateMediaService()
        renderRail()
        renderToolbar()
    }

    /** One foreground service (types microphone | camera) keeps whatever is on running in the background. */
    private fun updateMediaService() {
        val svc = Intent(this, ClassAudioService::class.java)
            .putExtra(ClassAudioService.EXTRA_MIC, micOn)
            .putExtra(ClassAudioService.EXTRA_CAMERA, cameraOn)
        if (micOn || cameraOn) {
            try {
                ContextCompat.startForegroundService(this, svc)
            } catch (e: Exception) {
                android.util.Log.w(TAG, "media service", e)
            }
        } else {
            stopService(svc)
        }
    }

    // ---- Camera -----------------------------------------------------------

    private fun hasPermission(p: String) = ContextCompat.checkSelfPermission(this, p) == PackageManager.PERMISSION_GRANTED

    private fun ensureCameraThenToggle() {
        if (!cameraOn && !hasPermission(Manifest.permission.CAMERA)) {
            cameraPermission.launch(Manifest.permission.CAMERA)
            return
        }
        toggleCamera()
    }

    private fun toggleCamera() {
        lifecycleScope.launch { if (cameraOn) stopCamera() else startCamera() }
    }

    /**
     * Teacher camera, published like the web teacher's (source CAMERA, name
     * "camera", TEACHER_CAMERA): 360p / 15 fps / 300 kbps plus a 180p 90 kbps
     * layer; with the server's low media profile one 180p layer at 120 kbps.
     * Every student receives this stream, so it stays small.
     */
    private suspend fun startCamera() {
        val connected = room ?: return
        if (!isConnected() || cameraTrack != null) return
        railCamera.isEnabled = false
        var track: LocalVideoTrack? = null
        try {
            val preset = if (documentCamera) Media.documentCamera(mediaProfile) else Media.camera(mediaProfile)
            track = connected.localParticipant.createVideoTrack(
                "camera",
                LocalVideoTrackOptions(false, null, cameraPosition, VideoCaptureParameter(preset.width, preset.height, preset.fps, true)),
                null,
            )
            track.startCapture()
            val ok = connected.localParticipant.publishVideoTrack(
                track,
                VideoTrackPublishOptions(
                    name = "camera",
                    videoEncoding = VideoEncoding(preset.maxBitrate, preset.fps),
                    simulcast = preset.layers.isNotEmpty(),
                    source = Track.Source.CAMERA,
                    stream = AV_STREAM,
                    simulcastLayers = preset.layers.map {
                        CustomVideoPreset(VideoCaptureParameter(it.width, it.height, it.fps, true), VideoEncoding(it.maxBitrate, it.fps))
                    },
                ),
            )
            if (!ok) throw ApiException("The camera did not start (state: ${connected.state.name.lowercase()})")
            cameraTrack = track
            cameraOn = true
            renderVideos()
            updateMediaService()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (cameraTrack == null && track != null) disposeCamera(track, connected, unpublish = true)
            showError(e.message ?: "Could not start the camera")
        } finally {
            railCamera.isEnabled = true
            renderCamera()
        }
    }

    private fun stopCamera() {
        val track = cameraTrack
        cameraTrack = null
        cameraOn = false
        renderVideos() // detaches the self tile before the track is disposed
        if (track != null) disposeCamera(track, room, unpublish = true)
        updateMediaService()
        renderCamera()
    }

    private fun disposeCamera(track: LocalVideoTrack, r: Room?, unpublish: Boolean) {
        if (unpublish) {
            try {
                r?.localParticipant?.unpublishTrack(track, true)
            } catch (e: Exception) {
                android.util.Log.w(TAG, "unpublish camera", e)
            }
        }
        try { track.stopCapture() } catch (_: Exception) {}
        try { track.stop() } catch (_: Exception) {}
        try { track.dispose() } catch (_: Exception) {}
    }

    /** Document camera: back camera, sharper picture (long-press the camera button). */
    private var documentCamera = false

    private fun cameraOptions() {
        val items = arrayOf(
            if (cameraPosition == CameraPosition.FRONT) "Use the back camera" else "Use the front camera",
            if (documentCamera) "Document camera off (normal picture)" else "Document camera: back camera, sharper for pages",
        )
        AlertDialog.Builder(this)
            .setTitle("Camera")
            .setItems(items) { _, which ->
                if (which == 0) {
                    if (cameraOn) switchCamera() else cameraPosition = if (cameraPosition == CameraPosition.FRONT) CameraPosition.BACK else CameraPosition.FRONT
                    renderRail()
                    return@setItems
                }
                documentCamera = !documentCamera
                if (documentCamera) cameraPosition = CameraPosition.BACK
                showToast(if (documentCamera) "Document camera on: point the back camera at the page." else "Document camera off.")
                // Republish at the new size.
                if (cameraOn) lifecycleScope.launch {
                    stopCamera()
                    startCamera()
                } else ensureCameraThenToggle()
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun switchCamera() {
        val track = cameraTrack ?: return
        val next = if (cameraPosition == CameraPosition.FRONT) CameraPosition.BACK else CameraPosition.FRONT
        try {
            track.switchCamera(null, next)
            cameraPosition = next
            renderVideos()
        } catch (e: Exception) {
            showError(e.message ?: "Could not switch camera")
        }
    }

    private fun renderCamera() {
        renderRail()
        renderToolbar()
    }

    /** Drops camera and screen tracks (unpublish = false once the room is already gone). */
    private fun releaseLocalVideo(unpublish: Boolean) {
        val r = room
        cameraTrack?.let {
            cameraTrack = null
            if (::tileGrid.isInitialized) renderVideos()
            disposeCamera(it, r, unpublish)
        }
        cameraOn = false
        screenTrack?.let {
            screenTrack = null
            disposeScreenTrack(it, r, unpublish)
        }
        if (::binding.isInitialized) renderCamera()
        updateMediaService()
    }

    // ---- Class screen: rail, video column, panels --------------------------

    private fun buildClassScreen() {
        val rail = binding.rail
        fun add(icon: Int, label: String, gapBefore: Int = 6, onClick: () -> Unit) = RailButton(this).also { b ->
            b.setIcon(icon)
            b.label = label
            b.setOnClickListener { onClick() }
            rail.addView(b, LinearLayout.LayoutParams(dp(52), dp(52)).apply { topMargin = dp(gapBefore) })
        }
        // Same order and icons as the website's class bar: mic, camera, share,
        // whiteboard, chat, roster, Mute all, then one Leave button (Leave
        // class / End class for everyone). Switch camera and the floating
        // bubble are this app's own.
        railMic = add(R.drawable.ui_mic_off, "Turn microphone on", 0) { ensureMicThenToggle() }
        railMic.setOnLongClickListener {
            toggleVoiceFocus()
            true
        }
        railCamera = add(R.drawable.ui_cam_off, "Turn camera on") { ensureCameraThenToggle() }
        railCamera.setOnLongClickListener {
            cameraOptions()
            true
        }
        railSwitch = add(R.drawable.ui_rotate, "Switch camera") { switchCamera() }
        railShare = add(R.drawable.ui_screen, "Share screen", 14) { onShareButton() }
        railBoard = add(R.drawable.ui_board, "Whiteboard") { if (wbHost != null) showWhiteboardView() else openWhiteboard() }
        railChat = add(R.drawable.ui_chat, "Chat", 14) { togglePanel(ClassPanel.Kind.CHAT) }
        railRoster = add(R.drawable.ui_users, "Roster") { togglePanel(ClassPanel.Kind.ROSTER) }
        railMuteAll = add(R.drawable.ui_speaker_off, "Mute all students", 14) { muteStudents(true) }
        railBubble = add(R.drawable.ic_bubble, "Floating bubble") { onOverlayButton() }
        railLeave = add(R.drawable.ui_leave, "Leave or end the class", 14) { leaveMenu() }
        railLeave.setStyle(RailButton.Style.DANGER)

        tileGrid = TileGrid(this)
        repeat(1 + ClassLogic.HOME_STUDENT_TILES) { i ->
            val tile = VideoTile(this)
            if (i > 0) {
                tile.isClickable = true
                tile.setOnClickListener { v -> tileMenu(v as VideoTile) }
                tile.setOnLongClickListener { v -> tileMenu(v as VideoTile); true }
            }
            tiles.add(tile)
            tileGrid.addView(tile)
        }
        binding.videoArea.addView(tileGrid, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    /** Panels sit beside the videos when there is room (landscape / ≥ 720dp wide), else as a bottom sheet. */
    private fun panelOnSide(): Boolean {
        val cfg = resources.configuration
        return cfg.screenWidthDp >= 720 || (cfg.orientation == Configuration.ORIENTATION_LANDSCAPE && cfg.screenWidthDp >= 560)
    }

    /**
     * Portrait: rail on the left, the four tiles as a 2x2 block filling the
     * rest, chat / roster as a bottom sheet. Landscape: rail on the left, the
     * tiles in a row (or 2x2 when tall enough), panels in a right column.
     * Short screens get a tighter rail; tablets get bigger tiles for free.
     */
    private fun applyClassLayout() {
        if (!::tileGrid.isInitialized) return
        val cfg = resources.configuration
        val short = cfg.screenHeightDp < 420
        val size = dp(if (short) 44 else 52)
        for (i in 0 until binding.rail.childCount) {
            val v = binding.rail.getChildAt(i)
            v.layoutParams = (v.layoutParams as LinearLayout.LayoutParams).apply {
                width = size
                height = size
                if (topMargin > 0) topMargin = dp(if (short) 4 else if (topMargin >= dp(14)) 14 else 6)
            }
        }
        binding.classStatus.visibility = if (short) View.GONE else View.VISIBLE
        tileGrid.aspect = if (cfg.orientation == Configuration.ORIENTATION_LANDSCAPE) 16f / 9f else 4f / 3f
        tileGrid.requestLayout()
        binding.sidePanelHost.layoutParams = binding.sidePanelHost.layoutParams.apply {
            width = (minOf(420, maxOf(300, (cfg.screenWidthDp * 0.36f).toInt())) * resources.displayMetrics.density).toInt()
        }
        panelKind?.let { placePanel() }
        wbScreen?.setCompact(windowClass() == WindowClass.COMPACT)
    }

    private fun ensurePanel(): ClassPanel = panel ?: ClassPanel(this, panelListener).also { panel = it }

    private fun togglePanel(kind: ClassPanel.Kind) {
        if (panelKind == kind) closePanel() else openPanel(kind)
    }

    private fun openPanel(kind: ClassPanel.Kind) {
        val p = ensurePanel()
        p.show(kind)
        panelKind = kind
        placePanel()
        if (kind == ClassPanel.Kind.CHAT) {
            p.renderChat(chatText, chatQuestion)
            markChatSeen()
        } else {
            renderRosterPanel()
        }
        renderRail()
    }

    private fun closePanel() {
        val p = panel
        panelKind = null
        if (p != null) (p.parent as? ViewGroup)?.removeView(p)
        if (::binding.isInitialized) {
            binding.sidePanelHost.visibility = View.GONE
            binding.sheetHost.visibility = View.GONE
        }
        if (::railChat.isInitialized) renderRail()
    }

    private fun placePanel() {
        val p = panel ?: return
        (p.parent as? ViewGroup)?.removeView(p)
        if (panelOnSide()) {
            binding.sheetHost.visibility = View.GONE
            binding.sidePanelHost.visibility = View.VISIBLE
            binding.sidePanelHost.addView(p, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        } else {
            binding.sidePanelHost.visibility = View.GONE
            binding.sheetHost.visibility = View.VISIBLE
            val h = (resources.displayMetrics.heightPixels * 0.62f).toInt()
            binding.sheetHost.addView(
                p,
                FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h, android.view.Gravity.BOTTOM).apply {
                    leftMargin = dp(8)
                    rightMargin = dp(8)
                    bottomMargin = dp(8)
                },
            )
        }
    }

    private val panelListener = object : ClassPanel.Listener {
        override fun onClosePanel() = closePanel()
        override fun onSendChat(text: String, to: String?) = sendChat(text, to)
        override fun onMuteAll() = muteStudents(true)
        override fun onRemove(participantId: String) = studentAction("Could not remove the student. Please retry.") {
            it.removeStudent(code, participantId)
            runOnUiThread { showToast("Student removed from the class. They can join again from the school app.") }
        }
        override fun onMuteStudent(participantId: String, muted: Boolean) = studentAction("Could not change the microphone") {
            it.muteOne(code, participantId, muted)
        }
        override fun onPinStudent(participantId: String, pinned: Boolean) = pinStudent(participantId, pinned)
        override fun onLowerHand(participantId: String) = studentAction("Could not lower the hand") { it.lowerHand(code, participantId) }
        override fun onSpotlight(participantId: String?) = studentAction("Could not change the spotlight") { it.spotlight(code, participantId) }
        override fun onDrawAllow(participantId: String) {
            // Students annotate the whiteboard only (server rule, Nov 26).
            if (wbHost == null) return showError("Open the whiteboard to let students annotate")
            studentAction("Could not allow annotating") { it.draw(code, "allow", participantId) }
        }
        override fun onDrawRevoke(participantId: String?) = studentAction("Could not stop annotating") { it.draw(code, "revoke", participantId) }
    }

    private fun renderRosterPanel() {
        val p = panel ?: return
        if (panelKind != ClassPanel.Kind.ROSTER) return
        p.renderRoster(
            ClassPanel.Roster(
                students = students,
                pinsFull = students.count { it.pinned } >= maxVisible,
                spotlightId = spotlightId,
                spotlightName = spotlightName,
                micQueue = micQueue,
                micLive = micLiveIdentities(),
                whiteboardOpen = wbHost != null,
            ),
        )
    }

    /** Run a teacher action against the API, then refresh the class state. */
    private fun studentAction(errorText: String, block: (ClassroomApi) -> Unit) {
        val client = api ?: return
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { block(client) }
                refreshState()
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: Exception) {
                showError(e.message ?: errorText)
            }
        }
    }

    /** LiveKit identities with their microphone on now (roster: allowed vs live). */
    private fun micLiveIdentities(): Set<String> =
        room?.remoteParticipants?.values?.filter { it.isMicrophoneEnabled }?.mapNotNull { it.identity?.value }?.toSet() ?: emptySet()

    /** Next / previous page of student videos (server lib/videoPages). */
    private fun turnVideoPage(delta: Int) = studentAction("Could not change the page of student videos. Please retry.") { it.videoPage(code, delta) }

    /** Raised-hands strip: unmute the first student and lower the hand (web "Let … speak"). */
    private fun letFirstHandSpeak() {
        val first = ClassLogic.sortRoster(students).firstOrNull { it.handRaised } ?: return
        studentAction("Could not give ${first.name} the floor") {
            it.muteOne(code, first.id, false)
            it.lowerHand(code, first.id)
        }
    }

    private fun renderHands() {
        val hands = ClassLogic.sortRoster(students).filter { it.handRaised }
        val first = hands.firstOrNull()
        binding.handsBanner.visibility = if (first != null) View.VISIBLE else View.GONE
        if (first == null) return
        binding.handsText.text = if (hands.size > 1) "\u270B ${first.name} and ${hands.size - 1} more" else "\u270B ${first.name} raised a hand"
        binding.letSpeakButton.text = "Let ${first.name.substringBefore(' ')} speak"
        binding.letSpeakButton.contentDescription = "Unmute ${first.name} and lower the hand"
        binding.handsBanner.contentDescription = "${binding.handsText.text}. Tap to open the roster."
    }

    /** One Leave button (web LeaveEndMenu): Leave class (it keeps running) or End class for everyone. */
    private fun leaveMenu() {
        PopupMenu(this, railLeave).apply {
            menu.add(0, 1, 0, "Leave class")
            menu.add(0, 2, 1, "End class for everyone")
            setOnMenuItemClickListener { item ->
                if (item.itemId == 1) lifecycleScope.launch { leaveClass() } else confirmEnd()
                true
            }
            show()
        }
    }

    private fun pinStudent(participantId: String, pinned: Boolean) {
        if (pinned && students.count { it.pinned } >= maxVisible) {
            showError("All $maxVisible video places are pinned. Unpin someone first.")
            return
        }
        studentAction("Could not change the pin") { it.pinStudent(code, participantId, pinned) }
    }

    private fun tileMenu(tile: VideoTile) {
        val identity = tile.identity ?: return
        val s = students.firstOrNull { it.identity == identity } ?: return
        PopupMenu(this, tile).apply {
            menu.add(0, 1, 0, if (s.pinned) "Unpin ${s.name}" else "Pin ${s.name} (keep in view)")
            menu.add(0, 2, 1, if (s.muted) "Unmute ${s.name}" else "Mute ${s.name}")
            if (s.handRaised) menu.add(0, 3, 2, "Lower hand")
            menu.add(0, 4, 3, if (spotlightId == s.id) "Stop spotlight" else "Spotlight ${s.name}")
            setOnMenuItemClickListener { item ->
                when (item.itemId) {
                    1 -> pinStudent(s.id, !s.pinned)
                    2 -> panelListener.onMuteStudent(s.id, !s.muted)
                    3 -> panelListener.onLowerHand(s.id)
                    4 -> panelListener.onSpotlight(if (spotlightId == s.id) null else s.id)
                }
                true
            }
            show()
        }
    }

    /** Icons and on/off states of the rail; badges for chat and the roster. */
    private fun renderRail() {
        if (!::railShare.isInitialized) return
        val connected = room != null && room?.state == Room.State.CONNECTED
        railShare.setIcon(R.drawable.ui_screen)
        railShare.label = when {
            sharing && sharePaused -> "Share paused. Tap to resume or stop"
            sharing -> "Sharing. Tap to pause or stop"
            else -> "Share screen"
        }
        railShare.setStyle(
            when {
                sharing && sharePaused -> RailButton.Style.OFF_WARN
                sharing -> RailButton.Style.DANGER
                else -> RailButton.Style.NEUTRAL
            },
        )
        railShare.isEnabled = connected || sharing
        railBoard.setStyle(if (wbHost != null) RailButton.Style.ACTIVE else RailButton.Style.NEUTRAL)
        railBoard.label = if (wbHost != null) "Whiteboard open. Tap to show it" else "Open the whiteboard"
        railBoard.isEnabled = connected || wbHost != null
        railMic.setIcon(if (micOn) R.drawable.ui_mic else R.drawable.ui_mic_off)
        railMic.label = (if (micOn) "Microphone on. Tap to mute" else "Microphone off. Tap to speak") +
            if (voiceFocus.on) ". Voice focus on (long-press to turn off)" else ". Long-press for voice focus"
        railMic.setStyle(if (micOn) RailButton.Style.ON else RailButton.Style.OFF_WARN)
        railMic.isEnabled = connected
        railCamera.setIcon(if (cameraOn) R.drawable.ui_cam else R.drawable.ui_cam_off)
        railCamera.label = if (cameraOn) "Camera on. Tap to turn off" else "Camera off. Tap to turn on"
        railCamera.setStyle(if (cameraOn) RailButton.Style.ON else RailButton.Style.OFF_WARN)
        railCamera.isEnabled = connected
        railSwitch.label = if (cameraPosition == CameraPosition.FRONT) "Switch to back camera" else "Switch to front camera"
        railSwitch.isEnabled = cameraOn
        railChat.setStyle(if (panelKind == ClassPanel.Kind.CHAT) RailButton.Style.ACTIVE else RailButton.Style.NEUTRAL)
        railChat.setBadge(unreadChat, 0xFF3B82F6.toInt())
        railRoster.setStyle(if (panelKind == ClassPanel.Kind.ROSTER) RailButton.Style.ACTIVE else RailButton.Style.NEUTRAL)
        // Raised hands and fullscreen alerts are the roster's badge, like the website.
        railRoster.setBadge(handsRaised + focusAlerts)
        railMuteAll.isEnabled = room != null
        val canOverlay = Settings.canDrawOverlays(this)
        railBubble.label = when {
            !canOverlay -> "Floating bubble: needs permission"
            toolbarWanted -> "Floating bubble on. Tap to turn off"
            else -> "Floating bubble off. Tap to turn on"
        }
        railBubble.setStyle(if (canOverlay && toolbarWanted) RailButton.Style.ACTIVE else RailButton.Style.NEUTRAL)
        railBubble.setBadge(if (canOverlay) 0 else 1, Palette.DANGER)
        renderBoardButtons()
    }

    private fun onSpeakers(speakers: List<Participant>) {
        val local = room?.localParticipant
        speakingId = speakers.firstOrNull { p -> p !== local && p.identity?.value?.startsWith("teacher") == false && p.isMicrophoneEnabled }?.identity?.value
        renderVideos()
    }

    /**
     * Fill the video column: the teacher's own camera, then three students
     * (pinned → speaking → sticky speakers → rotation). Only the shown
     * students' cameras are subscribed, at the low simulcast layer; students
     * never see each other's video (server permissions).
     */
    private fun renderVideos() {
        if (!::tileGrid.isInitialized) return
        val r = room
        val self = tiles[0]
        self.bind(
            r,
            null,
            "You",
            if (cameraOn) cameraTrack else null,
            mirror = cameraPosition == CameraPosition.FRONT,
            emptyText = if (cameraOn) null else "Camera off",
        )
        val byIdentity = HashMap<String, io.livekit.android.room.participant.RemoteParticipant>()
        r?.remoteParticipants?.values?.forEach { p -> p.identity?.value?.let { byIdentity[it] = p } }
        fun cameraPub(id: String) = byIdentity[id]?.getTrackPublication(Track.Source.CAMERA) as? RemoteTrackPublication
        val visibleSet = visibleIdentities.toSet()
        val pool = byIdentity.keys.filter { id ->
            !id.startsWith("teacher") && (visibleSet.isEmpty() || id in visibleSet) && cameraPub(id)?.muted == false
        }
        // Tile order = the server's page order (pins, then this page in roster
        // order). Nothing rotates on the device (web, Nov 29).
        val spot = students.firstOrNull { it.id == spotlightId }?.identity
        val pins = listOfNotNull(spot) + ClassLogic.pinOrder(students).filter { it != spot }
        val names = { id: String -> students.firstOrNull { it.identity == id }?.name ?: id }
        val shown = ClassLogic.pageTiles(pool, pins, videoPage?.order ?: emptyList(), names, ClassLogic.HOME_STUDENT_TILES)
        // Subscribe only to the shown cameras, at the lowest layer.
        for ((id, _) in byIdentity) {
            val pub = cameraPub(id) ?: continue
            // In the background (e.g. sharing another app) receive no student video.
            // Nor while the whiteboard covers the tiles.
            val want = appVisible && wbScreen?.visibility != View.VISIBLE && id in shown
            try {
                if (pub.subscribed != want) pub.setSubscribed(want)
                if (want) pub.setVideoQuality(VideoQuality.LOW)
            } catch (e: Exception) {
                android.util.Log.w(TAG, "subscribe $id", e)
            }
        }
        val studentCount = students.size
        for (i in 1 until tiles.size) {
            val id = shown.getOrNull(i - 1)
            val tile = tiles[i]
            if (id == null) {
                val text = when {
                    studentCount == 0 -> "No students yet"
                    i - 1 < minOf(studentCount, maxVisible) -> "Camera off"
                    else -> ""
                }
                tile.bind(r, null, "", null, emptyText = text)
                continue
            }
            val info = students.firstOrNull { it.identity == id }
            val p = byIdentity[id]
            val chip = when {
                info?.reconnecting == true -> "Reconnecting"
                id == spot -> "Spotlight"
                info?.handRaised == true -> "✋ Hand up"
                info?.focus == "away" -> "Switched away"
                info?.focus == "left" -> "Not fullscreen"
                else -> null
            }
            tile.bind(
                r,
                id,
                info?.name ?: p?.name ?: "Student",
                cameraPub(id)?.track as? VideoTrack,
                pinned = info?.pinned == true,
                speaking = id == speakingId || p?.isSpeaking == true,
                chip = chip,
            )
        }
    }

    // ---- Floating toolbar -------------------------------------------------

    private fun updateDisplaySize() {
        val size = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val b = getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds
            b.width() to b.height()
        } else {
            val p = Point()
            @Suppress("DEPRECATION")
            getSystemService(WindowManager::class.java).defaultDisplay.getRealSize(p)
            p.x to p.y
        }
        maskProcessor.displaySize = size
    }

    private fun onOverlayButton() {
        if (!Settings.canDrawOverlays(this)) {
            AlertDialog.Builder(this)
                .setTitle("Floating class controls")
                .setMessage(
                    "Shows a small button over other apps while you share or teach, with new chat, raised hands and " +
                        "waiting students, and quick controls. It is blacked out of what students see.\n\n" +
                        "Turn on \"Allow display over other apps\" for Classroom Teacher on the next screen.",
                )
                .setPositiveButton("Open setting") { _, _ -> openOverlaySettings() }
                .setNegativeButton("Cancel", null)
                .show()
            return
        }
        toolbarWanted = !toolbarWanted
        renderRail()
        showError(if (toolbarWanted) "Floating bubble on: shown while you share or use other apps." else "Floating bubble off.")
        updateToolbar()
    }

    private val toolbarListener = object : FloatingToolbar.Listener {
        override fun onBubbleTap() {
            // Back to the class; a running share pauses in onStart (the
            // capture stays granted, so resuming needs no new prompt).
            openAppWith(null)
        }

        override fun onToggleMic() {
            if (!hasPermission(Manifest.permission.RECORD_AUDIO)) return openAppWith("Allow the microphone here first.")
            toggleMic()
        }

        override fun onOpenApp() {
            keepSharingOnReturn = sharing && !sharePaused
            openAppWith(null)
        }

        override fun onStopShare() {
            lifecycleScope.launch { stopScreenShare() }
        }

        override fun onMaskToggle(on: Boolean) {
            maskProcessor.enabled = on
            renderToolbar()
        }

        override fun onAnnotate(on: Boolean) = setAnnotating(on)

        override fun onAnnotateTool(highlighter: Boolean) {
            val a = annotate ?: return
            a.tool = if (highlighter) AnnotateOverlay.Tool.HIGHLIGHTER else AnnotateOverlay.Tool.PEN
            a.setDrawing(true)
            renderToolbar()
        }

        override fun onAnnotateColor() {
            val a = annotate ?: return
            a.color = AnnotateOverlay.nextColor(a.color)
            renderToolbar()
        }

        override fun onAnnotateUndo() {
            annotate?.undo()
        }

        override fun onAnnotateClear() {
            annotate?.clear()
        }

        override fun onAnnotateMode(drawing: Boolean) {
            annotate?.setDrawing(drawing)
            renderToolbar()
        }

        override fun onPhoneSound(on: Boolean) = setPhoneSound(on)

        override fun onRectChanged(rect: IntRect?) {
            updateDisplaySize()
            maskProcessor.maskRect = rect
        }
    }

    private fun openAppWith(message: String?) {
        message?.let { showError(it) }
        try {
            startActivity(
                Intent(this, MainActivity::class.java).addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP,
                ),
            )
        } catch (e: Exception) {
            android.util.Log.w(TAG, "open app", e)
        }
    }

    /** Shown while sharing, or in class while the app is in the background; gone otherwise. */
    private fun updateToolbar() {
        val inClass = room != null
        val want = toolbarWanted && Settings.canDrawOverlays(this) && inClass && ((sharing && !sharePaused) || !appVisible)
        if (!want) {
            toolbar?.hide()
            maskProcessor.maskRect = null
            return
        }
        val bar = toolbar ?: FloatingToolbar(
            ContextThemeWrapper(applicationContext, R.style.Theme_ClassroomTeacher),
            toolbarListener,
        ).also { toolbar = it }
        if (!bar.isShowing) bar.show()
        renderToolbar()
    }

    private fun renderToolbar() {
        val bar = toolbar ?: return
        if (!bar.isShowing) return
        bar.render(
            ToolbarState(
                sharing = sharing && !sharePaused,
                micOn = micOn,
                hands = handsRaised,
                unreadChat = unreadChat,
                focusAlerts = focusAlerts,
                maskOn = maskProcessor.enabled,
                annotating = annotating && annotate?.shown == true,
                annotateDrawing = annotate?.drawing ?: true,
                annotateHighlighter = annotate?.tool == AnnotateOverlay.Tool.HIGHLIGHTER,
                annotateColor = annotate?.color ?: AnnotateOverlay.COLORS[0],
                annotateCanUndo = annotate?.canUndo == true,
                phoneSound = if (Build.VERSION.SDK_INT >= 29) shareAudio != null else null,
            ),
        )
    }

    private fun markChatSeen() {
        lastSeenChatId = chatIds.lastOrNull()
        unreadChat = 0
        renderToolbar()
        if (::railChat.isInitialized) renderRail()
    }

    private fun muteStudents(muted: Boolean) {
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { api?.muteAll(code, muted) }
                binding.classStatus.text = if (muted) "Students muted" else "Students may unmute"
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: Exception) {
                showError(e.message ?: "Could not change student microphones")
            }
        }
    }

    /** [to] = a student's participant id (private reply), null = everyone. */
    private fun sendChat(text: String, to: String? = null) {
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { api?.sendMessage(code, text, to) }
                refreshChat()
                markChatSeen()
            } catch (e: SessionEndedException) {
                sessionEnded(e)
            } catch (e: Exception) {
                showError(e.message ?: "Could not send")
            }
        }
    }

    private fun confirmEnd() {
        AlertDialog.Builder(this)
            .setTitle("End class for everyone?")
            .setMessage("Students are disconnected and the class closes. To step out but keep the class running, use Leave.")
            .setPositiveButton("End class") { _, _ -> lifecycleScope.launch { endClass() } }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private suspend fun endClass() {
        try {
            if (sharing) stopScreenShare()
            closeWhiteboard(clearSave = true)
            withContext(Dispatchers.IO) { api?.end(code) }
        } catch (e: SessionEndedException) {
            return sessionEnded(e)
        } catch (e: Exception) {
            showError(e.message ?: "Could not end class")
        }
        disconnectRoom()
        loadHome()
    }

    private suspend fun leaveClass() {
        try {
            if (sharing) stopScreenShare()
            saveWhiteboardLocal() // the board stays on for the class; reopened from this copy on rejoin
            withContext(Dispatchers.IO) { api?.leave(code) }
        } catch (_: Exception) {
        }
        disconnectRoom()
        loadHome()
    }

    private suspend fun disconnectRoom() {
        pollJob?.cancel()
        val r = room ?: return
        leaving = true
        releaseLocalVideo(unpublish = true)
        room = null
        roomJob?.cancel()
        try {
            r.disconnect()
        } catch (_: Exception) {
        }
        setMic(false)
        sharing = false
        sharePaused = false
        stopInk()
        closeWhiteboardView()
        wbHost = null
        wbSaveJob?.cancel()
        wbStoreJob?.cancel()
        renderRail()
        updateToolbar()
        students = emptyList()
        videoPage = null
        closePanel()
        chatIds = emptyList()
        chatMessages = emptyList()
        chatSince = null
        chatQuestion = null
        lastSeenChatId = null
        unreadChat = 0
    }

    private fun startPolling() {
        pollJob?.cancel()
        pollJob = lifecycleScope.launch {
            var tick = 0
            while (isActive) {
                // While LiveKit is connected the server pushes "state changed" and
                // chat packets, so the HTTP poll is only a safety net.
                val live = room?.state == Room.State.CONNECTED
                try {
                    if (!refreshState()) return@launch
                    renderConnection()
                    if (!live || chatDue || tick % 3 == 0) {
                        chatDue = false
                        refreshChat()
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: SessionEndedException) {
                    sessionEnded(e)
                    return@launch
                } catch (e: Exception) {
                    if ((e as? ApiException)?.status == 410) {
                        disconnectRoom()
                        showError("The class has ended.")
                        loadHome()
                        return@launch
                    }
                    binding.classStatus.text = "Reconnecting to the server…"
                }
                tick++
                // 2 s while pushes cannot arrive (30 s in the background), a 60 s
                // safety net while they can (pushes wake it at once).
                withTimeoutOrNull(Realtime.pollMs(appVisible, fast = !live)) { pollWake.receive() }
            }
        }
    }

    /** @return false when the class ended (UI already moved on). */
    private suspend fun refreshState(): Boolean {
        val state = withContext(Dispatchers.IO) { api?.state(code) } ?: return false
        if (state.optString("status") == "ENDED" || state.optBoolean("ended")) {
            disconnectRoom()
            showError("The class has ended.")
            loadHome()
            return false
        }
        val before = students
        students = ClassLogic.parseStudents(state.optJSONArray("admitted"))
        noteAttention(before, students)
        videoPage = ClassLogic.parseVideoPage(state.optJSONObject("videoPage"))
        renderHands()
        renderPager()
        handsRaised = students.count { it.handRaised }
        focusAlerts = students.count { it.focusAlert }
        maxVisible = state.optInt("maxVisibleVideos", ClassLogic.HOME_STUDENT_TILES).coerceIn(1, 6)
        val spot = state.optJSONObject("spotlight")
        spotlightId = spot?.optString("participantId")?.takeIf { it.isNotBlank() }
        spotlightName = spot?.optString("name")?.takeIf { it.isNotBlank() }
        micQueue = ClassLogic.parseMicQueue(state.optJSONArray("micQueue"))
        val now = System.currentTimeMillis()
        drawAllowed.entries.removeAll { it.value < now }
        wbServerOn = state.optBoolean("whiteboard")
        // The board is on for the class but not open here (app restarted): reopen it from the local copy.
        if (wbServerOn && wbHost == null && !wbClosing) openWhiteboard(fromServerState = true)
        val vis = state.optJSONArray("visibleIdentities") ?: JSONArray()
        visibleIdentities = (0 until vis.length()).map { vis.optString(it) }
        renderToolbar()
        renderRail()
        renderVideos()
        renderRosterPanel()
        return true
    }

    private fun renderPager() {
        val pg = videoPage
        binding.filmTitle.text = if (pg != null && pg.total > 0) "${pg.total} student camera${if (pg.total == 1) "" else "s"} on" else "Class videos"
        val many = pg != null && pg.pages > 1
        for (v in listOf(binding.prevPageButton, binding.pageLabel, binding.nextPageButton)) v.visibility = if (many) View.VISIBLE else View.GONE
        if (pg != null) {
            binding.pageLabel.text = "${pg.page + 1}/${pg.pages}"
            binding.pageLabel.contentDescription = "Student videos, page ${pg.page + 1} of ${pg.pages}"
        }
    }

    /** New raised hands while the app is in the background: a notification (vibrates), like the web tab title. */
    private fun noteAttention(before: List<StudentInfo>, after: List<StudentInfo>) {
        if (appVisible && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        val had = before.filter { it.handRaised }.map { it.id }.toSet()
        val fresh = after.filter { it.handRaised && it.id !in had }
        if (fresh.isEmpty() || before.isEmpty() && after.size > 1) return
        notifyAttention(if (fresh.size == 1) "${fresh[0].name} raised a hand" else "${fresh.size} students raised a hand")
    }

    @SuppressLint("MissingPermission")
    private fun notifyAttention(text: String) {
        if (needsNotificationPermission()) return
        getSystemService(NotificationManager::class.java).notify(Notifications.WAITING_ID, Notifications.waiting(this, text))
    }

    private suspend fun refreshChat() {
        val payload = withContext(Dispatchers.IO) { api?.messages(code, chatSince) } ?: return
        val freshArr = payload.optJSONArray("messages") ?: JSONArray()
        val fresh = (0 until freshArr.length()).mapNotNull { freshArr.optJSONObject(it) }
        // Only newer messages come back (5 s overlap): merge by id, keep the last 500.
        chatMessages = Realtime.mergeById(chatMessages, fresh, { m -> m.optString("id").ifBlank { "${m.optString("createdAt")}:${m.optString("body").hashCode()}" } })
        chatMessages.lastOrNull()?.optString("createdAt")?.takeIf { it.isNotBlank() }?.let { chatSince = it }
        if (fresh.isEmpty() && chatIds.isNotEmpty()) return
        // Private messages are marked ("private, to you" / "You → Ana (private)").
        chatText = chatMessages.joinToString("\n") { ChatLogic.line(it) }
        chatQuestion = ChatLogic.pendingPrivateQuestion(chatMessages)
        panel?.renderChat(chatText, chatQuestion)
        val ids = ArrayList<String>()
        chatMessages.forEachIndexed { i, m ->
            ids.add(m.optString("id").ifBlank { "$i:${m.optString("createdAt")}:${m.optString("body").hashCode()}" })
        }
        val recent = chatMessages.takeLast(4).map { ChatLogic.line(it) }
        chatIds = ids
        recentChat = recent
        if (appVisible && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) && panelKind == ClassPanel.Kind.CHAT) {
            markChatSeen()
        } else {
            val seen = lastSeenChatId
            val idx = if (seen == null) -1 else ids.lastIndexOf(seen)
            val before = unreadChat
            unreadChat = if (idx >= 0) ids.size - 1 - idx else if (seen == null) ids.size else minOf(ids.size, 9)
            // A new message while the app is in the background: a notification (vibrates).
            if (unreadChat > before && !appVisible && fresh.isNotEmpty()) {
                val m = fresh.last()
                if (m.optString("senderRole") == "STUDENT") notifyAttention("${m.optString("senderName").ifBlank { "A student" }}: ${m.optString("body").take(120)}")
            }
            renderToolbar()
            renderRail()
        }
    }

    private fun note(text: String) = TextView(this).apply {
        this.text = text
        setTextColor(0xFFE2E8F0.toInt())
        textSize = 15f
        setPadding(0, 12, 0, 12)
    }

    private fun showOnly(group: View) {
        listOf(binding.loginGroup, binding.homeGroup, binding.handoffGroup)
            .forEach { it.visibility = if (it === group) View.VISIBLE else View.GONE }
        val inClass = group === binding.classScreen
        // The screen stays awake while a class is open (Nov 29).
        if (inClass) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (!inClass) closeWhiteboardView()
        binding.classScreen.visibility = if (inClass) View.VISIBLE else View.GONE
        binding.scroll.visibility = if (inClass) View.GONE else View.VISIBLE
        if (!inClass) closePanel()
        clearError()
    }

    private fun showError(message: String) {
        binding.errorText.text = message
        if (binding.classScreen.visibility == View.VISIBLE && message.isNotBlank()) showToast(message)
    }

    /** Short message over the class screen (errors, confirmations). */
    private fun showToast(message: String) {
        val t = binding.classToast
        t.text = message
        t.visibility = View.VISIBLE
        toastJob?.cancel()
        toastJob = lifecycleScope.launch {
            delay(4500)
            t.visibility = View.GONE
        }
    }

    private fun clearError() {
        binding.errorText.text = ""
    }

    // ---- Share pause / resume ---------------------------------------------
    //
    // The MediaProjection grant and the foreground service live as long as the
    // capture track, so pausing only drops frames (ScreenMaskProcessor.paused)
    // and mutes the publication: going back to the share never re-prompts.

    private fun onShareButton() {
        if (!sharing) return requestScreenShare()
        val items = if (sharePaused) arrayOf("Resume sharing", "Stop sharing") else arrayOf("Pause sharing (stay in the app)", "Stop sharing")
        AlertDialog.Builder(this)
            .setTitle(if (sharePaused) "Screen share paused" else "Sharing your screen")
            .setItems(items) { _, which ->
                lifecycleScope.launch {
                    when {
                        which == 1 -> stopScreenShare()
                        sharePaused -> resumeShare()
                        else -> pauseShare()
                    }
                }
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    private fun screenPublication() = room?.localParticipant?.getTrackPublication(Track.Source.SCREEN_SHARE) as? LocalTrackPublication

    private suspend fun pauseShare() {
        if (!sharing || sharePaused) return
        sharePaused = true
        maskProcessor.paused = true
        try {
            screenPublication()?.muted = true
        } catch (e: Exception) {
            android.util.Log.w(TAG, "mute share", e)
        }
        stopInk()
        binding.classStatus.text = "Share paused · students see the class view"
        renderRail()
        updateToolbar()
        try {
            withContext(Dispatchers.IO) { api?.stage(code, "idle") }
        } catch (_: Exception) {
        }
    }

    private suspend fun resumeShare() {
        if (!sharing || !sharePaused) return
        sharePaused = false
        maskProcessor.paused = false
        try {
            screenPublication()?.muted = false
        } catch (e: Exception) {
            android.util.Log.w(TAG, "unmute share", e)
        }
        binding.classStatus.text = "Sharing this device's screen with the class"
        renderRail()
        moveTaskToBack(true)
        updateToolbar()
        startInk()
        try {
            withContext(Dispatchers.IO) { api?.stage(code, "screen", desktopInk = false) }
        } catch (_: Exception) {
        }
    }

    // ---- Teacher annotation on the share (Nov 29) ------------------------------
    //
    // Students draw on the whiteboard only (server rule, Nov 26). The teacher
    // marks the shared screen on an overlay that is part of the capture.

    private fun setAnnotating(on: Boolean) {
        if (on && !Settings.canDrawOverlays(this)) return openAppWith("Annotating needs \"Display over other apps\". Turn it on with the bubble button.")
        annotating = on && sharing
        startInk()
        if (!annotating) annotate?.hide()
        renderToolbar()
    }

    /** Show the annotation overlay while sharing (and annotating); the bubble stays above it. */
    private fun startInk() {
        if (!annotating || !sharing || sharePaused) return
        val a = annotate ?: AnnotateOverlay(applicationContext).also {
            annotate = it
            it.onChange = { renderToolbar() }
        }
        if (a.shown) return
        a.show()
        // Overlays stack in the order they are added: put the bubble back on top.
        toolbar?.let {
            if (it.isShowing) {
                it.hide()
                it.show()
            }
        }
    }

    private fun stopInk() {
        annotate?.hide()
        annotating = false
    }

    // ---- Slide snapshots for Audio-only students -----------------------------

    private var snapshotJob: Job? = null

    private fun startSnapshots() {
        snapshotJob?.cancel()
        val cc = code
        snapshotJob = lifecycleScope.launch {
            var sent: ByteArray? = null
            var lastUploadAt = 0L
            var pending = false
            delay(1_500)
            while (isActive && sharing) {
                if (!sharePaused) {
                    // No frames while paused or on a still screen for long: give up after 3 s.
                    val bmp = withTimeoutOrNull(3_000) {
                        kotlinx.coroutines.suspendCancellableCoroutine<android.graphics.Bitmap?> { cont ->
                            maskProcessor.snapshotRequest = { b -> if (cont.isActive) cont.resumeWith(Result.success(b)) }
                        }
                    }
                    if (bmp == null) maskProcessor.snapshotRequest = null
                    if (bmp != null) {
                        val result = withContext(Dispatchers.Default) {
                            val thumb = SlideSnapshots.thumb(bmp)
                            val changed = SlideSnapshots.changed(sent, thumb)
                            val now = System.currentTimeMillis()
                            if (!SlideSnapshots.shouldUpload(changed, now, lastUploadAt, pending)) {
                                Triple(thumb, null as String?, changed)
                            } else {
                                val out = java.io.ByteArrayOutputStream()
                                bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 62, out)
                                var bytes = out.toByteArray()
                                if (bytes.size > SlideSnapshots.MAX_BYTES * 0.9) {
                                    out.reset()
                                    bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 45, out)
                                    bytes = out.toByteArray()
                                }
                                Triple(thumb, if (bytes.size <= SlideSnapshots.MAX_BYTES) android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP) else null, changed)
                            }
                        }
                        bmp.recycle()
                        val (thumb, b64, changed) = result
                        if (b64 == null) {
                            if (changed) pending = true
                        } else {
                            try {
                                withContext(Dispatchers.IO) { api?.snapshot(cc, b64, "image/jpeg") }
                                lastUploadAt = System.currentTimeMillis()
                                pending = false
                                sent = thumb
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                            }
                        }
                    }
                }
                delay(SlideSnapshots.CHECK_MS)
            }
        }
    }

    /** Share stopped: no stale picture for anyone. */
    private fun stopSnapshots() {
        val was = snapshotJob != null
        snapshotJob?.cancel()
        snapshotJob = null
        maskProcessor.snapshotRequest = null
        if (!was) return
        val c = api ?: return
        val cc = code
        lifecycleScope.launch(Dispatchers.IO) {
            try { c.clearSnapshot(cc) } catch (_: Exception) {}
        }
    }

    // ---- Phone sound while sharing (Android 10+) -----------------------------

    /**
     * Sound from apps on the phone (a video playing) mixed into the teacher's
     * microphone stream (LiveKit ScreenAudioCapturer, AudioPlaybackCapture).
     * Apps that forbid capture stay silent. Sent while the mic is on.
     */
    private fun setPhoneSound(on: Boolean) {
        if (Build.VERSION.SDK_INT < 29) return
        if (!on) {
            shareAudio?.let { micTrack?.setAudioBufferCallback(null); it.releaseAudioResources() }
            shareAudio = null
            renderToolbar()
            return
        }
        val projection = (screenTrack?.capturer as? livekit.org.webrtc.ScreenCapturerAndroid)?.mediaProjection
        if (projection == null || !hasPermission(Manifest.permission.RECORD_AUDIO)) {
            return openAppWith("Phone sound needs the screen share and the microphone permission.")
        }
        val capturer = io.livekit.android.audio.ScreenAudioCapturer(projection)
        shareAudio = capturer
        if (!micOn) toggleMic() // the sound travels with the microphone stream
        micTrack?.setAudioBufferCallback(capturer)
        showToast("Phone sound on: students hear what plays on this phone (and your microphone).")
        renderToolbar()
    }


    private fun drawHolders(): Set<String> {
        val now = System.currentTimeMillis()
        return students.filter { it.drawing }.map { it.identity }.toSet() + drawAllowed.filterValues { it > now }.keys
    }

    /** Data packets: server pushes (no participant), student signals, ink and whiteboard packets. */
    private fun onData(sender: String?, topic: String?, data: ByteArray) {
        when (topic) {
            STATE_TOPIC -> if (sender == null) pollWake.trySend(Unit)
            CHAT_TOPIC -> if (sender == null) { chatDue = true; pollWake.trySend(Unit) }
            Realtime.SIGNAL_TOPIC -> {
                val s = Realtime.decodeSignal(data) ?: return
                if (!Realtime.signalTrusted(s, sender)) return
                if (s is Realtime.Signal.DrawAllow) {
                    if (s.on) drawAllowed[s.identity] = s.until else drawAllowed.remove(s.identity)
                }
                pollWake.trySend(Unit)
            }
            // Student ink on a shared screen was removed (server, Nov 26): only the whiteboard takes it.
            Wb.TOPIC -> {
                val h = wbHost ?: return
                if (h.receive(data, sender, drawHolders())) {
                    wbScreen?.changed()
                    scheduleWbSave()
                }
            }
        }
    }

    /** Students see the teacher's camera panel only while the teacher is in the app and not on the board. */
    private fun syncVideoPanel() {
        val c = api ?: return
        if (room == null) return
        val want = appVisible && wbHost == null && !(sharing && !sharePaused)
        if (videoPanelSent == want) return
        videoPanelSent = want
        val cc = code
        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) { c.videoPanel(cc, want) }
            } catch (_: Exception) {
                if (videoPanelSent == want) videoPanelSent = null
            }
        }
    }

    // ---- Whiteboard ---------------------------------------------------------

    private var wbClosing = false
    private fun wbFile() = java.io.File(filesDir, "whiteboard-${code.uppercase()}.json")

    private fun openWhiteboard(fromServerState: Boolean = false) {
        val r = room ?: return
        if (wbHost != null) return showWhiteboardView()
        val saved = try { wbFile().takeIf { it.exists() }?.readText() } catch (_: Exception) { null }
        val doc = WbHost.restore(saved) ?: Doc.empty()
        val host = WbHost(doc) { packets, to -> sendWb(r, packets, to) }
        wbHost = host
        wbSavedVersion = host.version
        wbStoredVersion = -1
        wbLastStore = 0L
        if (sharing && !sharePaused) lifecycleScope.launch { pauseShare() }
        showWhiteboardView()
        val c = api
        val cc = code
        lifecycleScope.launch {
            if (!fromServerState) {
                try {
                    withContext(Dispatchers.IO) { c?.whiteboard(cc, "on") }
                } catch (e: Exception) {
                    showError(e.message ?: "Could not open the whiteboard for the class")
                }
            }
            // Students may still be loading the board: send it a few times.
            for (d in longArrayOf(0, 500, 1000)) {
                delay(d)
                if (wbHost !== host) return@launch
                host.sendSnapshot()
            }
            storeWhiteboard(force = true)
        }
        syncVideoPanel()
        renderRail()
    }

    private fun showWhiteboardView() {
        val host = wbHost ?: return
        val screen = wbScreen ?: WhiteboardScreen(this, boardListener).also { wbScreen = it }
        screen.host = host
        screen.board.me = "teacher"
        // Laser pointer: lossy data on the board topic (a late laser point is useless).
        screen.board.onLaser = { pts -> room?.let { r -> sendWbLossy(r, WbCodec.laserPacket(pts)) } }
        // Pictures stored for the class (asset:<id>) that this device did not upload itself.
        screen.board.assetFetcher = { id ->
            val c = api
            val cc = code
            lifecycleScope.launch {
                val bytes = withContext(Dispatchers.IO) { try { c?.whiteboardAssetBytes(cc, id) } catch (_: Exception) { null } }
                val bmp = bytes?.let { withContext(Dispatchers.IO) { android.graphics.BitmapFactory.decodeByteArray(it, 0, it.size) } }
                if (bmp != null) screen.board.assetArrived(id, bmp)
            }
        }
        if (screen.parent == null) {
            // Under the panels / toast so chat and the roster still open over the board.
            binding.classScreen.addView(screen, 1, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        screen.visibility = View.VISIBLE
        screen.setCompact(windowClass() == WindowClass.COMPACT)
        screen.changed()
        renderBoardButtons()
        renderVideos() // drops student video under the board
    }

    /** Remove the board view (the session itself ends in [closeWhiteboard]). */
    private fun closeWhiteboardView() {
        wbScreen?.let { (it.parent as? ViewGroup)?.removeView(it) }
        wbScreen = null
    }

    private fun closeWhiteboard(clearSave: Boolean) {
        val had = wbHost != null
        wbHost = null
        wbSaveJob?.cancel()
        wbStoreJob?.cancel()
        closeWhiteboardView()
        if (clearSave) try { wbFile().delete() } catch (_: Exception) {}
        if (had) {
            wbClosing = true
            val c = api
            val cc = code
            lifecycleScope.launch {
                try {
                    withContext(Dispatchers.IO) { c?.whiteboard(cc, "off") }
                } catch (_: Exception) {
                }
                wbClosing = false
            }
        }
        renderVideos()
        syncVideoPanel()
        renderRail()
    }

    private fun sendWbLossy(r: Room, packet: ByteArray) {
        lifecycleScope.launch {
            try {
                r.localParticipant.publishData(packet, DataPublishReliability.LOSSY, Wb.TOPIC)
            } catch (_: Exception) {
            }
        }
    }

    private fun sendWb(r: Room, packets: List<ByteArray>, to: List<String>?) {
        lifecycleScope.launch {
            for (b in packets) {
                try {
                    r.localParticipant.publishData(
                        b,
                        DataPublishReliability.RELIABLE,
                        Wb.TOPIC,
                        to?.map { Participant.Identity(it) } ?: emptyList(),
                    )
                } catch (e: Exception) {
                    android.util.Log.w(TAG, "wb send", e)
                }
            }
        }
    }

    /** Local copy debounced 3 s; server copy at most every 5 s (late joiners, other devices). */
    private fun scheduleWbSave() {
        val h = wbHost ?: return
        if (h.version == wbSavedVersion && h.version == wbStoredVersion) return
        if (wbSaveJob?.isActive != true) {
            wbSaveJob = lifecycleScope.launch {
                delay(3000)
                saveWhiteboardLocal()
            }
        }
        if (wbStoreJob?.isActive != true) {
            wbStoreJob = lifecycleScope.launch {
                delay(maxOf(0L, 5000L - (System.currentTimeMillis() - wbLastStore)))
                storeWhiteboard(force = false)
            }
        }
    }

    private suspend fun saveWhiteboardLocal() {
        val h = wbHost ?: return
        if (h.version == wbSavedVersion) return
        val v = h.version
        val json = h.doc.toJson().toString()
        val f = wbFile()
        withContext(Dispatchers.IO) {
            try {
                val tmp = java.io.File(f.parentFile, f.name + ".tmp")
                tmp.writeText(json)
                tmp.renameTo(f)
            } catch (e: Exception) {
                android.util.Log.w(TAG, "wb save", e)
            }
        }
        wbSavedVersion = v
    }

    private fun flushWhiteboardSave() {
        if (wbHost == null) return
        lifecycleScope.launch { saveWhiteboardLocal() }
    }

    private suspend fun storeWhiteboard(force: Boolean) {
        val h = wbHost ?: return
        if (!force && h.version == wbStoredVersion) return
        val v = h.version
        val packets = withContext(Dispatchers.Default) { WbHost.storable(h.snapshotPackets()) }
        wbLastStore = System.currentTimeMillis()
        if (packets == null) return // too big for the server copy; students still get live snapshots
        try {
            withContext(Dispatchers.IO) { api?.whiteboard(code, "snap", packets) }
            wbStoredVersion = v
        } catch (_: Exception) {
        }
    }

    private fun renderBoardButtons() {
        val s = wbScreen ?: return
        s.micButton.setIcon(if (micOn) R.drawable.ui_mic else R.drawable.ui_mic_off)
        s.micButton.setStyle(if (micOn) RailButton.Style.ON else RailButton.Style.OFF_WARN)
        s.micButton.label = if (micOn) "Microphone on. Tap to mute" else "Microphone off. Tap to speak"
        s.chatButton.setBadge(unreadChat, 0xFF3B82F6.toInt())
        s.rosterButton.setBadge(handsRaised + focusAlerts)
    }

    private val boardListener = object : WhiteboardScreen.Listener {
        override fun onCloseBoard() {
            AlertDialog.Builder(this@MainActivity)
                .setTitle("Close the whiteboard?")
                .setMessage("Students go back to the class view. The board is not kept after you close it.")
                .setPositiveButton("Close board") { _, _ -> closeWhiteboard(clearSave = true) }
                .setNeutralButton("Hide (keep it open)") { _, _ ->
                    wbScreen?.visibility = View.GONE
                    renderVideos()
                }
                .setNegativeButton("Cancel", null)
                .show()
        }
        override fun onBoardMic() = ensureMicThenToggle()
        override fun onBoardChat() = togglePanel(ClassPanel.Kind.CHAT)
        override fun onBoardRoster() = togglePanel(ClassPanel.Kind.ROSTER)
        override fun onBoardText(x: Int, y: Int) {
            val host = wbHost ?: return
            val input = android.widget.EditText(this@MainActivity).apply { hint = "Text"; maxLines = 4 }
            AlertDialog.Builder(this@MainActivity)
                .setTitle("Add text")
                .setView(input)
                .setPositiveButton("Add") { _, _ ->
                    val t = input.text.toString().trim().take(500)
                    if (t.isEmpty()) return@setPositiveButton
                    val pg = host.doc.pages[host.doc.cur]
                    val size = WbStyle.textSize(wbScreen?.board?.penWidth ?: 4)
                    host.local(listOf(WbOps.add(pg.id, Item.Text(Wb.newId("t"), "teacher", wbScreen?.board?.color ?: "#111111", size, x, y, t))))
                    wbScreen?.changed()
                    scheduleWbSave()
                }
                .setNegativeButton("Cancel", null)
                .show()
        }
        override fun onBoardChanged() = scheduleWbSave()
        override fun onBoardInsertImage() {
            try {
                boardImagePicker.launch(arrayOf("image/*", "application/pdf"))
            } catch (_: Exception) {
                showError("No app on this device can pick a picture.")
            }
        }
        override fun onBoardTakePhoto() {
            if (!hasPermission(Manifest.permission.CAMERA)) return cameraPermission.launch(Manifest.permission.CAMERA)
            try {
                val dir = java.io.File(cacheDir, "photos").apply { mkdirs() }
                val file = java.io.File(dir, "board-${System.currentTimeMillis()}.jpg")
                val uri = androidx.core.content.FileProvider.getUriForFile(this@MainActivity, "$packageName.files", file)
                photoUri = uri
                boardPhoto.launch(uri)
            } catch (e: Exception) {
                showError("The camera could not be opened.")
            }
        }
        override fun onBoardExport(pdf: Boolean) {
            val host = wbHost ?: return
            val board = wbScreen?.board ?: return
            lifecycleScope.launch {
                try {
                    val pages = if (pdf) host.doc.pages.toList() else listOf(host.doc.currentPage())
                    val bitmaps = pages.map { board.renderPage(it) }
                    val uri = withContext(Dispatchers.IO) { WbFiles.export(this@MainActivity, bitmaps, pdf, host.doc.cur + 1) }
                    bitmaps.forEach { it.recycle() }
                    startActivity(Intent.createChooser(WbFiles.shareIntent(uri, pdf), if (pdf) "Share the whiteboard PDF" else "Share the whiteboard page"))
                } catch (e: Exception) {
                    showError(e.message ?: "Could not export the whiteboard")
                }
            }
        }
    }

    // ---- Window size classes (Material: compact < 600dp ≤ medium < 840dp ≤ expanded) ----

    private enum class WindowClass { COMPACT, MEDIUM, EXPANDED }

    private fun windowClass(): WindowClass = ClassLogic.windowClass(resources.configuration.screenWidthDp).let {
        when (it) { 0 -> WindowClass.COMPACT; 1 -> WindowClass.MEDIUM; else -> WindowClass.EXPANDED }
    }

    // ---- Crash reports ------------------------------------------------------

    /** Uncaught exceptions go to /api/client-error (scrubbed, ≤ 5 a minute, each once), then to the default handler. */
    private fun installCrashReporter() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        if (previous is CrashHandler) return
        Thread.setDefaultUncaughtExceptionHandler(CrashHandler(previous))
    }

    private inner class CrashHandler(private val previous: Thread.UncaughtExceptionHandler?) : Thread.UncaughtExceptionHandler {
        override fun uncaughtException(t: Thread, e: Throwable) {
            try { reportError(e, wait = true) } catch (_: Throwable) {}
            previous?.uncaughtException(t, e)
        }
    }

    private fun reportError(e: Throwable, wait: Boolean = false) {
        val c = api ?: return
        val key = e.javaClass.name + ":" + (e.stackTrace.firstOrNull()?.toString() ?: "")
        if (!errorReporter.admit(key)) return
        val ua = "ClassroomTeacher-Android/${BuildConfig.VERSION_NAME} (Android ${android.os.Build.VERSION.RELEASE}; SDK ${android.os.Build.VERSION.SDK_INT}; ${android.os.Build.MODEL})"
        val body = ErrorReporter.payload(e, code, "android://teacher/${if (room != null) "class" else "home"}", ua)
        // Never network on the crashing (possibly main) thread; wait briefly so the report leaves before the process dies.
        val th = Thread { try { c.clientError(body) } catch (_: Exception) {} }
        th.start()
        if (wait) th.join(2500)
    }


    companion object {
        private const val TAG = "ClassroomTeacher"
        /** Camera and microphone stream name (web SelectivePublisher AV_STREAM): lip sync. */
        const val AV_STREAM = "av"
        /** LiveKit data topics sent by the web server (see apps/web lib/pollPolicy.ts, Chat.tsx). */
        private const val STATE_TOPIC = "cls-state"
        private const val CHAT_TOPIC = "chat"
        /** Session renewal interval (the server's idle limit is 24 h). */
        private const val RENEW_MS = 30 * 60_000L
        private const val KEY_DND_ASKED = "dnd_asked"
        private const val PREFS = "classroom_teacher"
        private const val KEY_SERVER = "server"
        private const val KEY_EMAIL = "email"
        private const val KEY_NAME = "name"
        private const val KEY_COOKIE = "session"
        private const val KEY_VOICE_FOCUS = "voice_focus"
        const val EXTRA_STOP_SHARE = "stop_share"
    }
}
