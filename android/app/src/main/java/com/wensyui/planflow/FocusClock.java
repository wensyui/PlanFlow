package com.wensyui.planflow;

import android.app.*;
import android.content.*;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.UUID;

@CapacitorPlugin(name="FocusClock")
public class FocusClock extends Plugin {
    private static final int ID = 10002, END_ID = 10003;
    private static final String PREF = "focus-clock";
    private static final String ACTION = "com.wensyui.planflow.FOCUS";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    static PendingIntent control(Context c, String action, int code) {
        String token = prefs(c).getString("token", "");
        Intent i = new Intent(c, MainActivity.class).setAction(ACTION)
            .setData(android.net.Uri.parse("planflow-clock://action/" + token))
            .putExtra("token", token)
            .putExtra("command", action);
        return PendingIntent.getActivity(c, ID + code, i,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override protected void handleOnNewIntent(Intent i) {
        if (!ACTION.equals(i.getAction())) return;
        SharedPreferences p = prefs(getContext());
        String token = p.getString("token", null);
        if (!"open".equals(i.getStringExtra("command")) &&
            (token == null || !token.equals(i.getStringExtra("token")))) return;
        JSObject event = new JSObject();
        event.put("version", p.getString("version", ""));
        event.put("command", i.getStringExtra("command"));
        notifyListeners("command", event, true);
        getActivity().setIntent(new Intent(getActivity(), MainActivity.class));
    }

    @PluginMethod public void sync(PluginCall call) {
        Context c = getContext();
        String version = call.getString("version", "");
        SharedPreferences p = prefs(c);
        if (!p.contains("token") || !version.equals(p.getString("version", ""))) {
            // The WebView can advance before AlarmManager dispatches the previous boundary.
            long previousEnd = p.getLong("end", 0);
            if (!version.isEmpty() && previousEnd > 0 && previousEnd <= System.currentTimeMillis()
                    && call.getBoolean("background", false)) render(c);
            p.edit().clear().putString("version", version)
                .putString("token", UUID.randomUUID().toString())
                .putLong("end", call.getLong("end", 0L)).apply();
        }
        p.edit().putString("label", call.getString("label", "番茄钟"))
            .putString("detail", call.getString("detail", "")).apply();
        try { render(c); TodayWidget.refreshTimers(c); call.resolve(); }
        catch (RuntimeException e) { call.reject("无法更新番茄钟通知", e); }
    }

    // SystemUI owns the countdown. Only the phase boundary needs an alarm.
    private static synchronized void render(Context c) {
        SharedPreferences p = prefs(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(c, ID, new Intent(c, Boundary.class),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        am.cancel(alarm);
        if (p.getString("version", "").isEmpty() || !nm.areNotificationsEnabled()) {
            nm.cancel(ID);
            nm.cancel(END_ID);
            return;
        }
        long end = p.getLong("end", 0);
        boolean expired = end > 0 && end <= System.currentTimeMillis();
        boolean paused = end == 0;
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(new NotificationChannel("focus-clock", "番茄钟倒计时", NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel("focus-end", "番茄钟阶段结束", NotificationManager.IMPORTANCE_HIGH));
        }
        String title = p.getString("label", "番茄钟");
        String detail = p.getString("detail", "");
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, expired ? "focus-end" : "focus-clock")
            .setSmallIcon(R.drawable.ic_stat_planflow).setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(control(c, "open", 0)).setContentTitle(title).setColor(0xff6d75df)
            .setOngoing(!expired).setAutoCancel(expired).setShowWhen(false);
        if (expired) {
            if (p.getBoolean("announced", false)) return;
            nm.cancel(ID);
            b.setContentTitle("本阶段已结束").setContentText(title).setDefaults(Notification.DEFAULT_ALL);
            p.edit().putBoolean("announced", true).apply();
        } else {
            b.setContentText(detail)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(detail))
                .setSilent(true).setOnlyAlertOnce(true)
                .addAction(0, paused ? "继续" : "暂停", control(c, paused ? "resume" : "pause", 1))
                .addAction(0, "结束本段", control(c, "end", 2));
            if (!paused) {
                b.setWhen(end).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true);
                try {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, alarm);
                } catch (SecurityException denied) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, end, alarm);
                }
            }
        }
        nm.notify(expired ? END_ID : ID, b.build());
    }

    public static class Boundary extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent intent) { render(c); TodayWidget.refreshTimers(c); }
    }
}
