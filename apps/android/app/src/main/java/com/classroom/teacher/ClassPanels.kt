package com.classroom.teacher

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.appcompat.widget.TooltipCompat
import com.google.android.material.button.MaterialButton

private fun Context.dpx(v: Int) = (v * resources.displayMetrics.density).toInt()

/**
 * Side panel (landscape / wide) or bottom sheet (portrait) opened from the
 * rail: either the class chat or the roster with the waiting room. One view,
 * re-parented by MainActivity when the orientation changes.
 */
class ClassPanel(context: Context, private val listener: Listener) : LinearLayout(context) {
    enum class Kind { CHAT, ROSTER }

    interface Listener {
        fun onClosePanel()
        /** [to] = a student's participant id for a private message, null = everyone. */
        fun onSendChat(text: String, to: String?)
        fun onMuteAll()
        fun onMuteStudent(participantId: String, muted: Boolean)
        fun onPinStudent(participantId: String, pinned: Boolean)
        fun onLowerHand(participantId: String)
        fun onSpotlight(participantId: String?)
        /** Let a student annotate the whiteboard (the teacher's choice; students cannot ask). */
        fun onDrawAllow(participantId: String)
        /** null = everyone annotating. */
        fun onDrawRevoke(participantId: String?)
        fun onRemove(participantId: String)
    }

    var kind: Kind = Kind.ROSTER
        private set

    private val title = TextView(context)
    private val chatBox = LinearLayout(context)
    private val chatScroll = ScrollView(context)
    private val chatLog = TextView(context)
    private val chatInput = EditText(context)
    private val replyBar = LinearLayout(context)
    private val replyText = TextView(context)
    private val replyButton: MaterialButton = textButton("Reply privately", Palette.SURFACE_2, Palette.TEXT) { toggleReply() }
    /** Who the next message goes to privately (participant id, name); null = everyone. */
    private var replyTo: Pair<String, String>? = null
    /** The newest message is a student's private question: offer a private reply. */
    private var suggestion: Pair<String, String>? = null
    private val rosterScroll = ScrollView(context)
    private val rosterList = LinearLayout(context)
    private val search = EditText(context)

    // Declared before init: init draws the roster (show(Kind.ROSTER)), and
    // Kotlin initialises properties in source order.
    private var roster = Roster()
    // Large classes: a page of rows at a time (search finds anyone).
    private var rosterLimit = ClassLogic.ROSTER_PAGE
    /** Remove button armed (first tap): participant id → disarm time. */
    private val removeArmed = HashMap<String, Long>()
    init {
        orientation = VERTICAL
        background = GradientDrawable().apply {
            cornerRadius = context.dpx(16).toFloat()
            setColor(0xFF111827.toInt())
            setStroke(context.dpx(1), Palette.BORDER)
        }
        isClickable = true // swallow taps so the scrim behind does not close it
        val header = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(context.dpx(16), context.dpx(8), context.dpx(4), context.dpx(4))
        }
        title.apply {
            setTextColor(Palette.TEXT)
            textSize = 17f
            setTypeface(typeface, Typeface.BOLD)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        }
        header.addView(title, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        header.addView(iconButton(R.drawable.ui_close, "Close panel") { listener.onClosePanel() })
        addView(header)

        // Chat
        chatBox.orientation = VERTICAL
        chatLog.apply {
            setTextColor(0xFFE2E8F0.toInt())
            textSize = 14f
            setLineSpacing(0f, 1.15f)
            setPadding(context.dpx(16), context.dpx(4), context.dpx(16), context.dpx(8))
            setTextIsSelectable(true)
        }
        chatScroll.addView(chatLog)
        chatBox.addView(chatScroll, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        // Private reply: "Ana asked you privately [Reply privately]" / "Private to Ana [Everyone]".
        replyBar.apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(context.dpx(16), context.dpx(2), context.dpx(8), 0)
            visibility = View.GONE
        }
        replyText.apply {
            setTextColor(0xFFFBBF24.toInt())
            textSize = 13f
        }
        replyBar.addView(replyText, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        replyBar.addView(replyButton, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        chatBox.addView(replyBar)
        val inputRow = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(context.dpx(12), context.dpx(4), context.dpx(4), context.dpx(8))
        }
        chatInput.apply {
            hint = "Message everyone"
            setTextColor(Palette.TEXT)
            setHintTextColor(0xFF64748B.toInt())
            textSize = 15f
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions = EditorInfo.IME_ACTION_SEND
            maxLines = 3
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            setOnEditorActionListener { _, action, _ ->
                if (action == EditorInfo.IME_ACTION_SEND) {
                    send(); true
                } else {
                    false
                }
            }
        }
        inputRow.addView(chatInput, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        inputRow.addView(iconButton(R.drawable.ui_send, "Send", tint = 0xFF60A5FA.toInt()) { send() })
        chatBox.addView(inputRow)
        addView(chatBox, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        // Roster
        search.apply {
            hint = "Search name or SID\u2026"
            setTextColor(Palette.TEXT)
            setHintTextColor(0xFF64748B.toInt())
            textSize = 15f
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            visibility = View.GONE
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) = Unit
                override fun afterTextChanged(e: android.text.Editable?) {
                    rosterLimit = ClassLogic.ROSTER_PAGE
                    if (kind == Kind.ROSTER) drawRoster()
                }
            })
        }
        addView(search, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            marginStart = context.dpx(12); marginEnd = context.dpx(12)
        })
        rosterList.orientation = VERTICAL
        rosterList.setPadding(context.dpx(12), 0, context.dpx(12), context.dpx(12))
        rosterScroll.addView(rosterList)
        addView(rosterScroll, LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        show(Kind.ROSTER)
    }

    fun show(k: Kind) {
        kind = k
        title.text = if (k == Kind.CHAT) "Chat" else "Roster"
        chatBox.visibility = if (k == Kind.CHAT) View.VISIBLE else View.GONE
        rosterScroll.visibility = if (k == Kind.ROSTER) View.VISIBLE else View.GONE
        if (k == Kind.CHAT) search.visibility = View.GONE else drawRoster()
    }

    private fun send() {
        val text = chatInput.text.toString().trim()
        if (text.isEmpty()) return
        listener.onSendChat(text, replyTo?.first)
        chatInput.setText("")
        // One private reply at a time: the next message goes to everyone again.
        if (replyTo != null) {
            replyTo = null
            renderReply()
        }
    }

    private fun toggleReply() {
        replyTo = if (replyTo != null) null else suggestion
        renderReply()
        if (replyTo != null) chatInput.requestFocus()
    }

    private fun renderReply() {
        val target = replyTo
        val offer = suggestion
        when {
            target != null -> {
                replyBar.visibility = View.VISIBLE
                replyText.text = "Private to ${target.second}"
                replyButton.text = "Everyone"
                replyButton.contentDescription = "Send to everyone instead"
                chatInput.hint = "Message ${target.second} privately"
            }
            offer != null -> {
                replyBar.visibility = View.VISIBLE
                replyText.text = "${offer.second} asked you privately"
                replyButton.text = "Reply privately"
                replyButton.contentDescription = "Reply privately to ${offer.second}"
                chatInput.hint = "Message everyone"
            }
            else -> {
                replyBar.visibility = View.GONE
                chatInput.hint = "Message everyone"
            }
        }
    }

    /** [privateQuestion] = (participant id, name) when the newest message is a student's private question. */
    fun renderChat(lines: String, privateQuestion: Pair<String, String>? = null) {
        if (privateQuestion != suggestion) {
            suggestion = privateQuestion
            renderReply()
        }
        val atBottom = !chatScroll.canScrollVertically(1)
        val next = lines.ifBlank { "No messages yet." }
        if (chatLog.text.toString() == next) return
        chatLog.text = next
        if (atBottom) chatScroll.post { chatScroll.fullScroll(View.FOCUS_DOWN) }
    }

    /** Everything the roster shows (one state poll). */
    data class Roster(
        val students: List<StudentInfo> = emptyList(),
        val pinsFull: Boolean = false,
        val spotlightId: String? = null,
        val spotlightName: String? = null,
        val micQueue: List<ClassLogic.MicWaiter> = emptyList(),
        /** LiveKit identities with their microphone on (mic button: allowed vs live). */
        val micLive: Set<String> = emptySet(),
        /** The whiteboard is open: the annotate pen works. */
        val whiteboardOpen: Boolean = false,
    )

    fun renderRoster(r: Roster) {
        if (r == roster && rosterList.childCount > 0) return
        roster = r
        drawRoster()
    }

    /**
     * Same order and controls as the website's roster (Nov 29): Mute all, the
     * search box, then one row per student, raised hands first: numbered hand
     * badge, name with its status chips underneath, then mic (locked /
     * allowed / live), pin, lower hand, annotate pen, spotlight star, and
     * Remove last (two taps). No waiting room (Nov 28).
     */
    private fun drawRoster() {
        val r = roster
        rosterList.removeAllViews()
        val tools = LinearLayout(context).apply {
            orientation = HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, context.dpx(6), 0, context.dpx(2))
        }
        tools.addView(textButton("Mute all", Palette.AMBER, Color.BLACK) { listener.onMuteAll() })
        rosterList.addView(tools)

        // Speaking queue (mic limit reached).
        if (r.micQueue.isNotEmpty()) {
            rosterList.addView(sectionLabel("Speaking queue (${r.micQueue.size})", 0xFF86EFAC.toInt()).apply {
                setPadding(0, context.dpx(10), 0, context.dpx(4))
            })
            for (w in r.micQueue) {
                val row = row()
                row.addView(nameBlock("${w.position}. ${w.name}", "waiting to speak", null), LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                rosterList.addView(row)
            }
        }
        if (r.spotlightName != null) {
            rosterList.addView(TextView(context).apply {
                text = "Spotlight: ${r.spotlightName}"
                setTextColor(0xFFFDE68A.toInt())
                textSize = 12f
                setPadding(context.dpx(4), context.dpx(6), 0, context.dpx(2))
            })
        }

        val q = search.text.toString()
        val sorted = ClassLogic.sortRoster(r.students)
        val shown = sorted.filter { ClassLogic.matches(it, q) }
        search.visibility = View.VISIBLE
        if (r.students.isEmpty()) {
            rosterList.addView(TextView(context).apply {
                text = "No students yet. Students show up here as they join."
                setTextColor(Palette.MUTED)
                textSize = 14f
                setPadding(0, context.dpx(12), 0, context.dpx(8))
            })
        }
        if (q.isNotBlank()) {
            rosterList.addView(sectionLabel("${shown.size}/${r.students.size}", Palette.MUTED).apply { setPadding(0, context.dpx(8), 0, context.dpx(4)) })
            if (shown.isEmpty()) {
                rosterList.addView(TextView(context).apply {
                    text = "No student matches \u201C${q.trim()}\u201D."
                    setTextColor(Palette.MUTED)
                    textSize = 14f
                    setPadding(0, context.dpx(8), 0, context.dpx(8))
                })
            }
        }
        val handRank = HashMap<String, Int>()
        sorted.filter { it.handRaised }.forEachIndexed { i, s -> handRank[s.id] = i + 1 }
        val (page, hidden, next) = ClassLogic.rosterWindow(shown, rosterLimit)
        for (s in page) rosterList.addView(studentRow(s, r, handRank[s.id] ?: 0))
        if (hidden > 0) {
            rosterList.addView(textButton("Show $next more ($hidden not shown; search finds anyone)", Palette.SURFACE_2, Palette.TEXT) {
                rosterLimit += ClassLogic.ROSTER_PAGE
                drawRoster()
            })
        }
    }

    private fun studentRow(s: StudentInfo, r: Roster, rank: Int): View {
        val row = row()
        if (s.handRaised || s.drawing) {
            row.background = GradientDrawable().apply {
                cornerRadius = context.dpx(8).toFloat()
                setColor(0x1AF59E0B)
                setStroke(context.dpx(1), 0x4DFBBF24)
            }
        }
        if (s.drawing) {
            row.addView(ImageView(context).apply {
                setImageResource(R.drawable.ui_pen)
                imageTintList = ColorStateList.valueOf(0xFF7DD3FC.toInt())
                contentDescription = "Annotating the whiteboard"
            }, LayoutParams(context.dpx(16), context.dpx(16)).apply { marginEnd = context.dpx(4) })
        }
        if (s.handRaised) {
            row.addView(TextView(context).apply {
                text = "\u270B$rank"
                setTextColor(0xFF0B0F16.toInt())
                textSize = 11f
                setTypeface(typeface, Typeface.BOLD)
                setPadding(context.dpx(6), context.dpx(1), context.dpx(6), context.dpx(1))
                background = GradientDrawable().apply {
                    cornerRadius = context.dpx(10).toFloat()
                    setColor(0xFFFBBF24.toInt())
                }
                contentDescription = "Hand raised, ${ClassLogic.ordinal(rank)}"
            }, LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = context.dpx(6) })
        }
        // Name with its status chips underneath, so the icons always fit.
        val chips = buildList {
            if (s.focusAlert || s.focus == "unsupported") {
                add(
                    when (s.focus) {
                        "left" -> "Left fullscreen"
                        "away" -> "Switched away"
                        else -> if (s.focusIphone) "iPhone \u2014 fullscreen not supported" else "Fullscreen not supported"
                    },
                )
            }
            if (s.reconnecting) add("Reconnecting")
            if (s.micWaiting) add("waiting to speak")
        }.joinToString(" \u00B7 ")
        row.addView(nameBlock(s.name, chips, null, warn = s.focusAlert || s.reconnecting), LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val mic = ClassLogic.micView(s.name, s.muted, s.identity in r.micLive, s.camOn)
        val micBtn = iconButton(
            when (mic.state) {
                ClassLogic.MicState.LOCKED -> R.drawable.ui_mic_lock
                ClassLogic.MicState.ALLOWED -> R.drawable.ui_mic_off
                ClassLogic.MicState.LIVE -> R.drawable.ui_mic
            },
            mic.label,
            tint = when (mic.state) {
                ClassLogic.MicState.LOCKED -> Palette.MUTED
                ClassLogic.MicState.ALLOWED -> 0xFFFCD34D.toInt()
                ClassLogic.MicState.LIVE -> 0xFF6EE7B7.toInt()
            },
            small = true,
        ) { listener.onMuteStudent(s.id, !mic.allow) }
        if (mic.disabled) {
            micBtn.isEnabled = false
            micBtn.alpha = 0.4f
        }
        row.addView(micBtn)
        val pinBtn = iconButton(
            R.drawable.ui_pin,
            if (s.pinned) "Unpin ${s.name}'s video" else "Pin ${s.name}'s video",
            tint = if (s.pinned) Palette.AMBER else Palette.MUTED,
            small = true,
        ) { listener.onPinStudent(s.id, !s.pinned) }
        if (!s.pinned && r.pinsFull) pinBtn.alpha = 0.5f
        row.addView(pinBtn)
        if (s.handRaised) {
            row.addView(iconButton(R.drawable.ui_hand_down, "Lower ${s.name}'s hand", tint = Palette.AMBER, small = true) { listener.onLowerHand(s.id) })
        }
        val pen = iconButton(
            R.drawable.ui_pen,
            when {
                s.drawing -> "Stop ${s.name} annotating"
                r.whiteboardOpen -> "Let ${s.name} annotate the whiteboard"
                else -> "Open the whiteboard to let students annotate"
            },
            tint = if (s.drawing) Palette.AMBER else Palette.MUTED,
            small = true,
        ) { if (s.drawing) listener.onDrawRevoke(s.id) else listener.onDrawAllow(s.id) }
        if (!s.drawing && !r.whiteboardOpen) {
            pen.isEnabled = false
            pen.alpha = 0.4f
        }
        row.addView(pen)
        val spot = r.spotlightId == s.id
        row.addView(
            iconButton(
                R.drawable.ui_star,
                if (spot) "Stop spotlight on ${s.name}" else "Spotlight ${s.name} (shown large to the class)",
                tint = if (spot) Palette.AMBER else Palette.MUTED,
                small = true,
            ) { listener.onSpotlight(if (spot) null else s.id) },
        )
        // Remove: last, as a symbol, two taps (the first arms it for 4 s).
        val armed = (removeArmed[s.id] ?: 0L) > System.currentTimeMillis()
        val remove = iconButton(
            R.drawable.ui_user_minus,
            if (armed) "Tap again to remove ${s.name} from the class" else "Remove ${s.name} from the class",
            tint = if (armed) Color.WHITE else 0xFFFCA5A5.toInt(),
            small = true,
        ) {
            if ((removeArmed[s.id] ?: 0L) > System.currentTimeMillis()) {
                removeArmed.remove(s.id)
                listener.onRemove(s.id)
            } else {
                removeArmed[s.id] = System.currentTimeMillis() + ClassLogic.REMOVE_ARM_MS
                drawRoster()
                postDelayed({ if (removeArmed.remove(s.id) != null) drawRoster() }, ClassLogic.REMOVE_ARM_MS)
            }
        }
        if (armed) {
            remove.background = GradientDrawable().apply {
                cornerRadius = context.dpx(6).toFloat()
                setColor(Palette.DANGER)
            }
        }
        row.addView(remove)
        return row
    }

    private fun row() = LinearLayout(context).apply {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        minimumHeight = context.dpx(52)
        setPadding(context.dpx(4), context.dpx(2), 0, context.dpx(2))
    }

    private fun sectionLabel(text: String, color: Int) = TextView(context).apply {
        this.text = text.uppercase()
        setTextColor(color)
        textSize = 12f
        letterSpacing = 0.06f
        setTypeface(typeface, Typeface.BOLD)
    }

    private fun nameBlock(name: String, sub: String, iconRes: Int?, warn: Boolean = false) = LinearLayout(context).apply {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        if (iconRes != null) {
            addView(ImageView(context).apply {
                setImageResource(iconRes)
                imageTintList = ColorStateList.valueOf(Palette.AMBER)
            }, LayoutParams(context.dpx(18), context.dpx(18)).apply { marginEnd = context.dpx(8) })
        }
        val texts = LinearLayout(context).apply { orientation = VERTICAL }
        texts.addView(TextView(context).apply {
            text = name
            setTextColor(Palette.TEXT)
            textSize = 15f
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        })
        if (sub.isNotBlank()) {
            texts.addView(TextView(context).apply {
                text = sub
                setTextColor(if (warn) Palette.AMBER else Palette.MUTED)
                textSize = 11f
                maxLines = 2
            })
        }
        addView(texts)
    }

    private fun iconButton(res: Int, label: String, tint: Int = Palette.TEXT, small: Boolean = false, onClick: () -> Unit) = ImageButton(context).apply {
        setImageResource(res)
        imageTintList = ColorStateList.valueOf(tint)
        contentDescription = label
        TooltipCompat.setTooltipText(this, label)
        background = RippleDrawable(ColorStateList.valueOf(Palette.RIPPLE), null, GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(Color.WHITE)
        })
        val size = context.dpx(if (small) 36 else 48)
        layoutParams = LayoutParams(size, size)
        setPadding(context.dpx(6), context.dpx(6), context.dpx(6), context.dpx(6))
        scaleType = ImageView.ScaleType.FIT_CENTER
        setOnClickListener { onClick() }
    }

    private fun textButton(text: String, bg: Int, fg: Int, onClick: () -> Unit) = MaterialButton(context).apply {
        this.text = text
        isAllCaps = false
        textSize = 13f
        backgroundTintList = ColorStateList.valueOf(bg)
        setTextColor(fg)
        minHeight = context.dpx(40)
        minimumHeight = context.dpx(40)
        insetTop = 0
        insetBottom = 0
        setOnClickListener { onClick() }
    }
}
