# Keep WebView @JavascriptInterface bridge methods intact under R8.
-keepattributes JavascriptInterface
-keepclassmembers class com.dealpicker.app.DealPickerBridge {
    @android.webkit.JavascriptInterface <methods>;
}
