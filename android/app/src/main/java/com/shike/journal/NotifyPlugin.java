package com.shike.journal;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * 本地提醒：AlarmManager 每天定点发广播，NotifyReceiver 弹通知。
 * schedule 传入 [{id,hour,minute,title,body}]，插件会先取消同 id 再重设。
 */
@CapacitorPlugin(name = "Notify")
public class NotifyPlugin extends Plugin {

    private static final int REQ_NOTIFY = 7302;

    private boolean canNotify() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    /** Android 13+ 能否精确设闹钟（国产 ROM 一般允许，这里只做提示） */
    private boolean canExactAlarm() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    @PluginMethod
    public void status(final PluginCall call) {
        JSObject r = new JSObject();
        r.put("notification", canNotify());
        r.put("alarm", canExactAlarm());
        call.resolve(r);
    }

    @PluginMethod
    public void requestPermission(final PluginCall call) {
        if (canNotify()) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ActivityCompat.requestPermissions(getActivity(),
                    new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
            JSObject r = new JSObject();
            r.put("pending", true);
            call.resolve(r);
            return;
        }
        JSObject r = new JSObject();
        r.put("granted", true);
        call.resolve(r);
    }

    /** 打开「精确闹钟」授权页（Android 12+），国产 ROM 上若被拒可引导用户手动开 */
    @PluginMethod
    public void openAlarmSettings(final PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !canExactAlarm()) {
            try {
                Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                getContext().startActivity(i);
            } catch (Exception ignored) { }
        }
        call.resolve();
    }

    @PluginMethod
    public void schedule(final PluginCall call) {
        JSONArray items = call.getArray("items");
        if (items == null) {
            call.reject("缺少 items");
            return;
        }
        if (!canNotify()) {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("reason", "no-permission");
            call.resolve(r);
            return;
        }
        AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.reject("无 AlarmManager");
            return;
        }
        boolean exact = canExactAlarm();
        for (int i = 0; i < items.length(); i++) {
            try {
                JSONObject o = items.getJSONObject(i);
                int id = o.optInt("id", 100 + i);
                int hour = o.optInt("hour", 8);
                int minute = o.optInt("minute", 0);
                String title = o.optString("title", "食刻");
                String body = o.optString("body", "该记一笔了");

                PendingIntent pi = pending(id, title, body);
                /* 先取消同 id 的旧闹钟，避免重复 */
                am.cancel(pi);

                Calendar c = Calendar.getInstance();
                c.set(Calendar.HOUR_OF_DAY, hour);
                c.set(Calendar.MINUTE, minute);
                c.set(Calendar.SECOND, 0);
                c.set(Calendar.MILLISECOND, 0);
                long trigger = c.getTimeInMillis();
                if (trigger <= System.currentTimeMillis()) trigger += 24 * 60 * 60 * 1000L;

                if (exact) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
                } else {
                    am.setInexactRepeating(AlarmManager.RTC_WAKEUP, trigger,
                            24 * 60 * 60 * 1000L, pi);
                }
            } catch (Exception e) {
                /* 单条失败不影响其他 */
            }
        }
        JSObject r = new JSObject();
        r.put("ok", true);
        call.resolve(r);
    }

    /** 延迟 N 毫秒触发一次性提醒（用于力量训练组间休息倒计时，锁屏/后台可到达） */
    @PluginMethod
    public void scheduleAfter(final PluginCall call) {
        if (!canNotify()) {
            JSObject r = new JSObject();
            r.put("ok", false);
            r.put("reason", "no-permission");
            call.resolve(r);
            return;
        }
        AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.reject("无 AlarmManager");
            return;
        }
        int id = call.getInt("id", 9001);
        long delayMs = call.getInt("delayMs", 60000);
        if (delayMs < 1000) delayMs = 1000;
        String title = call.getString("title", "休息结束");
        String body = call.getString("body", "准备下一组训练");

        PendingIntent pi = pending(id, title, body);
        am.cancel(pi);
        long trigger = System.currentTimeMillis() + delayMs;
        try {
            if (canExactAlarm()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
            }
        } catch (Exception ignored) { }

        JSObject r = new JSObject();
        r.put("ok", true);
        call.resolve(r);
    }

    @PluginMethod
    public void cancel(final PluginCall call) {
        AlarmManager am = (AlarmManager) getContext().getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.resolve();
            return;
        }
        JSONArray ids = call.getArray("ids");
        int count = 0;
        if (ids != null) count = ids.length();
        for (int i = 0; i < count; i++) {
            try {
                am.cancel(pending(ids.getInt(i), "", ""));
            } catch (Exception ignored) { }
        }
        JSObject r = new JSObject();
        r.put("ok", true);
        call.resolve(r);
    }

    private PendingIntent pending(int id, String title, String body) {
        Intent intent = new Intent(getContext(), NotifyReceiver.class);
        intent.putExtra(NotifyReceiver.EXTRA_ID, id);
        intent.putExtra(NotifyReceiver.EXTRA_TITLE, title);
        intent.putExtra(NotifyReceiver.EXTRA_BODY, body);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(getContext(), id, intent, flags);
    }
}
