package com.classroom.teacher

import android.graphics.Bitmap
import livekit.org.webrtc.VideoFrame

/**
 * Slide snapshots for students in "Audio only" (web lib/slideSnapshot, same
 * numbers): while sharing, a still of the share is checked every
 * CHECK_MS on a 64×36 grey thumbnail and uploaded only when it changed (at
 * most every MIN_UPLOAD_GAP_MS). Frames come from [ScreenMaskProcessor]
 * after masking, so the bubble is never in the picture.
 */
object SlideSnapshots {
    const val CHECK_MS = 4_000L
    const val MIN_UPLOAD_GAP_MS = 10_000L
    const val MAX_SIDE = 1280
    const val MAX_BYTES = 350_000
    const val THUMB_W = 64
    const val THUMB_H = 36

    /** Mean absolute difference over the thumbnail > [threshold] (web thumbnailChanged). */
    fun changed(a: ByteArray?, b: ByteArray, threshold: Double = 1.0): Boolean {
        if (a == null || a.size != b.size || b.isEmpty()) return true
        var sum = 0L
        for (i in b.indices) sum += kotlin.math.abs((a[i].toInt() and 0xFF) - (b[i].toInt() and 0xFF))
        return sum.toDouble() / b.size > threshold
    }

    fun shouldUpload(changed: Boolean, now: Long, lastUploadAt: Long, pendingChange: Boolean): Boolean {
        if (!changed && !pendingChange) return false
        return now - lastUploadAt >= MIN_UPLOAD_GAP_MS
    }

    /** Longest side ≤ [max], aspect kept. */
    fun size(w: Int, h: Int, max: Int = MAX_SIDE): Pair<Int, Int> {
        if (w <= 0 || h <= 0) return 0 to 0
        val k = minOf(1.0, max.toDouble() / maxOf(w, h))
        return maxOf(1, Math.round(w * k).toInt()) to maxOf(1, Math.round(h * k).toInt())
    }

    /** Grey 64×36 thumbnail of a bitmap. */
    fun thumb(bmp: Bitmap): ByteArray {
        val small = Bitmap.createScaledBitmap(bmp, THUMB_W, THUMB_H, true)
        val px = IntArray(THUMB_W * THUMB_H)
        small.getPixels(px, 0, THUMB_W, 0, 0, THUMB_W, THUMB_H)
        if (small !== bmp) small.recycle()
        return ByteArray(px.size) { i ->
            val c = px[i]
            (((c shr 16 and 0xFF) * 3 + (c shr 8 and 0xFF) * 6 + (c and 0xFF)) / 10).toByte()
        }
    }

    /** The frame as a bitmap, at most [max] px on its longest side (nearest-neighbour I420 → RGB). */
    fun fromFrame(frame: VideoFrame, max: Int = MAX_SIDE): Bitmap? {
        val i420 = try { frame.buffer.toI420() } catch (_: Exception) { null } ?: return null
        try {
            val sw = i420.width
            val sh = i420.height
            val (w, h) = size(sw, sh, max)
            if (w == 0) return null
            val px = IntArray(w * h)
            val y = i420.dataY
            val u = i420.dataU
            val v = i420.dataV
            for (row in 0 until h) {
                val sy = row * sh / h
                for (col in 0 until w) {
                    val sx = col * sw / w
                    val yy = (y.get(sy * i420.strideY + sx).toInt() and 0xFF) - 16
                    val uu = (u.get((sy / 2) * i420.strideU + sx / 2).toInt() and 0xFF) - 128
                    val vv = (v.get((sy / 2) * i420.strideV + sx / 2).toInt() and 0xFF) - 128
                    val c = 1.164f * yy
                    val r = (c + 1.596f * vv).toInt().coerceIn(0, 255)
                    val g = (c - 0.392f * uu - 0.813f * vv).toInt().coerceIn(0, 255)
                    val b = (c + 2.017f * uu).toInt().coerceIn(0, 255)
                    px[row * w + col] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
                }
            }
            return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
        } finally {
            i420.release()
        }
    }
}
