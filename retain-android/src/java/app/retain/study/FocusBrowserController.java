package app.retain.study;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.text.TextUtils;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Locale;

/**
 * In-app Focus Browser overlay for mobile YouTube (Shorts hidden, plain thumbnails,
 * "Study in Retain" handoff) and social sites (greyscale ugly mode, roast banner, drift sync).
 */
public final class FocusBrowserController {

    private static final String TAG = "RetainFocusBrowser";
    private static final int BG_DARK = 0xFF121712;
    private static final int BAR_BG = 0xFF181E18;
    private static final int BORDER_COLOR = 0xFF2B332B;
    private static final int TEXT_PRIMARY = 0xFFEEF2EA;
    private static final int TEXT_MUTED = 0xFFA2ACA0;
    private static final int ACCENT_LIME = 0xFFD8FA78;
    private static final int ACCENT_TEXT = 0xFF121712;

    public interface HostCallbacks {
        void onStudyVideoSelected(String youtubeUrl);
        void onShowCustomView(View view, WebChromeClient.CustomViewCallback callback);
        void onHideCustomView();
    }

    private final Activity activity;
    private final RetainBridge bridge;
    private final HostCallbacks callbacks;

    private final LinearLayout container;
    private final TextView titleView;
    private final TextView studyButton;
    private WebView focusWebView;

    private boolean open = false;
    private String currentYoutubeVideoId = "";

    public FocusBrowserController(Activity activity, RetainBridge bridge, HostCallbacks callbacks) {
        this.activity = activity;
        this.bridge = bridge;
        this.callbacks = callbacks;

        this.container = new LinearLayout(activity);
        this.container.setOrientation(LinearLayout.VERTICAL);
        this.container.setBackgroundColor(BG_DARK);
        this.container.setVisibility(View.GONE);
        this.container.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout topBar = new LinearLayout(activity);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(BAR_BG);
        int padH = dp(10);
        int padV = dp(8);
        topBar.setPadding(padH, padV, padH, padV);
        topBar.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(50)));

        TextView backButton = new TextView(activity);
        backButton.setText("\u2190 Retain");
        backButton.setTextColor(TEXT_PRIMARY);
        backButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        backButton.setTypeface(Typeface.DEFAULT_BOLD);
        backButton.setPadding(dp(10), dp(6), dp(12), dp(6));
        backButton.setOnClickListener(v -> close());

        this.titleView = new TextView(activity);
        this.titleView.setText("Focus Mode");
        this.titleView.setTextColor(TEXT_MUTED);
        this.titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        this.titleView.setSingleLine(true);
        this.titleView.setEllipsize(TextUtils.TruncateAt.END);
        this.titleView.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        titleParams.setMarginStart(dp(4));
        titleParams.setMarginEnd(dp(8));
        this.titleView.setLayoutParams(titleParams);

        this.studyButton = new TextView(activity);
        this.studyButton.setText("Study in Retain");
        this.studyButton.setTextColor(ACCENT_TEXT);
        this.studyButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        this.studyButton.setTypeface(Typeface.DEFAULT_BOLD);
        this.studyButton.setPadding(dp(12), dp(7), dp(12), dp(7));
        GradientDrawable pill = new GradientDrawable();
        pill.setColor(ACCENT_LIME);
        pill.setCornerRadius(dp(16));
        this.studyButton.setBackground(pill);
        this.studyButton.setVisibility(View.GONE);
        this.studyButton.setOnClickListener(v -> {
            String vid = currentYoutubeVideoId;
            if (vid != null && !vid.isEmpty()) {
                close();
                callbacks.onStudyVideoSelected("https://www.youtube.com/watch?v=" + vid);
            }
        });

        topBar.addView(backButton);
        topBar.addView(this.titleView);
        topBar.addView(this.studyButton);

        View divider = new View(activity);
        divider.setBackgroundColor(BORDER_COLOR);
        divider.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        this.container.addView(topBar);
        this.container.addView(divider);
    }

    private WebView ensureWebView() {
        if (this.focusWebView != null) {
            return this.focusWebView;
        }
        WebView view = new WebView(activity);
        view.setBackgroundColor(BG_DARK);
        view.setLayoutParams(new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f));

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        String ua = settings.getUserAgentString();
        if (ua != null && ua.contains("; wv)")) {
            settings.setUserAgentString(ua.replace("; wv)", ")"));
        }

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(view, true);

        if ((activity.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        view.addJavascriptInterface(new FocusJsBridge(this), "RetainFocusHost");
        view.setWebViewClient(new FocusWebViewClient(this));
        view.setWebChromeClient(new FocusWebChromeClient(this));

        this.focusWebView = view;
        this.container.addView(view);
        return view;
    }

    public View getView() {
        return container;
    }

    public boolean isOpen() {
        return open;
    }

    public boolean canGoBack() {
        return open && focusWebView != null && focusWebView.canGoBack();
    }

    public void goBack() {
        if (open && focusWebView != null && focusWebView.canGoBack()) {
            focusWebView.goBack();
        }
    }

    public void open(String rawUrl, String mode) {
        String targetUrl = resolveTargetUrl(rawUrl, mode);
        if (targetUrl == null) {
            return;
        }
        currentYoutubeVideoId = "";
        studyButton.setVisibility(View.GONE);
        updateHeaderTitle(targetUrl);

        open = true;
        container.setVisibility(View.VISIBLE);
        WebView view = ensureWebView();
        view.onResume();
        view.loadUrl(targetUrl);
    }

    public void close() {
        if (!open) {
            return;
        }
        if (focusWebView != null) {
            focusWebView.evaluateJavascript(
                    "if(window.__retainFlushFocusDrift){window.__retainFlushFocusDrift();}",
                    null);
        }
        open = false;
        currentYoutubeVideoId = "";
        studyButton.setVisibility(View.GONE);
        container.setVisibility(View.GONE);
        releaseIdleResources();
    }

    public void releaseIdleResources() {
        if (focusWebView != null) {
            container.removeView(focusWebView);
            focusWebView.loadUrl("about:blank");
            focusWebView.clearHistory();
            focusWebView.destroy();
            focusWebView = null;
        }
    }

    public void onResume() {
        if (open && focusWebView != null) {
            focusWebView.onResume();
        }
    }

    public void onPause() {
        if (open && focusWebView != null) {
            focusWebView.evaluateJavascript(
                    "if(window.__retainFlushFocusDrift){window.__retainFlushFocusDrift();}",
                    null);
            focusWebView.onPause();
        }
    }

    public void destroy() {
        open = false;
        releaseIdleResources();
    }

    private static String resolveTargetUrl(String rawUrl, String mode) {
        String candidate = rawUrl != null ? rawUrl.trim() : "";
        if (candidate.isEmpty() && mode != null) {
            String m = mode.trim().toLowerCase(Locale.US);
            if ("youtube".equals(m)) {
                candidate = "https://m.youtube.com/";
            } else if ("instagram".equals(m)) {
                candidate = "https://www.instagram.com/";
            } else if ("facebook".equals(m)) {
                candidate = "https://www.facebook.com/";
            } else if ("x".equals(m) || "twitter".equals(m)) {
                candidate = "https://x.com/";
            } else if ("tiktok".equals(m)) {
                candidate = "https://www.tiktok.com/";
            } else if ("reddit".equals(m)) {
                candidate = "https://www.reddit.com/";
            }
        }
        if (candidate.isEmpty()) {
            return null;
        }
        try {
            Uri uri = Uri.parse(candidate);
            if (!"https".equalsIgnoreCase(uri.getScheme())) {
                return null;
            }
            if (!isAllowedFocusHost(uri.getHost())) {
                return null;
            }
            return candidate;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static boolean isAllowedFocusHost(String host) {
        if (host == null) {
            return false;
        }
        String h = host.toLowerCase(Locale.US);
        return h.equals("youtube.com") || h.endsWith(".youtube.com")
                || h.equals("youtu.be")
                || h.equals("youtube-nocookie.com") || h.endsWith(".youtube-nocookie.com")
                || h.equals("instagram.com") || h.endsWith(".instagram.com")
                || h.equals("facebook.com") || h.endsWith(".facebook.com")
                || h.equals("x.com") || h.endsWith(".x.com")
                || h.equals("twitter.com") || h.endsWith(".twitter.com")
                || h.equals("tiktok.com") || h.endsWith(".tiktok.com")
                || h.equals("reddit.com") || h.endsWith(".reddit.com");
    }

    private void updateHeaderTitle(String url) {
        try {
            String host = Uri.parse(url).getHost();
            if (host == null) {
                titleView.setText("Focus Mode");
                return;
            }
            String h = host.toLowerCase(Locale.US);
            if (h.contains("youtube") || h.equals("youtu.be")) {
                titleView.setText("YouTube Focus");
            } else if (h.contains("instagram")) {
                titleView.setText("Instagram \u00b7 Drift Guard");
            } else if (h.contains("facebook")) {
                titleView.setText("Facebook \u00b7 Drift Guard");
            } else if (h.contains("x.com") || h.contains("twitter")) {
                titleView.setText("X \u00b7 Drift Guard");
            } else if (h.contains("tiktok")) {
                titleView.setText("TikTok \u00b7 Drift Guard");
            } else if (h.contains("reddit")) {
                titleView.setText("Reddit \u00b7 Drift Guard");
            } else {
                titleView.setText("Focus Mode");
            }
        } catch (Exception ignored) {
            titleView.setText("Focus Mode");
        }
    }

    private void injectScriptsForUrl(String url) {
        if (!open || focusWebView == null || url == null || "about:blank".equals(url)) {
            return;
        }
        Uri uri;
        try {
            uri = Uri.parse(url);
        } catch (Exception ignored) {
            return;
        }
        String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.US) : "";
        if (host.contains("youtube") || "youtu.be".equals(host)) {
            focusWebView.evaluateJavascript(buildYoutubeFocusScript(), null);
        } else if (host.contains("instagram")
                || host.contains("facebook")
                || host.equals("x.com") || host.endsWith(".x.com")
                || host.contains("twitter")
                || host.contains("tiktok")
                || host.contains("reddit")) {
            focusWebView.evaluateJavascript(buildSocialUglyScript(), null);
        }
    }

    private void handleVideoChanged(final String videoId, final String title) {
        activity.runOnUiThread(() -> {
            if (!open) {
                return;
            }
            String cleanId = videoId != null ? videoId.trim() : "";
            currentYoutubeVideoId = cleanId;
            studyButton.setVisibility(cleanId.isEmpty() ? View.GONE : View.VISIBLE);
            if (title != null && !title.trim().isEmpty() && !cleanId.isEmpty()) {
                titleView.setText(title.replace(" - YouTube", "").trim());
            } else {
                titleView.setText("YouTube Focus");
            }
        });
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                activity.getResources().getDisplayMetrics()));
    }

    private static final class FocusJsBridge {
        private final FocusBrowserController controller;

        FocusJsBridge(FocusBrowserController controller) {
            this.controller = controller;
        }

        @JavascriptInterface
        public void onVideoChanged(String videoId, String title) {
            controller.handleVideoChanged(videoId, title);
        }

        @JavascriptInterface
        public void recordDrift(String site, int addSeconds) {
            if (site != null && addSeconds > 0) {
                controller.bridge.recordWebDrift(site, addSeconds);
            }
        }

        @JavascriptInterface
        public int getSiteBaseline(String site) {
            return controller.bridge.getSiteDriftSecondsToday(site);
        }

        @JavascriptInterface
        public String getSettingsJson() {
            return controller.bridge.getFocusSettingsJson();
        }
    }

    private static final class FocusWebViewClient extends WebViewClient {
        private final FocusBrowserController controller;

        FocusWebViewClient(FocusBrowserController controller) {
            this.controller = controller;
        }

        @SuppressWarnings("deprecation")
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            if (url == null || url.isEmpty() || "about:blank".equals(url)) {
                return false;
            }
            try {
                Uri uri = Uri.parse(url);
                String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.US) : "";
                if ("accounts.google.com".equals(host) || host.endsWith(".accounts.google.com") || "accounts.youtube.com".equals(host)) {
                    Toast.makeText(controller.activity, "Google blocks login inside embedded browsers. Retain works without signing in.", Toast.LENGTH_LONG).show();
                    return true;
                }
                if ("https".equalsIgnoreCase(uri.getScheme()) && isAllowedFocusHost(host)) {
                    controller.updateHeaderTitle(url);
                    return false;
                }
                Intent intent = new Intent(Intent.ACTION_VIEW, uri);
                controller.activity.startActivity(intent);
            } catch (Exception e) {
                Log.w(TAG, "Blocked or failed external navigation: " + url, e);
            }
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            controller.updateHeaderTitle(url);
            controller.injectScriptsForUrl(url);
        }
    }

    private static final class FocusWebChromeClient extends WebChromeClient {
        private final FocusBrowserController controller;

        FocusWebChromeClient(FocusBrowserController controller) {
            this.controller = controller;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            controller.callbacks.onShowCustomView(view, callback);
        }

        @Override
        public void onHideCustomView() {
            controller.callbacks.onHideCustomView();
        }

        @Override
        public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
            if (consoleMessage != null && consoleMessage.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                Log.e(TAG, consoleMessage.message());
            }
            return true;
        }
    }

    private static String buildYoutubeFocusScript() {
        return "(function(){"
                + "if(window.__retainYtFocusInit)return;"
                + "window.__retainYtFocusInit=true;"
                + "var settings={};"
                + "try{settings=JSON.parse(RetainFocusHost.getSettingsJson()||'{}');}catch(e){}"
                + "var noShorts=settings.no_shorts!==false;"
                + "var plainThumbs=settings.plain_thumbs!==false;"
                + "var SHORTS_CSS='"
                + "ytm-reel-shelf-renderer,ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2,"
                + "ytd-reel-shelf-renderer,ytd-rich-shelf-renderer[is-shorts],ytd-reel-item-renderer,"
                + "ytm-rich-section-renderer:has(a[href*=\"/shorts\"]),ytm-video-with-context-renderer:has(a[href*=\"/shorts/\"]),"
                + "ytm-compact-video-renderer:has(a[href*=\"/shorts/\"]),ytm-grid-video-renderer:has(a[href*=\"/shorts/\"]),"
                + "ytm-pivot-bar-item-renderer:has(a[href*=\"/shorts\"]),a[href^=\"/shorts/\"]{display:none!important;}';"
                + "if(noShorts){"
                + "  var st=document.getElementById('retain-yt-shorts-css')||document.createElement('style');"
                + "  st.id='retain-yt-shorts-css';st.textContent=SHORTS_CSS;"
                + "  (document.head||document.documentElement).appendChild(st);"
                + "}"
                + "var RE=/\\/vi(?:_webp)?\\/([\\w-]{11})\\/([^/?#]+)/;"
                + "var KIND=/^(?:default|mqdefault|hqdefault|sddefault|maxresdefault|hq720|oardefault|oar\\d|hq\\d|mq\\d|sd\\d|\\d|frame0)\\.(?:jpg|webp)$/;"
                + "var BASE='https://i.ytimg.com/vi/';"
                + "function parseThumb(u){var m=RE.exec(u||'');return m&&KIND.test(m[2])?{id:m[1],file:m[2]}:null;}"
                + "function useFrame(img,id,plans,i){"
                + "  if(i>=plans.length){img.dataset.rtSrc='';return;}"
                + "  var u=BASE+id+'/'+plans[i]+'.jpg';"
                + "  img.dataset.rtSrc=u;img.dataset.rtI=String(i);img.dataset.rtPlan=plans.join(',');"
                + "  img.removeAttribute('srcset');img.style.setProperty('object-fit','cover','important');img.src=u;"
                + "}"
                + "function fixImg(img){"
                + "  if(!plainThumbs)return;"
                + "  var src=img.getAttribute('src')||'';"
                + "  if(!src||img.dataset.rtSrc===src)return;"
                + "  var p=parseThumb(src);if(!p)return;"
                + "  var plans=/^oar/.test(p.file)?['oar2','hq2']:['sd2','hq2','mq2'];"
                + "  useFrame(img,p.id,plans,0);"
                + "}"
                + "function scanThumbs(root){"
                + "  if(!plainThumbs||!root||root.nodeType!==1)return;"
                + "  if(root.tagName==='IMG')fixImg(root);"
                + "  var imgs=root.querySelectorAll('img[src*=\"ytimg.com/vi\"]');"
                + "  for(var i=0;i<imgs.length;i++)fixImg(imgs[i]);"
                + "}"
                + "document.addEventListener('error',function(e){"
                + "  var img=e.target;if(!img||img.tagName!=='IMG'||!img.dataset.rtSrc||img.getAttribute('src')!==img.dataset.rtSrc)return;"
                + "  var p=parseThumb(img.dataset.rtSrc);if(!p)return;"
                + "  useFrame(img,p.id,(img.dataset.rtPlan||'').split(','),Number(img.dataset.rtI)+1);"
                + "},true);"
                + "document.addEventListener('load',function(e){"
                + "  var img=e.target;if(!img||img.tagName!=='IMG'||!img.dataset.rtSrc||img.getAttribute('src')!==img.dataset.rtSrc)return;"
                + "  if(img.naturalWidth&&img.naturalWidth<200){"
                + "    var p=parseThumb(img.dataset.rtSrc);if(!p)return;"
                + "    useFrame(img,p.id,(img.dataset.rtPlan||'').split(','),Number(img.dataset.rtI)+1);"
                + "  }"
                + "},true);"
                + "function extractVideoId(){"
                + "  var path=location.pathname;"
                + "  if(noShorts){var sm=/^\\/shorts\\/([\\w-]{11})/.exec(path);if(sm){location.replace('/watch?v='+sm[1]);return sm[1];}}"
                + "  if(path==='/watch'){return new URLSearchParams(location.search).get('v')||'';}"
                + "  var m=/^\\/shorts\\/([\\w-]{11})/.exec(path);if(m)return m[1];"
                + "  return '';"
                + "}"
                + "var lastId=null,lastTitle='';"
                + "function syncState(){"
                + "  if(noShorts){"
                + "    var tabs=document.querySelectorAll('ytm-pivot-bar-item-renderer,yt-tab-shape,tp-yt-paper-tab');"
                + "    for(var i=0;i<tabs.length;i++){"
                + "      if((tabs[i].textContent||'').trim()==='Shorts')tabs[i].style.setProperty('display','none','important');"
                + "    }"
                + "  }"
                + "  scanThumbs(document.documentElement);"
                + "  var vid=extractVideoId();"
                + "  var title=document.title||'';"
                + "  if(vid!==lastId||title!==lastTitle){"
                + "    lastId=vid;lastTitle=title;"
                + "    try{RetainFocusHost.onVideoChanged(vid,title);}catch(e){}"
                + "  }"
                + "}"
                + "try{new MutationObserver(function(list){"
                + "  for(var i=0;i<list.length;i++){"
                + "    var r=list[i];"
                + "    if(r.type==='childList'){for(var j=0;j<r.addedNodes.length;j++)scanThumbs(r.addedNodes[j]);}"
                + "    else if(r.target&&r.target.tagName==='IMG')fixImg(r.target);"
                + "  }"
                + "}).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});}catch(e){}"
                + "window.addEventListener('yt-navigate-finish',syncState);"
                + "window.addEventListener('popstate',syncState);"
                + "syncState();"
                + "setInterval(syncState,1000);"
                + "})();";
    }

    private static String buildSocialUglyScript() {
        return "(function(){"
                + "if(window.__retainUglyInit)return;"
                + "window.__retainUglyInit=true;"
                + "var SITES={instagram:/(^|\\.)instagram\\.com$/,facebook:/(^|\\.)facebook\\.com$/,x:/(^|\\.)(x|twitter)\\.com$/,tiktok:/(^|\\.)tiktok\\.com$/,reddit:/(^|\\.)reddit\\.com$/};"
                + "var site=null;for(var k in SITES){if(SITES[k].test(location.hostname)){site=k;break;}}"
                + "if(!site)return;"
                + "var SAFE={instagram:/^\\/direct/,facebook:/^\\/messages/,x:/^\\/(messages|i\\/chat)/,tiktok:/^\\/messages/,reddit:/^\\/(message|chat)/};"
                + "var NAME={instagram:'Instagram',facebook:'Facebook',x:'X',tiktok:'TikTok',reddit:'Reddit'}[site];"
                + "var settings={};try{settings=JSON.parse(RetainFocusHost.getSettingsJson()||'{}');}catch(e){}"
                + "var base=0;try{base=Number(RetainFocusHost.getSiteBaseline(site)||0);}catch(e){}"
                + "var sec=0,mine=0,n=0,pick=0;"
                + "var CSS='html.retain-ugly{filter:grayscale(1) contrast(.7)!important;}"
                + "html.retain-ugly *{font-family:\"Times New Roman\",Times,serif!important;letter-spacing:0!important;text-transform:none!important;animation:none!important;transition:none!important;}';"
                + "var ROAST=["
                + "[0,['You opened {s}. Nobody asked you to.','\"Just checking one thing.\" Sure.','The video you paused is still paused.']],"
                + "[2,['{m} minutes on {s}. Nothing here has paid you yet.','{m} minutes in. Your competition is reading docs right now.','You came for one thing. That was {m} minutes ago.']],"
                + "[10,['{m} minutes. That was a whole lesson, donated to {s}.','{m} minutes of other people\\'s lives. Yours is in Retain.','You could have finished a video. You chose {m} minutes of this.']],"
                + "[30,['{m} minutes today. {s} should be paying you a salary.','{m} minutes. You are now a full-time unpaid viewer.','Future you just asked what you did today. The answer is {m} minutes of {s}.']]"
                + "];"
                + "var NIGHT=['It is {t}. Tomorrow-you is already annoyed.','{t}, and you are still feeding {s}. Go back to Retain or go to sleep.'];"
                + "function here(){return !SAFE[site].test(location.pathname);}"
                + "function roast(){"
                + "  var m=Math.floor((base+mine)/60),d=new Date(),h=d.getHours(),lines=ROAST[0][1];"
                + "  for(var i=0;i<ROAST.length;i++){if(m>=ROAST[i][0])lines=ROAST[i][1];}"
                + "  if(h>=23||h<5)lines=lines.concat(NIGHT);"
                + "  var t=d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});"
                + "  return{line:lines[pick%lines.length].replace(/\\{m\\}/g,m).replace(/\\{s\\}/g,NAME).replace(/\\{t\\}/g,t),"
                + "         sub:(m<1?'Under a minute':m+' min')+' on '+NAME+' today, counted as drift.'};"
                + "}"
                + "function banner(on){"
                + "  var el=document.getElementById('retain-roast');"
                + "  if(!on){if(el)el.remove();return;}"
                + "  if(!el){"
                + "    el=document.createElement('div');el.id='retain-roast';"
                + "    try{el.setAttribute('popover','manual');}catch(e){}"
                + "    el.style.cssText='position:fixed;left:50%;top:18px;transform:translateX(-50%);width:min(92vw,460px);margin:0;border:0;z-index:2147483647;pointer-events:none;background:#14130f;color:#f6f1e6;text-align:left;padding:18px 20px;box-sizing:border-box;border-radius:16px;box-shadow:0 16px 42px rgba(0,0,0,.45);';"
                + "    el.innerHTML='<div style=\"font:600 10px/1 system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;opacity:.58;margin-bottom:8px\"></div><div style=\"font-family:Georgia,Times,serif;font-weight:600;font-size:20px;line-height:1.2\"></div><div style=\"margin-top:10px;font:12px/1.35 system-ui,sans-serif;opacity:.68\"></div>';"
                + "    document.documentElement.appendChild(el);"
                + "    try{if(el.showPopover&&!el.matches(':popover-open'))el.showPopover();}catch(e){}"
                + "  }"
                + "  var r=roast(),kids=el.children;"
                + "  if(kids[0].textContent!==NAME)kids[0].textContent=NAME;"
                + "  if(kids[1].textContent!==r.line)kids[1].textContent=r.line;"
                + "  if(kids[2].textContent!==r.sub)kids[2].textContent=r.sub;"
                + "}"
                + "function apply(){"
                + "  var on=settings.ugly_on!==false&&settings['ugly_'+site]!==false&&here();"
                + "  var root=document.documentElement;if(!root)return;"
                + "  if(on&&!document.getElementById('retain-ugly-css')){"
                + "    var s=document.createElement('style');s.id='retain-ugly-css';s.textContent=CSS;root.appendChild(s);"
                + "  }"
                + "  root.classList.toggle('retain-ugly',on);"
                + "  banner(on);"
                + "}"
                + "window.__retainFlushFocusDrift=function(){"
                + "  if(!sec)return;var add=sec;sec=0;"
                + "  try{RetainFocusHost.recordDrift(site,add);}catch(e){}"
                + "  base+=add;mine=0;"
                + "};"
                + "apply();"
                + "setInterval(function(){"
                + "  apply();"
                + "  if(here()&&document.visibilityState==='visible'){sec++;mine++;}"
                + "  if(n%15===14)pick++;"
                + "  if(++n%10===0)window.__retainFlushFocusDrift();"
                + "},1000);"
                + "window.addEventListener('pagehide',function(){window.__retainFlushFocusDrift();});"
                + "})();";
    }
}
