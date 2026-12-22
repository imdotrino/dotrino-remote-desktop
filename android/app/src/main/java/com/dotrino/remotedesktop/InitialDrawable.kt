package com.dotrino.remotedesktop

import android.graphics.Canvas
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.Drawable

/** A circle with a letter: what a window without an icon shows in the taskbar. */
class InitialDrawable(private val letter: String, background: Int, ink: Int) : Drawable() {
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = background }
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink; textAlign = Paint.Align.CENTER; typeface = Typeface.DEFAULT_BOLD }

    override fun draw(canvas: Canvas) {
        val b = bounds
        canvas.drawCircle(b.exactCenterX(), b.exactCenterY(), b.width() / 2f, fill)
        text.textSize = b.height() * 0.6f
        canvas.drawText(letter, b.exactCenterX(), b.exactCenterY() - (text.ascent() + text.descent()) / 2, text)
    }

    override fun setAlpha(alpha: Int) { fill.alpha = alpha; text.alpha = alpha }
    override fun setColorFilter(filter: ColorFilter?) { fill.colorFilter = filter; text.colorFilter = filter }
    @Deprecated("Deprecated in the platform") override fun getOpacity() = PixelFormat.TRANSLUCENT
}
