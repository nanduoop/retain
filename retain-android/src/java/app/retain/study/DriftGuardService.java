package app.retain.study;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.Calendar;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

/**
 * Lightweight background guard service (no WebView) that monitors foreground
 * distracting social apps via UsageStatsManager and draws a full-screen roast
 * blocker overlay over them when enabled.
 */
public final class DriftGuardService extends Service {

    public static final String ACTION_START = "app.retain.study.START_GUARD";
    public static final String ACTION_STOP = "app.retain.study.STOP_GUARD";
    public static final String ACTION_RELOAD = "app.retain.study.RELOAD_GUARD";

    private static final String TAG = "RetainDriftGuard";
    private static final String CHANNEL_ID = "retain_drift_guard";
    private static final int NOTIFICATION_ID = 4102;
    private static final long POLL_MS = 1500L;
    private static final long SNOOZE_MS = 120000L;

    private static volatile boolean running = false;

    private Handler handler;
    private WindowManager windowManager;
    private UsageStatsManager usageStats;

    private View overlayView;
    private TextView badgeView;
    private TextView headlineView;
    private TextView subView;
    private TextView snoozeButton;

    private String activeForegroundPkg = "";
    private long lastEventScanMs = 0L;
    private long lastSettingsLoadMs = 0L;
    private JSONObject cachedSettings = new JSONObject();
    private final Map<String, Long> snoozeUntilByApp = new HashMap<String, Long>();
    private String currentOverlayApp = "";
    private int roastTick = 0;

    private final Runnable pollTask = new PollRunnable(this);

    public static boolean isRunning() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        handler = new Handler(Looper.getMainLooper());
        windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        usageStats = (UsageStatsManager) getSystemService(Context.USAGE_STATS_SERVICE);
        lastEventScanMs = System.currentTimeMillis() - 600000L;
        ensureNotificationChannel();
        running = true;
        Log.i(TAG, "DriftGuardService created");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            removeOverlay();
            running = false;
            stopForeground(true);
            stopSelf();
            Log.i(TAG, "DriftGuardService stopped");
            return START_NOT_STICKY;
        }
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, buildNotification(),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, buildNotification());
            }
        } catch (Exception e) {
            Log.e(TAG, "startForeground failed", e);
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        reloadSettings(true);
        if (ACTION_RELOAD.equals(action)) {
            snoozeUntilByApp.clear();
        }
        handler.removeCallbacks(pollTask);
        handler.post(pollTask);
        Log.i(TAG, "DriftGuardService active");
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (handler != null) {
            handler.removeCallbacks(pollTask);
        }
        removeOverlay();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Retain Focus Guard",
                        NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("Monitors selected social apps to block distractions");
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        Intent stopIntent = new Intent(this, DriftGuardService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stopIntent, piFlags);

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        return builder
                .setSmallIcon(getApplicationInfo().icon)
                .setContentTitle("Retain Focus Guard active")
                .setContentText("Blocking distracting social apps")
                .setContentIntent(pi)
                .addAction(0, "Pause guard", stopPi)
                .setOngoing(true)
                .build();
    }

    private void pollForeground() {
        if (!running) {
            return;
        }
        long now = System.currentTimeMillis();
        if (now - lastSettingsLoadMs > 4000L) {
            reloadSettings(false);
        }

        if (usageStats != null) {
            long queryStart = Math.max(lastEventScanMs - 2000L, now - 600000L);
            UsageEvents events = usageStats.queryEvents(queryStart, now);
            if (events != null) {
                UsageEvents.Event ev = new UsageEvents.Event();
                long maxTs = lastEventScanMs;
                while (events.hasNextEvent()) {
                    if (!events.getNextEvent(ev)) {
                        break;
                    }
                    int type = ev.getEventType();
                    long ts = ev.getTimeStamp();
                    if (ts > maxTs) {
                        maxTs = ts;
                    }
                    String pkg = ev.getPackageName();
                    if (pkg == null) {
                        continue;
                    }
                    if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        activeForegroundPkg = pkg;
                    } else if (type == UsageEvents.Event.MOVE_TO_BACKGROUND && pkg.equals(activeForegroundPkg)) {
                        activeForegroundPkg = "";
                    }
                }
                lastEventScanMs = maxTs;
            }
            if (activeForegroundPkg.isEmpty()) {
                List<UsageStats> recent = usageStats.queryUsageStats(
                        UsageStatsManager.INTERVAL_DAILY, now - 15000L, now);
                if (recent != null) {
                    long latestUsed = 0L;
                    String latestPkg = "";
                    for (int i = 0; i < recent.size(); i++) {
                        UsageStats u = recent.get(i);
                        if (u != null && u.getLastTimeUsed() > latestUsed) {
                            latestUsed = u.getLastTimeUsed();
                            latestPkg = u.getPackageName();
                        }
                    }
                    if (!latestPkg.isEmpty() && now - latestUsed < 5000L) {
                        activeForegroundPkg = latestPkg;
                    }
                }
            }
        }

        String appKey = socialKeyForPackage(activeForegroundPkg);
        if (appKey != null && isAppGuarded(appKey)) {
            Long snoozeUntil = snoozeUntilByApp.get(appKey);
            if (snoozeUntil != null && now < snoozeUntil) {
                removeOverlay();
            } else {
                showOrUpdateOverlay(appKey);
            }
        } else {
            removeOverlay();
        }

        handler.postDelayed(pollTask, POLL_MS);
    }

    private long activeForegroundPkgTime = 0L;
    private long lastStorageFileModified = -1L;
    private long lastStorageFileLength = -1L;

    private void reloadSettings(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - lastSettingsLoadMs < 12000L) {
            return;
        }
        lastSettingsLoadMs = now;
        File file = new File(getFilesDir(), "retain_storage.json");
        if (!file.exists()) {
            return;
        }
        long fileModified = file.lastModified();
        long fileLength = file.length();
        if (!force && fileModified == lastStorageFileModified && fileLength == lastStorageFileLength) {
            return;
        }
        lastStorageFileModified = fileModified;
        lastStorageFileLength = fileLength;
        try (FileInputStream in = new FileInputStream(file);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
            JSONObject root = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            JSONObject settings = root.optJSONObject("settings");
            if (settings != null) {
                cachedSettings = settings;
            }
        } catch (Exception ignored) {
        }
    }

    private boolean isAppGuarded(String appKey) {
        if (!cachedSettings.optBoolean("ugly_on", true)) {
            return false;
        }
        return cachedSettings.optBoolean("ugly_" + appKey, true);
    }

    private boolean isStrictMode() {
        return cachedSettings.optBoolean("guard_strict", false);
    }

    private static String socialKeyForPackage(String pkg) {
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
        return null;
    }

    private static String labelForApp(String appKey) {
        if ("instagram".equals(appKey)) return "Instagram";
        if ("facebook".equals(appKey)) return "Facebook";
        if ("x".equals(appKey)) return "X";
        if ("tiktok".equals(appKey)) return "TikTok";
        if ("reddit".equals(appKey)) return "Reddit";
        return appKey;
    }

    private int todayMinutesFor(String appKey) {
        if (usageStats == null) {
            return 0;
        }
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        long start = cal.getTimeInMillis();
        long now = System.currentTimeMillis();
        long totalMs = 0L;
        try {
            UsageEvents events = usageStats.queryEvents(start - 3600000L * 6L, now);
            if (events != null) {
                UsageEvents.Event ev = new UsageEvents.Event();
                long openAt = -1L;
                while (events.hasNextEvent()) {
                    if (!events.getNextEvent(ev)) break;
                    String k = socialKeyForPackage(ev.getPackageName());
                    if (!appKey.equals(k)) continue;
                    if (ev.getEventType() == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        if (openAt < 0) openAt = ev.getTimeStamp();
                    } else if (ev.getEventType() == UsageEvents.Event.MOVE_TO_BACKGROUND && openAt >= 0) {
                        long s = Math.max(openAt, start);
                        long e = Math.min(ev.getTimeStamp(), now);
                        if (e > s) totalMs += (e - s);
                        openAt = -1L;
                    }
                }
                if (openAt >= 0) {
                    long s = Math.max(openAt, start);
                    if (now > s) totalMs += (now - s);
                }
            }
        } catch (Exception ignored) {
        }
        return (int) (totalMs / 60000L);
    }

    private String pickRoast(String appName, int minutes) {
        String[] lines;
        if (minutes >= 30) {
            lines = new String[] {
                minutes + " minutes today. " + appName + " should be paying you a salary.",
                minutes + " minutes. You are now a full-time unpaid viewer.",
                "Future you just asked what you did today. The answer is " + minutes + " minutes of " + appName + "."
            };
        } else if (minutes >= 10) {
            lines = new String[] {
                minutes + " minutes. That was a whole lesson, donated to " + appName + ".",
                minutes + " minutes of other people's lives. Yours is waiting in Retain.",
                "You could have finished a video. You chose " + minutes + " minutes of " + appName + "."
            };
        } else if (minutes >= 2) {
            lines = new String[] {
                minutes + " minutes on " + appName + ". Nothing here has paid you yet.",
                minutes + " minutes in. Your competition is reading docs right now.",
                "You came for one thing. That was " + minutes + " minutes ago."
            };
        } else {
            lines = new String[] {
                "You opened " + appName + ". Nobody asked you to.",
                "\"Just checking one thing.\" Sure.",
                "The lesson you paused is still waiting in Retain."
            };
        }
        roastTick++;
        return lines[(roastTick / 8) % lines.length];
    }

    private void showOrUpdateOverlay(final String appKey) {
        if (!Settings.canDrawOverlays(this) || windowManager == null) {
            return;
        }
        if (overlayView == null) {
            buildOverlayView();
            WindowManager.LayoutParams lp = new WindowManager.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT);
            lp.gravity = Gravity.CENTER;
            try {
                windowManager.addView(overlayView, lp);
            } catch (Exception ignored) {
                overlayView = null;
                return;
            }
        }

        currentOverlayApp = appKey;
        String appName = labelForApp(appKey);
        int mins = todayMinutesFor(appKey);
        badgeView.setText(appName.toUpperCase(Locale.US) + " \u00b7 BLOCKED BY RETAIN");
        headlineView.setText(pickRoast(appName, mins));
        subView.setText((mins < 1 ? "Under 1 min" : mins + " min") + " on " + appName + " today, counted as drift.");
        snoozeButton.setVisibility(isStrictMode() ? View.GONE : View.VISIBLE);
    }

    private void buildOverlayView() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER);
        root.setBackgroundColor(0xF5121712);
        int pad = dp(24);
        root.setPadding(pad, pad, pad, pad);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(24), dp(26), dp(24), dp(24));
        GradientDrawable cardBg = new GradientDrawable();
        cardBg.setColor(0xFF1A201A);
        cardBg.setCornerRadius(dp(20));
        cardBg.setStroke(dp(1), 0xFF2D362D);
        card.setBackground(cardBg);
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        card.setLayoutParams(cardLp);

        badgeView = new TextView(this);
        badgeView.setTextColor(0xFFD8FA78);
        badgeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        badgeView.setTypeface(Typeface.DEFAULT_BOLD);
        badgeView.setLetterSpacing(0.12f);

        headlineView = new TextView(this);
        headlineView.setTextColor(0xFFEEF2EA);
        headlineView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        headlineView.setTypeface(Typeface.SERIF, Typeface.BOLD);
        LinearLayout.LayoutParams headLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        headLp.topMargin = dp(14);
        headlineView.setLayoutParams(headLp);

        subView = new TextView(this);
        subView.setTextColor(0xFFA2ACA0);
        subView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        subLp.topMargin = dp(12);
        subView.setLayoutParams(subLp);

        TextView studyBtn = new TextView(this);
        studyBtn.setText("Back to Retain (Study instead)");
        studyBtn.setTextColor(0xFF121712);
        studyBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        studyBtn.setTypeface(Typeface.DEFAULT_BOLD);
        studyBtn.setGravity(Gravity.CENTER);
        studyBtn.setPadding(dp(16), dp(14), dp(16), dp(14));
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(0xFFD8FA78);
        btnBg.setCornerRadius(dp(14));
        studyBtn.setBackground(btnBg);
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        btnLp.topMargin = dp(22);
        studyBtn.setLayoutParams(btnLp);
        studyBtn.setOnClickListener(v -> {
            removeOverlay();
            Intent i = new Intent(DriftGuardService.this, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            startActivity(i);
        });

        snoozeButton = new TextView(this);
        snoozeButton.setText("Allow 2 min (then block again)");
        snoozeButton.setTextColor(0xFFA2ACA0);
        snoozeButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        snoozeButton.setGravity(Gravity.CENTER);
        snoozeButton.setPadding(dp(12), dp(12), dp(12), dp(12));
        LinearLayout.LayoutParams snLp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT);
        snLp.topMargin = dp(10);
        snoozeButton.setLayoutParams(snLp);
        snoozeButton.setOnClickListener(v -> {
            if (!currentOverlayApp.isEmpty()) {
                snoozeUntilByApp.put(currentOverlayApp, System.currentTimeMillis() + SNOOZE_MS);
            }
            removeOverlay();
        });

        card.addView(badgeView);
        card.addView(headlineView);
        card.addView(subView);
        card.addView(studyBtn);
        card.addView(snoozeButton);
        root.addView(card);
        overlayView = root;
    }

    private void removeOverlay() {
        if (overlayView != null && windowManager != null) {
            try {
                windowManager.removeViewImmediate(overlayView);
            } catch (Exception ignored) {
            }
            overlayView = null;
        }
        currentOverlayApp = "";
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private static final class PollRunnable implements Runnable {
        private final DriftGuardService service;

        PollRunnable(DriftGuardService service) {
            this.service = service;
        }

        @Override
        public void run() {
            service.pollForeground();
        }
    }
}
