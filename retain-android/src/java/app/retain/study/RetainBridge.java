package app.retain.study;

import android.app.Activity;
import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Native Android bridge exposed to the Retain WebView as {@code window.RetainAndroid}.
 * Provides parallel HTTPS networking, atomic JSON storage, clipboard/share/external-URL utilities,
 * Android {@code ACTION_SEND} handoff, native UsageStats social drift tracking,
 * and the in-app Focus Browser.
 */
public final class RetainBridge {

    private static final int HTTP_TIMEOUT_MS = 20000;
    private static final int HTTP_POOL_SIZE = 4;
    private static final int READ_BUFFER_BYTES = 8192;
    private static final long TWELVE_HOURS_MS = 12L * 3600L * 1000L;

    private static final String[] TRACKED_APP_KEYS = {
            "instagram", "facebook", "x", "tiktok", "reddit", "youtube"
    };
    private static final String[] DRIFT_APP_KEYS = {
            "instagram", "facebook", "x", "tiktok", "reddit"
    };

    private final Context appContext;
    private final WeakReference<Activity> activityRef;
    private final WebView webView;
    private final ExecutorService httpExecutor;

    private final Object storageLock = new Object();
    private final File storageFile;
    private final File storageTempFile;
    private JSONObject storageCache;
    private long storageLastModified = 0L;
    private long storageLastLength = -1L;

    private final Object shareLock = new Object();
    private String pendingShare;

    private volatile FocusBrowserController focusBrowser;
    private volatile boolean destroyed = false;

    public RetainBridge(Activity activity, WebView webView) {
        this.appContext = activity.getApplicationContext();
        this.activityRef = new WeakReference<Activity>(activity);
        this.webView = webView;
        this.httpExecutor = Executors.newFixedThreadPool(HTTP_POOL_SIZE);
        File filesDir = appContext.getFilesDir();
        this.storageFile = new File(filesDir, "retain_storage.json");
        this.storageTempFile = new File(filesDir, "retain_storage.json.tmp");
    }

    public void setFocusBrowserController(FocusBrowserController controller) {
        this.focusBrowser = controller;
    }

    public void shutdown() {
        destroyed = true;
        httpExecutor.shutdownNow();
    }

    public void setPendingShare(String text) {
        if (text == null || text.trim().isEmpty()) {
            return;
        }
        synchronized (shareLock) {
            pendingShare = text;
        }
    }

    public String peekPendingShare() {
        synchronized (shareLock) {
            return pendingShare;
        }
    }

    public void clearPendingShareIfMatches(String expected) {
        if (expected == null) {
            return;
        }
        synchronized (shareLock) {
            if (expected.equals(pendingShare)) {
                pendingShare = null;
            }
        }
    }

    @JavascriptInterface
    public String consumePendingShare() {
        synchronized (shareLock) {
            String value = pendingShare;
            pendingShare = null;
            return value;
        }
    }

    @JavascriptInterface
    public void httpFetch(
            final String reqId,
            final String urlStr,
            final String method,
            final String headersJson,
            final String body) {
        final String safeReqId = reqId != null ? reqId : "";
        if (destroyed) {
            return;
        }
        httpExecutor.execute(() -> {
            JSONObject result = executeHttpRequest(urlStr, method, headersJson, body);
            deliverHttpResult(safeReqId, result);
        });
    }

    private JSONObject executeHttpRequest(
            String urlStr,
            String method,
            String headersJson,
            String body) {
        String safeUrl = urlStr != null ? urlStr.trim() : "";
        if (safeUrl.isEmpty()) {
            return buildErrorPayload(safeUrl, "Empty URL");
        }

        URL url;
        try {
            url = new URL(safeUrl);
        } catch (Exception e) {
            return buildErrorPayload(safeUrl, "Invalid URL: " + e.getMessage());
        }

        if (!"https".equalsIgnoreCase(url.getProtocol())
                || url.getHost() == null
                || url.getHost().isEmpty()) {
            return buildErrorPayload(safeUrl, "Only HTTPS URLs are permitted");
        }

        String httpMethod = (method == null || method.trim().isEmpty())
                ? "GET"
                : method.trim().toUpperCase(Locale.US);

        HttpURLConnection conn = null;
        InputStream responseStream = null;
        try {
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(httpMethod);
            conn.setConnectTimeout(HTTP_TIMEOUT_MS);
            conn.setReadTimeout(HTTP_TIMEOUT_MS);
            conn.setInstanceFollowRedirects(true);
            conn.setUseCaches(false);

            applyRequestHeaders(conn, headersJson);

            if (body != null && !"GET".equals(httpMethod) && !"HEAD".equals(httpMethod)) {
                byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(bodyBytes.length);
                OutputStream os = conn.getOutputStream();
                try {
                    os.write(bodyBytes);
                    os.flush();
                } finally {
                    os.close();
                }
            }

            int status = conn.getResponseCode();
            String statusText = conn.getResponseMessage();
            if (statusText == null) {
                statusText = "";
            }

            URL finalUrl = conn.getURL();
            String finalUrlStr = finalUrl != null ? finalUrl.toString() : safeUrl;
            if (finalUrl != null && !"https".equalsIgnoreCase(finalUrl.getProtocol())) {
                return buildErrorPayload(finalUrlStr, "Redirect to non-HTTPS URL blocked");
            }

            try {
                responseStream = conn.getInputStream();
            } catch (IOException ioe) {
                responseStream = conn.getErrorStream();
            }

            String responseBody = "";
            if (responseStream != null) {
                if ("gzip".equalsIgnoreCase(conn.getContentEncoding())) {
                    responseStream = new GZIPInputStream(responseStream);
                }
                responseBody = readUtf8Stream(responseStream);
            }

            JSONObject respHeaders = collectResponseHeaders(conn);
            JSONObject payload = new JSONObject();
            payload.put("ok", status >= 200 && status < 300);
            payload.put("status", status);
            payload.put("statusText", statusText);
            payload.put("headers", respHeaders);
            payload.put("body", responseBody);
            payload.put("url", finalUrlStr);
            return payload;
        } catch (Exception e) {
            String message = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            return buildErrorPayload(safeUrl, message);
        } finally {
            if (responseStream != null) {
                try {
                    responseStream.close();
                } catch (IOException ignored) {
                }
            }
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private static void applyRequestHeaders(HttpURLConnection conn, String headersJson)
            throws JSONException {
        if (headersJson == null || headersJson.trim().isEmpty()) {
            return;
        }
        JSONObject headers = new JSONObject(headersJson);
        Iterator<String> keys = headers.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            if (key == null) {
                continue;
            }
            String cleanKey = stripCrLf(key).trim();
            if (cleanKey.isEmpty()) {
                continue;
            }
            Object rawVal = headers.opt(key);
            String cleanVal = rawVal != null && rawVal != JSONObject.NULL
                    ? stripCrLf(String.valueOf(rawVal))
                    : "";
            conn.setRequestProperty(cleanKey, cleanVal);
        }
    }

    private static JSONObject collectResponseHeaders(HttpURLConnection conn) throws JSONException {
        JSONObject respHeaders = new JSONObject();
        Map<String, List<String>> headerFields = conn.getHeaderFields();
        if (headerFields == null) {
            return respHeaders;
        }
        for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
            String key = entry.getKey();
            List<String> values = entry.getValue();
            if (key == null || values == null || values.isEmpty()) {
                continue;
            }
            StringBuilder joined = new StringBuilder();
            for (int i = 0; i < values.size(); i++) {
                if (i > 0) {
                    joined.append(", ");
                }
                joined.append(values.get(i));
            }
            respHeaders.put(key.toLowerCase(Locale.US), joined.toString());
        }
        return respHeaders;
    }

    private static String readUtf8Stream(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[READ_BUFFER_BYTES];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static JSONObject buildErrorPayload(String url, String errorMessage) {
        JSONObject payload = new JSONObject();
        try {
            payload.put("ok", false);
            payload.put("status", 0);
            payload.put("statusText", errorMessage != null ? errorMessage : "Network error");
            payload.put("headers", new JSONObject());
            payload.put("body", "");
            payload.put("url", url != null ? url : "");
        } catch (JSONException ignored) {
        }
        return payload;
    }

    private void deliverHttpResult(String reqId, JSONObject payload) {
        if (destroyed) {
            return;
        }
        final String jsCall = "window.__retainHttpDone && window.__retainHttpDone("
                + quoteForJs(reqId)
                + ", JSON.parse("
                + quoteForJs(payload.toString())
                + "))";
        webView.post(() -> {
            if (!destroyed) {
                webView.evaluateJavascript(jsCall, null);
            }
        });
    }

    public static String quoteForJs(String value) {
        String quoted = JSONObject.quote(value != null ? value : "");
        return quoted.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    private static String stripCrLf(String value) {
        return value.replace("\r", "").replace("\n", "");
    }

    @JavascriptInterface
    public String storageGetAll() {
        synchronized (storageLock) {
            return loadStorageLocked().toString();
        }
    }

    @JavascriptInterface
    public void storageSet(final String patchJson) {
        if (patchJson == null || patchJson.trim().isEmpty()) {
            return;
        }
        synchronized (storageLock) {
            try {
                JSONObject current = loadStorageLocked();
                JSONObject patch = new JSONObject(patchJson);
                Iterator<String> keys = patch.keys();
                while (keys.hasNext()) {
                    String key = keys.next();
                    current.put(key, patch.get(key));
                }
                saveStorageLocked(current);
            } catch (JSONException ignored) {
            }
        }
    }

    @JavascriptInterface
    public void storageRemove(final String keysJson) {
        if (keysJson == null || keysJson.trim().isEmpty()) {
            return;
        }
        synchronized (storageLock) {
            JSONObject current = loadStorageLocked();
            String trimmed = keysJson.trim();
            if (trimmed.startsWith("[")) {
                try {
                    JSONArray keys = new JSONArray(trimmed);
                    for (int i = 0; i < keys.length(); i++) {
                        String key = keys.optString(i, null);
                        if (key != null) {
                            current.remove(key);
                        }
                    }
                } catch (JSONException ignored) {
                    return;
                }
            } else {
                current.remove(trimmed);
            }
            saveStorageLocked(current);
        }
    }

    @JavascriptInterface
    public void storageClear() {
        synchronized (storageLock) {
            storageCache = new JSONObject();
            saveStorageLocked(storageCache);
        }
    }

    private JSONObject loadStorageLocked() {
        if (!storageFile.exists()) {
            if (storageCache == null || storageLastLength >= 0L) {
                storageCache = new JSONObject();
                storageLastModified = 0L;
                storageLastLength = -1L;
            }
            return storageCache;
        }
        long diskModified = storageFile.lastModified();
        long diskLength = storageFile.length();
        if (storageCache != null && diskModified == storageLastModified && diskLength == storageLastLength) {
            return storageCache;
        }
        FileInputStream fis = null;
        try {
            fis = new FileInputStream(storageFile);
            String raw = readUtf8Stream(fis).trim();
            storageCache = raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
            storageLastModified = diskModified;
            storageLastLength = diskLength;
        } catch (Exception ignored) {
            storageCache = new JSONObject();
            storageLastModified = 0L;
            storageLastLength = -1L;
        } finally {
            if (fis != null) {
                try {
                    fis.close();
                } catch (IOException ignored) {
                }
            }
        }
        return storageCache;
    }

    private void saveStorageLocked(JSONObject data) {
        byte[] bytes = data.toString().getBytes(StandardCharsets.UTF_8);
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(storageTempFile, false);
            fos.write(bytes);
            fos.flush();
            fos.getFD().sync();
            fos.close();
            fos = null;
            if (!storageTempFile.renameTo(storageFile)) {
                writeDirectFallback(bytes);
            }
        } catch (IOException ignored) {
            writeDirectFallback(bytes);
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (IOException ignored) {
                }
            }
        }
        if (storageFile.exists()) {
            storageLastModified = storageFile.lastModified();
            storageLastLength = storageFile.length();
        }
    }

    private void writeDirectFallback(byte[] bytes) {
        FileOutputStream fos = null;
        try {
            fos = new FileOutputStream(storageFile, false);
            fos.write(bytes);
            fos.flush();
        } catch (IOException ignored) {
        } finally {
            if (fos != null) {
                try {
                    fos.close();
                } catch (IOException ignored) {
                }
            }
        }
    }

    void recordWebDrift(String site, int addSeconds) {
        if (site == null || site.isEmpty() || addSeconds <= 0) {
            return;
        }
        String dayKey = "d:" + todayString();
        int updatedTotalDrift;
        int updatedSiteDrift;
        synchronized (storageLock) {
            try {
                JSONObject current = loadStorageLocked();
                JSONObject day = current.optJSONObject(dayKey);
                if (day == null) {
                    day = new JSONObject();
                    day.put("learn", 0);
                    day.put("drift", 0);
                    day.put("vids", new JSONObject());
                }
                int newDrift = day.optInt("drift", 0) + addSeconds;
                day.put("drift", newDrift);
                JSONObject sites = day.optJSONObject("sites");
                if (sites == null) {
                    sites = new JSONObject();
                }
                int newSite = sites.optInt(site, 0) + addSeconds;
                sites.put(site, newSite);
                day.put("sites", sites);
                current.put(dayKey, day);
                saveStorageLocked(current);
                updatedTotalDrift = newDrift;
                updatedSiteDrift = newSite;
            } catch (JSONException e) {
                return;
            }
        }
        if (!destroyed) {
            final String jsCall = "window.__retainOnDriftUpdated && window.__retainOnDriftUpdated("
                    + quoteForJs(site) + ", " + updatedSiteDrift + ", " + updatedTotalDrift + ")";
            webView.post(() -> {
                if (!destroyed) {
                    webView.evaluateJavascript(jsCall, null);
                }
            });
        }
    }

    int getSiteDriftSecondsToday(String site) {
        if (site == null || site.isEmpty()) {
            return 0;
        }
        String dayKey = "d:" + todayString();
        synchronized (storageLock) {
            JSONObject current = loadStorageLocked();
            JSONObject day = current.optJSONObject(dayKey);
            if (day == null) {
                return 0;
            }
            JSONObject sites = day.optJSONObject("sites");
            return sites != null ? sites.optInt(site, 0) : 0;
        }
    }

    String getFocusSettingsJson() {
        synchronized (storageLock) {
            JSONObject current = loadStorageLocked();
            JSONObject settings = current.optJSONObject("settings");
            return settings != null ? settings.toString() : "{}";
        }
    }

    private static String todayString() {
        Calendar cal = Calendar.getInstance();
        return String.format(
                Locale.US,
                "%04d-%02d-%02d",
                cal.get(Calendar.YEAR),
                cal.get(Calendar.MONTH) + 1,
                cal.get(Calendar.DAY_OF_MONTH));
    }

    @JavascriptInterface
    public boolean hasUsageAccess() {
        AppOpsManager appOps = (AppOpsManager) appContext.getSystemService(Context.APP_OPS_SERVICE);
        if (appOps == null) {
            return false;
        }
        int mode = appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                android.os.Process.myUid(),
                appContext.getPackageName());
        if (mode == AppOpsManager.MODE_DEFAULT) {
            return appContext.checkCallingOrSelfPermission("android.permission.PACKAGE_USAGE_STATS")
                    == PackageManager.PERMISSION_GRANTED;
        }
        return mode == AppOpsManager.MODE_ALLOWED;
    }

    @JavascriptInterface
    public void openUsageAccessSettings() {
        webView.post(() -> {
            Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivitySafe(intent);
        });
    }

    @JavascriptInterface
    public boolean hasOverlayPermission() {
        return Settings.canDrawOverlays(appContext);
    }

    @JavascriptInterface
    public void openOverlayPermissionSettings() {
        webView.post(() -> {
            Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + appContext.getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivitySafe(intent);
        });
    }

    @JavascriptInterface
    public void openDigitalWellbeing() {
        webView.post(() -> {
            PackageManager pm = appContext.getPackageManager();
            Intent intent = null;
            if (pm != null) {
                intent = pm.getLaunchIntentForPackage("com.samsung.android.forest");
                if (intent == null) {
                    intent = pm.getLaunchIntentForPackage("com.google.android.apps.wellbeing");
                }
            }
            if (intent == null) {
                intent = new Intent(Settings.ACTION_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivitySafe(intent);
        });
    }

    @JavascriptInterface
    public boolean isDriftGuardRunning() {
        return DriftGuardService.isRunning();
    }

    public void ensureGuardRunningIfPermitted() {
        if (!hasUsageAccess() || !hasOverlayPermission() || DriftGuardService.isRunning()) {
            return;
        }
        boolean pausedByUser = false;
        synchronized (storageLock) {
            JSONObject current = loadStorageLocked();
            JSONObject settings = current.optJSONObject("settings");
            if (settings != null && settings.optBoolean("guard_paused", false)) {
                pausedByUser = true;
            }
        }
        if (!pausedByUser) {
            setDriftGuardEnabled(true);
        }
    }

    @JavascriptInterface
    public boolean setDriftGuardEnabled(final boolean enabled) {
        if (enabled && (!hasUsageAccess() || !hasOverlayPermission())) {
            return false;
        }
        webView.post(() -> {
            Intent svc = new Intent(appContext, DriftGuardService.class);
            svc.setAction(enabled ? DriftGuardService.ACTION_START : DriftGuardService.ACTION_STOP);
            try {
                if (enabled && android.os.Build.VERSION.SDK_INT >= 26) {
                    appContext.startForegroundService(svc);
                } else {
                    appContext.startService(svc);
                }
            } catch (Exception ignored) {
            }
        });
        return true;
    }

    @JavascriptInterface
    public void reloadDriftGuardSettings() {
        if (!DriftGuardService.isRunning()) {
            return;
        }
        webView.post(() -> {
            Intent svc = new Intent(appContext, DriftGuardService.class);
            svc.setAction(DriftGuardService.ACTION_RELOAD);
            try {
                appContext.startService(svc);
            } catch (Exception ignored) {
            }
        });
    }

    @JavascriptInterface
    public String getNativeAppUsageToday() {
        boolean granted = hasUsageAccess();
        Map<String, Long> msByApp = new HashMap<String, Long>();
        for (String key : TRACKED_APP_KEYS) {
            msByApp.put(key, 0L);
        }

        if (granted) {
            UsageStatsManager usm = (UsageStatsManager)
                    appContext.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm != null) {
                Calendar cal = Calendar.getInstance();
                cal.set(Calendar.HOUR_OF_DAY, 0);
                cal.set(Calendar.MINUTE, 0);
                cal.set(Calendar.SECOND, 0);
                cal.set(Calendar.MILLISECOND, 0);
                long startOfDayMs = cal.getTimeInMillis();
                long nowMs = System.currentTimeMillis();

                UsageEvents events = usm.queryEvents(startOfDayMs - TWELVE_HOURS_MS, nowMs);
                if (events != null) {
                    UsageEvents.Event event = new UsageEvents.Event();
                    String activePkg = null;
                    long activeStartMs = 0L;

                    while (events.hasNextEvent()) {
                        if (!events.getNextEvent(event)) {
                            break;
                        }
                        String pkg = event.getPackageName();
                        long ts = event.getTimeStamp();
                        int type = event.getEventType();

                        if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                            if (activePkg != null && !activePkg.equals(pkg)) {
                                addUsageInterval(msByApp, activePkg, activeStartMs, ts, startOfDayMs, nowMs);
                            }
                            if (!pkg.equals(activePkg)) {
                                activePkg = pkg;
                                activeStartMs = ts;
                            }
                        } else if (type == UsageEvents.Event.MOVE_TO_BACKGROUND) {
                            if (pkg.equals(activePkg)) {
                                addUsageInterval(msByApp, activePkg, activeStartMs, ts, startOfDayMs, nowMs);
                                activePkg = null;
                                activeStartMs = 0L;
                            }
                        }
                    }

                    if (activePkg != null && appKeyForPackage(activePkg) != null) {
                        addUsageInterval(msByApp, activePkg, activeStartMs, nowMs, startOfDayMs, nowMs);
                    }
                }
            }
        }

        JSONObject appsJson = new JSONObject();
        JSONObject result = new JSONObject();
        long driftTotalSec = 0L;
        try {
            for (String key : TRACKED_APP_KEYS) {
                long sec = msByApp.get(key) / 1000L;
                appsJson.put(key, sec);
            }
            for (String driftKey : DRIFT_APP_KEYS) {
                driftTotalSec += (msByApp.get(driftKey) / 1000L);
            }
            result.put("granted", granted);
            result.put("driftTotalSec", driftTotalSec);
            result.put("apps", appsJson);
        } catch (JSONException ignored) {
        }
        return result.toString();
    }

    private static void addUsageInterval(
            Map<String, Long> msByApp,
            String pkg,
            long startMs,
            long endMs,
            long windowStartMs,
            long windowEndMs) {
        String appKey = appKeyForPackage(pkg);
        if (appKey == null) {
            return;
        }
        long clampedStart = Math.max(startMs, windowStartMs);
        long clampedEnd = Math.min(endMs, windowEndMs);
        if (clampedEnd > clampedStart) {
            long prev = msByApp.get(appKey);
            msByApp.put(appKey, prev + (clampedEnd - clampedStart));
        }
    }

    private static String appKeyForPackage(String pkg) {
        if ("com.instagram.android".equals(pkg)) {
            return "instagram";
        }
        if ("com.facebook.katana".equals(pkg) || "com.facebook.lite".equals(pkg)) {
            return "facebook";
        }
        if ("com.twitter.android".equals(pkg)) {
            return "x";
        }
        if ("com.zhiliaoapp.musically".equals(pkg) || "com.ss.android.ugc.trill".equals(pkg)) {
            return "tiktok";
        }
        if ("com.reddit.frontpage".equals(pkg)) {
            return "reddit";
        }
        if ("com.google.android.youtube".equals(pkg)) {
            return "youtube";
        }
        return null;
    }

    @JavascriptInterface
    public void openFocusBrowser(final String url, final String mode) {
        final FocusBrowserController controller = this.focusBrowser;
        if (controller == null) {
            return;
        }
        webView.post(() -> {
            if (!destroyed) {
                controller.open(url, mode);
            }
        });
    }

    @JavascriptInterface
    public void closeFocusBrowser() {
        final FocusBrowserController controller = this.focusBrowser;
        if (controller == null) {
            return;
        }
        webView.post(() -> {
            if (!destroyed) {
                controller.close();
            }
        });
    }

    @JavascriptInterface
    public void copyText(final String text) {
        webView.post(() -> {
            ClipboardManager clipboard = (ClipboardManager)
                    appContext.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                ClipData clip = ClipData.newPlainText("Retain", text != null ? text : "");
                clipboard.setPrimaryClip(clip);
            }
        });
    }

    @JavascriptInterface
    public void shareText(final String title, final String text) {
        webView.post(() -> {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            if (title != null && !title.trim().isEmpty()) {
                sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
            }
            sendIntent.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
            String chooserTitle = (title != null && !title.trim().isEmpty()) ? title : "Share";
            Intent chooser = Intent.createChooser(sendIntent, chooserTitle);
            startActivitySafe(chooser);
        });
    }

    @JavascriptInterface
    public void openExternalUrl(final String url) {
        if (url == null || url.trim().isEmpty()) {
            return;
        }
        final Uri uri;
        try {
            uri = Uri.parse(url.trim());
        } catch (Exception ignored) {
            return;
        }
        String scheme = uri.getScheme();
        if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
            return;
        }
        webView.post(() -> {
            Intent viewIntent = new Intent(Intent.ACTION_VIEW, uri);
            startActivitySafe(viewIntent);
        });
    }

    private void startActivitySafe(Intent intent) {
        try {
            Activity activity = activityRef.get();
            if (activity != null && !activity.isFinishing()) {
                activity.startActivity(intent);
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                appContext.startActivity(intent);
            }
        } catch (Exception ignored) {
        }
    }
}
