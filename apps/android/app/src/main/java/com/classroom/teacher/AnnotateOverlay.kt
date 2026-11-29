package com.classroom.teacher

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager

/**
 * Teacher annotation over whatever is shared (Nov 29, like the Windows app):
 * a full-screen overlay window that is part of the screen capture (no
 * FLAG_SECURE), so students see the marks in the video. The tools live in the
 * floating bubble's window, which Android keeps out of the capture.
 *
 * Drawing: the overlay takes touches and draws. Click-through: it ignores
 * touches so the app underneath is usable, and keeps the marks. Android 12+
 * only passes touches through another app's overlay at opacity ≤ 0.8, so the
 * window is 0.8 opaque in click-through mode.
 */
class AnnotateOverlay(private val context: Context) {
    enum class Tool { PEN, HIGHLIGHTER }

    data class Stroke(val color: Int, val widthPx: Float, val alpha: Int, val pts: FloatArray)

    private val wm = context.getSystemService(WindowManager::class.java)
    private var view: MarkView? = null
    private var params: WindowManager.LayoutParams? = null
    private val strokes = ArrayList<Stroke>()
    private val redo = ArrayList<Stroke>()

    var tool = Tool.PEN
    var color: Int = COLORS[0]
    var drawing = true
        private set
    /** Called when the strokes change (undo availability for the tools row). */
    var onChange: (() -> Unit)? = null

    val available get() = Settings.canDrawOverlays(context)
    val shown get() = view != null
    val canUndo get() = strokes.isNotEmpty()
    val count get() = strokes.size

    fun show() {
        if (view != null || !available) return
        val v = MarkView(context)
        val p = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            else @Suppress("DEPRECATION") WindowManager.LayoutParams.TYPE_PHONE,
            flagsFor(drawing),
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            alpha = if (drawing) 1f else 0.8f
            if (Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        try {
            wm.addView(v, p)
            view = v
            params = p
        } catch (_: Exception) {
        }
    }

    /** Stop annotating: the overlay goes and the marks are cleared (as on Windows). */
    fun hide() {
        val v = view ?: return
        view = null
        params = null
        strokes.clear()
        redo.clear()
        try { wm.removeView(v) } catch (_: Exception) {}
        onChange?.invoke()
    }

    fun setDrawing(on: Boolean) {
        drawing = on
        val v = view ?: return
        val p = params ?: return
        p.flags = flagsFor(on)
        p.alpha = if (on) 1f else 0.8f
        try { wm.updateViewLayout(v, p) } catch (_: Exception) {}
    }

    fun undo() {
        if (strokes.isEmpty()) return
        redo.add(strokes.removeAt(strokes.size - 1))
        view?.invalidate()
        onChange?.invoke()
    }

    fun clear() {
        strokes.clear()
        redo.clear()
        view?.invalidate()
        onChange?.invoke()
    }

    private fun flagsFor(drawing: Boolean): Int {
        var f = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
        if (!drawing) f = f or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        return f
    }

    @SuppressLint("ViewConstructor", "ClickableViewAccessibility")
    private inner class MarkView(context: Context) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        private val path = Path()
        private var live: ArrayList<Float>? = null

        override fun onTouchEvent(e: MotionEvent): Boolean {
            if (!drawing) return false
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> live = arrayListOf(e.x, e.y)
                MotionEvent.ACTION_MOVE -> {
                    val pts = live ?: return true
                    for (i in 0 until e.historySize) { pts.add(e.getHistoricalX(i)); pts.add(e.getHistoricalY(i)) }
                    pts.add(e.x); pts.add(e.y)
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val pts = live ?: return true
                    live = null
                    if (pts.size == 2) { pts.add(pts[0] + 0.5f); pts.add(pts[1]) }
                    strokes.add(styled(pts.toFloatArray()))
                    redo.clear()
                    onChange?.invoke()
                }
            }
            invalidate()
            return true
        }

        private fun styled(pts: FloatArray): Stroke {
            val d = resources.displayMetrics.density
            return if (tool == Tool.HIGHLIGHTER) Stroke(color, 18f * d, 90, pts) else Stroke(color, 4f * d, 255, pts)
        }

        override fun onDraw(canvas: Canvas) {
            for (s in strokes) drawStroke(canvas, s)
            live?.let { drawStroke(canvas, styled(it.toFloatArray())) }
        }

        private fun drawStroke(canvas: Canvas, s: Stroke) {
            if (s.pts.size < 4) return
            paint.color = s.color
            paint.alpha = s.alpha
            paint.strokeWidth = s.widthPx
            path.reset()
            path.moveTo(s.pts[0], s.pts[1])
            var i = 2
            while (i + 1 < s.pts.size) { path.lineTo(s.pts[i], s.pts[i + 1]); i += 2 }
            canvas.drawPath(path, paint)
        }
    }

    companion object {
        /** Red, blue, green, yellow, black, white (the whiteboard's first colours). */
        val COLORS = intArrayOf(0xFFEF4444.toInt(), 0xFF3B82F6.toInt(), 0xFF22C55E.toInt(), 0xFFFACC15.toInt(), 0xFF111827.toInt(), 0xFFFFFFFF.toInt())

        fun nextColor(c: Int): Int {
            val i = COLORS.indexOf(c)
            return COLORS[(i + 1).mod(COLORS.size)]
        }
    }
}
