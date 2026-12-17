# deal_picker

Mobile web app that shows the latest deals from MongoDB `fs_graph.site_deals` (sorted by `Time` desc).
It is built to run full-screen inside an app (WebView / Trusted Web Activity) or as an installed PWA, so no native UI is needed.

## Run

```
npm install
npm start
```

Open http://localhost:3000. A desktop browser shows it inside a phone frame. Phones, tablets and WebViews get it full screen.

## How it works

- `server.js` caches the newest 300 deals in memory and checks the collection every `POLL_MINUTES` (default 5) for docs whose `Time` is newer than the newest one already seen.
- New deals are pushed to open apps over Server-Sent Events (`/api/stream`). If the user is at the top they appear right away, otherwise a "N new deals" pill and the bell badge show.
- Pull-to-refresh asks the server to check Mongo right away, at most once a minute (`/api/deals?since=…&fresh=1`).
- When the app returns from the background it catches up on anything it missed.
- Scrolling down loads older deals straight from Mongo (`/api/deals?before=<Time>`).
- Saved deals (♥) are kept on the device in localStorage.

### Search and similar products

Both use the search engine (`SEARCH_API_URL`, `POST {job_id, title}` → `similar_products: [{_id, score}]`).
The `_id`s point into the product catalog `price_graph`.

- `GET /api/search?q=…` powers the search bar: up to 30 best matches. It runs as you type (after a 600 ms pause) or on the keyboard's search key.
- `GET /api/similar?title=…&sid=…&pid=…` fills the "Similar products" row on every product page: the top 10 matches, without the product itself.
- The server sorts matches by score and keeps scores > 1 (0 / 0.5 are filler). It loads the products from `price_graph` and works out price history and lowest prices from its `data` field.
- Links: the affiliate link from `site_deals` when the product is there, else the stored `url`, else a store URL built from `pid` (`STORE_URL` in `server.js`). When none of these is possible, the buy button is hidden.
- Engine results are cached for 10 minutes per title, so the same search or product page does not call the engine again.

Config lives in `.env` (copy `.env.example` to `.env` and fill in the Mongo URI) (`MONGO_URI`, `MONGO_DB`, `MONGO_COLLECTION`, `CATALOG_COLLECTION`, `SEARCH_API_URL`, `PORT`, `POLL_MINUTES`).

## Going live

The app needs a public **HTTPS** URL. Android and iOS block plain `http://` in apps by default, and service workers need HTTPS.
For example, run `npm start` on a VPS with pm2 and put nginx + Let's Encrypt in front of it.
For nginx, turn off buffering on `/api/stream` (`proxy_buffering off;`) so live updates are not delayed.

## Wrapping it as an app

### Option A: Android Trusted Web Activity (cheapest, recommended for Android)

The site is already a PWA (manifest, icons, service worker), so Google's Bubblewrap can generate the Play Store app with no Android code:

```
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://YOUR-DOMAIN/manifest.webmanifest
bubblewrap build
```

Then serve the `assetlinks.json` it prints at `https://YOUR-DOMAIN/.well-known/assetlinks.json` (put it in `public/.well-known/`).
A TWA runs in Chrome, so it is faster than a WebView, and affiliate links open the Amazon/Flipkart apps by themselves.

### Option B: your own WebView shell

Android (Kotlin):

```kotlin
webView.settings.javaScriptEnabled = true
webView.settings.domStorageEnabled = true          // needed for "Saved" deals
webView.addJavascriptInterface(object {
    @JavascriptInterface
    fun openExternal(url: String) {                 // deal links -> store app / browser
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
    }
}, "DealPickerNative")
webView.webViewClient = object : WebViewClient() {
    override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
        if (r.url.host == "YOUR-DOMAIN") return false
        startActivity(Intent(Intent.ACTION_VIEW, r.url)); return true
    }
}
// Back button: closes the deal screen first, because the page uses history.pushState.
onBackPressedDispatcher.addCallback(this) {
    if (webView.canGoBack()) webView.goBack() else finish()
}
webView.loadUrl("https://YOUR-DOMAIN/")
```

iOS (WKWebView): register a script message handler named `openExternal` and call `UIApplication.shared.open(url)` in it.
Note that Apple can reject apps that are only a website wrapper (App Review guideline 4.2).

What the page already does for app use:
- full screen, respects the notch and gesture-bar safe areas
- no pinch-zoom, text selection, long-press menus or overscroll bounce
- deal links go through `DealPickerNative.openExternal` / `webkit.messageHandlers.openExternal` when available, and fall back to a normal link otherwise
- the hardware back button closes the deal screen
- pull-to-refresh, catch-up on resume, and an "offline" notice
