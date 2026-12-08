package app.retain.study;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.Locale;

/**
 * Single-activity dark WebView host for Retain.
 * Serves bundled assets from the virtual HTTPS origin {@code https://app.retain.study/},
 * wires {@link RetainBridge}, hosts {@link FocusBrowserController}, supports fullscreen
 * embedded YouTube playback, and forwards {@code ACTION_SEND} shares.
 */
public class MainActivity extends Activity {

    private static final String TAG = "RetainMainActivity";
    private static final String VIRTUAL_HOST = "app.retain.study";
    private static final String VIRTUAL_ORIGIN = "https://app.retain.study/";
    private static final String ENTRY_URL = VIRTUAL_ORIGIN + "index.html";
    private static final int BACKGROUND_COLOR = 0xFF121712;

    private FrameLayout rootLayout;
    private FrameLayout fullscreenContainer;
    private WebView webView;
    private RetainBridge bridge;
    private FocusBrowserController focusBrowser;

    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private RetainWebChromeClient chromeClient;
    private boolean pageLoaded = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(BACKGROUND_COLOR);
        rootLayout.setFitsSystemWindows(true);

        webView = new WebView(this);
        webView.setBackgroundColor(BACKGROUND_COLOR);
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        fullscreenContainer = new FrameLayout(this);
        fullscreenContainer.setBackgroundColor(BACKGROUND_COLOR);
        fullscreenContainer.setVisibility(View.GONE);
        fullscreenContainer.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        configureWebViewSettings(webView.getSettings());
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        bridge = new RetainBridge(this, webView);
        webView.addJavascriptInterface(bridge, "RetainAndroid");

        chromeClient = new RetainWebChromeClient(this);
        webView.setWebChromeClient(chromeClient);
        webView.setWebViewClient(new RetainWebViewClient(this));

        focusBrowser = new FocusBrowserController(this, bridge, new FocusHostCallbacks(this));
        bridge.setFocusBrowserController(focusBrowser);

        rootLayout.addView(webView);
        rootLayout.addView(focusBrowser.getView());
        rootLayout.addView(fullscreenContainer);
        setContentView(rootLayout);

        handleIncomingIntent(getIntent());
        webView.loadUrl(ENTRY_URL);
    }

    private static void configureWebViewSettings(WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        String ua = settings.getUserAgentString();
        if (ua != null && ua.contains("; wv)")) {
            settings.setUserAgentString(ua.replace("; wv)", ")"));
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_MODERATE) {
            if (focusBrowser != null && !focusBrowser.isOpen()) {
                focusBrowser.releaseIdleResources();
            }
            if (webView != null) {
                webView.clearCache(false);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void handleIncomingIntent(Intent intent) {
        String shared = extractSharedText(intent);
        if (shared == null || shared.trim().isEmpty()) {
            return;
        }
        if (focusBrowser != null && focusBrowser.isOpen()) {
            focusBrowser.close();
        }
        bridge.setPendingShare(shared);
        if (pageLoaded) {
            dispatchPendingShareIfReady();
        }
    }

    private static String extractSharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) {
            return null;
        }
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (text != null && !text.trim().isEmpty()) {
            return text;
        }
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (subject != null && !subject.trim().isEmpty()) {
            return subject;
        }
        ClipData clipData = intent.getClipData();
        if (clipData != null && clipData.getItemCount() > 0) {
            CharSequence clipText = clipData.getItemAt(0).getText();
            if (clipText != null && clipText.length() > 0) {
                return clipText.toString();
            }
        }
        return null;
    }

    private void dispatchPendingShareIfReady() {
        final String pending = bridge.peekPendingShare();
        if (pending == null || pending.trim().isEmpty() || webView == null) {
            return;
        }
        String script = "(function(v){"
                + "if(typeof window.__retainHandleShare==='function'){"
                + "window.__retainHandleShare(v);return '1';"
                + "}"
                + "return '0';"
                + "})(" + RetainBridge.quoteForJs(pending) + ")";
        webView.evaluateJavascript(script, value -> {
            if ("\"1\"".equals(value)) {
                bridge.clearPendingShareIfMatches(pending);
            }
        });
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            chromeClient.onHideCustomView();
            return;
        }
        if (focusBrowser != null && focusBrowser.isOpen()) {
            if (focusBrowser.canGoBack()) {
                focusBrowser.goBack();
            } else {
                focusBrowser.close();
            }
            return;
        }
        if (webView != null && pageLoaded) {
            webView.evaluateJavascript(
                    "(function(){try{if(typeof window.__retainHandleBack==='function'){return window.__retainHandleBack()?'1':'0';}}catch(e){}return '0';})()",
                    value -> {
                        if (!"\"1\"".equals(value) && !"true".equals(value)) {
                            if (!isFinishing()) {
                                MainActivity.super.onBackPressed();
                            }
                        }
                    });
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            if (pageLoaded) {
                webView.evaluateJavascript("window.__retainOnResume && window.__retainOnResume();", null);
            }
        }
        if (focusBrowser != null) {
            focusBrowser.onResume();
        }
        if (bridge != null) {
            bridge.ensureGuardRunningIfPermitted();
        }
    }

    @Override
    protected void onPause() {
        if (focusBrowser != null) {
            focusBrowser.onPause();
        }
        if (webView != null) {
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (customView != null) {
            chromeClient.onHideCustomView();
        }
        if (focusBrowser != null) {
            rootLayout.removeView(focusBrowser.getView());
            focusBrowser.destroy();
            focusBrowser = null;
        }
        if (bridge != null) {
            bridge.shutdown();
        }
        if (webView != null) {
            rootLayout.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private void onMainPageFinished(String url) {
        if (url != null && url.startsWith(VIRTUAL_ORIGIN)) {
            pageLoaded = true;
            dispatchPendingShareIfReady();
        }
    }

    private void onStudyVideoSelected(String youtubeUrl) {
        bridge.setPendingShare(youtubeUrl);
        if (pageLoaded) {
            dispatchPendingShareIfReady();
        }
    }

    private WebResourceResponse interceptVirtualOrigin(Uri uri) {
        if (uri == null
                || !"https".equalsIgnoreCase(uri.getScheme())
                || !VIRTUAL_HOST.equalsIgnoreCase(uri.getHost())) {
            return null;
        }
        String rawPath = uri.getPath();
        String assetPath;
        if (rawPath == null || rawPath.isEmpty() || "/".equals(rawPath)) {
            assetPath = "index.html";
        } else {
            assetPath = rawPath.startsWith("/") ? rawPath.substring(1) : rawPath;
            if (assetPath.endsWith("/")) {
                assetPath = assetPath + "index.html";
            }
        }

        if (assetPath.isEmpty()
                || assetPath.contains("..")
                || assetPath.contains("\\")
                || assetPath.startsWith("/")) {
            return notFoundResponse();
        }

        try {
            InputStream stream = getAssets().open(assetPath);
            return new WebResourceResponse(guessMimeType(assetPath), "UTF-8", stream);
        } catch (IOException e) {
            return notFoundResponse();
        }
    }

    private static WebResourceResponse notFoundResponse() {
        return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                404,
                "Not Found",
                Collections.<String, String>emptyMap(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) {
            return "text/html";
        }
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) {
            return "application/javascript";
        }
        if (lower.endsWith(".css")) {
            return "text/css";
        }
        if (lower.endsWith(".json")) {
            return "application/json";
        }
        if (lower.endsWith(".svg")) {
            return "image/svg+xml";
        }
        if (lower.endsWith(".png")) {
            return "image/png";
        }
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
            return "image/jpeg";
        }
        if (lower.endsWith(".webp")) {
            return "image/webp";
        }
        if (lower.endsWith(".woff2")) {
            return "font/woff2";
        }
        return "application/octet-stream";
    }

    private void showCustomView(View view, WebChromeClient.CustomViewCallback callback) {
        if (customView != null) {
            callback.onCustomViewHidden();
            return;
        }
        customView = view;
        customViewCallback = callback;
        webView.setVisibility(View.GONE);
        if (focusBrowser != null && focusBrowser.isOpen()) {
            focusBrowser.getView().setVisibility(View.GONE);
        }
        fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        fullscreenContainer.setVisibility(View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private void hideCustomView() {
        if (customView == null) {
            return;
        }
        fullscreenContainer.setVisibility(View.GONE);
        fullscreenContainer.removeView(customView);
        customView = null;
        webView.setVisibility(View.VISIBLE);
        if (focusBrowser != null && focusBrowser.isOpen()) {
            focusBrowser.getView().setVisibility(View.VISIBLE);
        }
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
        if (customViewCallback != null) {
            customViewCallback.onCustomViewHidden();
            customViewCallback = null;
        }
    }

    private static boolean isAllowedInAppUrl(String url) {
        Uri uri;
        try {
            uri = Uri.parse(url);
        } catch (Exception e) {
            return false;
        }
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme)) {
            return false;
        }
        String host = uri.getHost();
        if (host == null) {
            return false;
        }
        String lowerHost = host.toLowerCase(Locale.US);
        if (VIRTUAL_HOST.equals(lowerHost)) {
            return true;
        }
        String path = uri.getPath();
        if (path == null) {
            return false;
        }
        boolean isYoutubeHost = "youtube.com".equals(lowerHost)
                || "www.youtube.com".equals(lowerHost)
                || "m.youtube.com".equals(lowerHost)
                || "youtube-nocookie.com".equals(lowerHost)
                || "www.youtube-nocookie.com".equals(lowerHost);
        return isYoutubeHost && path.startsWith("/embed/");
    }

    private void openExternalUri(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (Exception e) {
            Log.w(TAG, "Unable to open external URL: " + url, e);
        }
    }

    private static final class FocusHostCallbacks implements FocusBrowserController.HostCallbacks {
        private final MainActivity activity;

        FocusHostCallbacks(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public void onStudyVideoSelected(String youtubeUrl) {
            activity.onStudyVideoSelected(youtubeUrl);
        }

        @Override
        public void onShowCustomView(View view, WebChromeClient.CustomViewCallback callback) {
            activity.showCustomView(view, callback);
        }

        @Override
        public void onHideCustomView() {
            activity.hideCustomView();
        }
    }

    private static final class RetainWebViewClient extends WebViewClient {
        private final MainActivity activity;

        RetainWebViewClient(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri uri = request != null ? request.getUrl() : null;
            return activity.interceptVirtualOrigin(uri);
        }

        @SuppressWarnings("deprecation")
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, String url) {
            if (url == null) {
                return null;
            }
            try {
                return activity.interceptVirtualOrigin(Uri.parse(url));
            } catch (Exception e) {
                return null;
            }
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (url == null || url.isEmpty()) {
                return false;
            }
            if (url.startsWith("file://")
                    || "about:blank".equals(url)
                    || url.startsWith("data:")) {
                return false;
            }
            if (isAllowedInAppUrl(url)) {
                return false;
            }
            activity.openExternalUri(url);
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            activity.onMainPageFinished(url);
        }
    }

    private static final class RetainWebChromeClient extends WebChromeClient {
        private final MainActivity activity;

        RetainWebChromeClient(MainActivity activity) {
            this.activity = activity;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            activity.showCustomView(view, callback);
        }

        @Override
        public void onHideCustomView() {
            activity.hideCustomView();
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
            if (consoleMessage == null) {
                return false;
            }
            String formatted = consoleMessage.message()
                    + " (" + consoleMessage.sourceId()
                    + ":" + consoleMessage.lineNumber() + ")";
            ConsoleMessage.MessageLevel level = consoleMessage.messageLevel();
            if (level == ConsoleMessage.MessageLevel.ERROR) {
                Log.e(TAG, formatted);
            } else if (level == ConsoleMessage.MessageLevel.WARNING) {
                Log.w(TAG, formatted);
            } else {
                Log.d(TAG, formatted);
            }
            return true;
        }
    }
}
