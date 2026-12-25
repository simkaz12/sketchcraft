package com.jasonsutter.sketchcraft

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Keep the app clear of the status bar, the navigation bar and the camera cutout in every orientation.
    // (The WebView on its own reports only the cutout, so in landscape the menu bar went under the clock.)
    // The insets are used up here, so the page's own safe-area padding stays zero and nothing is padded twice.
    // The on-screen keyboard counts as a bar at the bottom: with the app drawn edge to edge Android no longer resizes the
    // window for it (adjustResize is ignored), so the page was left under the keyboard, fields and all.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
      WindowInsetsCompat.CONSUMED
    }
  }

  // Settings › Interface size (app/src/uiscale.ts) sets the page's viewport scale: the WebView only honours a viewport
  // other than its own width with the wide viewport on. The page's own viewport is width=device-width at 1, so at the
  // designed size nothing changes.
  override fun onWebViewCreate(webView: WebView) {
    webView.settings.useWideViewPort = true
    webView.settings.loadWithOverviewMode = false
    // Back closes what is open on the page, one thing at a time (app/src/backkey.ts). With nothing left to close the app
    // goes to the background with the model as it was: letting Android end the activity closed the model, and crashed on the
    // way out. Added after the framework's own Back, so this one is asked first.
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("!!(window.sketchcraftBack && window.sketchcraftBack())") { closed ->
          if (closed != "true") moveTaskToBack(true)
        }
      }
    })
  }
}
