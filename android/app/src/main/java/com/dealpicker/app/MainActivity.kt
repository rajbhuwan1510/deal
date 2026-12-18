package com.dealpicker.app

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView

private enum class PageState {
    Loading,
    Ready,
    Error,
}

private class DealPickerBridge(
    private val onOpenExternal: (String) -> Unit,
) {
    @JavascriptInterface
    fun openExternal(url: String) {
        onOpenExternal(url)
    }
}

private fun openUrlExternally(context: Context, rawUrl: String) {
    val uri = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: return
    val scheme = uri.scheme?.lowercase() ?: return
    if (scheme != "http" && scheme != "https") return
    try {
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        // No browser or store app installed to handle the URL.
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme {
                DealPickerWebApp(siteUrl = BuildConfig.SITE_URL)
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun DealPickerWebApp(siteUrl: String) {
    val context = LocalContext.current
    val siteHost = remember(siteUrl) { Uri.parse(siteUrl).host.orEmpty() }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var canGoBack by remember { mutableStateOf(false) }
    var pageState by remember { mutableStateOf(PageState.Loading) }
    var errorMessage by remember { mutableStateOf("Check your internet connection and try again.") }

    BackHandler(enabled = canGoBack) {
        webViewRef?.goBack()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing),
    ) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                WebView(ctx).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.databaseEnabled = true
                    settings.loadsImagesAutomatically = true
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW

                    addJavascriptInterface(
                        DealPickerBridge { url -> openUrlExternally(ctx, url) },
                        "DealPickerNative",
                    )

                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: WebResourceRequest?,
                        ): Boolean {
                            val targetUri = request?.url ?: return false
                            if (targetUri.host == siteHost) return false
                            openUrlExternally(ctx, targetUri.toString())
                            return true
                        }

                        override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                            if (pageState != PageState.Ready) {
                                pageState = PageState.Loading
                            }
                            canGoBack = view?.canGoBack() == true
                        }

                        override fun onPageFinished(view: WebView?, url: String?) {
                            if (pageState != PageState.Error) {
                                pageState = PageState.Ready
                            }
                            canGoBack = view?.canGoBack() == true
                        }

                        override fun onReceivedError(
                            view: WebView?,
                            request: WebResourceRequest?,
                            error: WebResourceError?,
                        ) {
                            if (request?.isForMainFrame == true) {
                                errorMessage = error?.description?.toString()
                                    ?.takeIf { it.isNotBlank() }
                                    ?: "Check your internet connection and try again."
                                pageState = PageState.Error
                            }
                        }
                    }

                    loadUrl(siteUrl)
                    webViewRef = this
                }
            },
        )

        when (pageState) {
            PageState.Loading -> DealPickerLoadingOverlay()
            PageState.Error -> DealPickerErrorOverlay(
                message = errorMessage,
                onRetry = {
                    pageState = PageState.Loading
                    webViewRef?.reload()
                },
            )
            PageState.Ready -> Unit
        }
    }
}
