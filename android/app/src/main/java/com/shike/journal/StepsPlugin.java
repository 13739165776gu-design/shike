package com.shike.journal;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Build;
import android.os.SystemClock;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.contract.ActivityResultContract;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;
import java.util.Set;

/**
 * 步数：直接读 Android 硬件计步传感器 TYPE_STEP_COUNTER，不走 Health Connect（国行 ROM 没 GMS）。
 *
 * v2 起不再用「单次读取时的累计值 - 旧基线」估算当日步数——那样跨天、重启、App 久未打开时容易
 * 整段丢失，也可能把昨天的步数算到今天。现在在插件存活期间常驻监听传感器，把每次事件的增量
 * 按事件时间戳对应的日期写入 SharedPreferences（steps_yyyy-MM-dd）。getToday() 只读当天的桶，
 * 并在进程重启后用当前累计值补齐从上次保存到现在的增量。
 *
 * 仍然存在的边界：关机/重启期间、以及 App 进程被系统杀掉期间的步数无法补回；开机后第一次事件
 * 会作为新基线。这是 TYPE_STEP_COUNTER 不持久化「日期归属」的系统限制，不引入 GMS/前台服务的前提下
 * 只能做到这里。
 */
@CapacitorPlugin(name = "Steps")
public class StepsPlugin extends Plugin {

    private static final String PREF = "shike_steps";
    private static final String K_DATE = "date";              /* 旧版：上次读取日期 */
    private static final String K_BOOT = "bootTotal";         /* 旧版：上次累计值 */
    private static final String K_BASE = "base";              /* 旧版：基线 */
    private static final String K_LAST_TOTAL = "lastTotal";   /* v2：上次见到的传感器累计值 */
    private static final String K_V2 = "v2Migrated";
    private static final String K_STEPS = "steps_";
    private static final int REQ_STEPS = 7301;
    /** Health Connect 读一次就够，30 秒一次的轮询没必要每次都走 IPC */
    private static final long HC_MIN_INTERVAL_MS = 60_000L;

    private final Object lock = new Object();
    private SensorManager sm;
    private Sensor sensor;
    private SensorEventListener listener;
    private float lastTotal = -1f;
    private boolean listening = false;
    private long lastHcAt = 0L;
    private int lastHcSteps = -1;

    private String dateOf(long wallMs) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(wallMs));
    }

    private String today() {
        return dateOf(System.currentTimeMillis());
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
    }

    private boolean hasPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return true;
        return ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.ACTIVITY_RECOGNITION)
                == PackageManager.PERMISSION_GRANTED;
    }

    /** 申请活动识别权限（Android 10+ 读步数传感器需要） */
    @PluginMethod
    public void requestPermission(final PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        if (hasPermission()) {
            JSObject r = new JSObject();
            r.put("granted", true);
            call.resolve(r);
            return;
        }
        Activity act = getActivity();
        ActivityCompat.requestPermissions(act,
                new String[]{android.Manifest.permission.ACTIVITY_RECOGNITION}, REQ_STEPS);
        /* 结果由系统回调，前端延迟再调 getToday() 读取；这里先返回 pending */
        JSObject r = new JSObject();
        r.put("granted", false);
        r.put("pending", true);
        call.resolve(r);
    }

    /** 把某个日期的步数累加进当天的桶 */
    private void addSteps(SharedPreferences sp, String date, int delta) {
        if (delta <= 0 || date == null || date.isEmpty()) return;
        String key = K_STEPS + date;
        sp.edit().putInt(key, sp.getInt(key, 0) + delta).apply();
    }

    /* ------------------------------------------------------ Health Connect */

    /**
     * 读系统记录的当日步数（带节流）。只有当天才有意义：HC 只用来给今天的数字兜底，
     * 历史日期不做回填，避免把用户已有的记录改掉。
     *
     * @return 步数；不可用/没授权/没数据时返回 -1
     */
    private int healthSteps(String date) {
        if (!date.equals(today())) return -1;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return -1;
        long now = System.currentTimeMillis();
        if (now - lastHcAt < HC_MIN_INTERVAL_MS) return lastHcSteps;
        lastHcAt = now;
        try {
            lastHcSteps = HealthStepSource.readTodaySteps(getContext());
        } catch (Throwable t) {
            lastHcSteps = -1;
        }
        return lastHcSteps;
    }

    /** 查询 Health Connect 是否可用、是否已授权（前端用来决定要不要显示入口） */
    @PluginMethod
    public void healthStatus(PluginCall call) {
        JSObject r = new JSObject();
        boolean available = false;
        boolean granted = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                available = HealthStepSource.available(getContext());
                if (available) {
                    Set<String> perms = HealthStepSource.grantedPermissions(getContext());
                    granted = perms != null && perms.contains(HealthStepSource.READ_STEPS);
                }
            } catch (Throwable ignored) { }
        }
        r.put("available", available);
        r.put("granted", granted);
        call.resolve(r);
    }

    /** 拉起 Health Connect 的授权页，用户拒绝也不影响传感器兜底 */
    @PluginMethod
    public void requestHealthPermission(final PluginCall call) {
        JSObject r = new JSObject();
        boolean available = false;
        try {
            available = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    && HealthStepSource.available(getContext());
        } catch (Throwable ignored) { }
        if (!available) {
            r.put("available", false);
            r.put("granted", false);
            call.resolve(r);
            return;
        }
        try {
            ActivityResultContract<Set<String>, Set<String>> contract = HealthStepSource.permissionContract();
            Intent intent = contract.createIntent(getContext(),
                    Collections.singleton(HealthStepSource.READ_STEPS));
            startActivityForResult(call, intent, "healthPermissionResult");
        } catch (Throwable t) {
            r.put("available", false);
            r.put("granted", false);
            call.resolve(r);
        }
    }

    @ActivityCallback
    private void healthPermissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        boolean granted = false;
        try {
            Set<String> perms = HealthStepSource.grantedPermissions(getContext());
            granted = perms != null && perms.contains(HealthStepSource.READ_STEPS);
        } catch (Throwable ignored) { }
        /* 刚授权完立刻重读一次，别等节流窗口过去 */
        lastHcAt = 0L;
        lastHcSteps = -1;
        r.put("available", true);
        r.put("granted", granted);
        call.resolve(r);
    }

    /** 插件存活期间常驻监听，按事件时间戳把步数归到正确的日期 */
    private void ensureListener() {
        if (listening || !hasPermission()) return;
        sm = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        sensor = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER);
        if (sensor == null) return;

        final SharedPreferences sp = prefs();
        synchronized (lock) {
            if (lastTotal < 0) lastTotal = sp.getFloat(K_LAST_TOTAL, -1f);
        }
        listener = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent event) {
                float total = event.values[0];
                synchronized (lock) {
                    if (lastTotal >= 0 && total >= lastTotal) {
                        int delta = Math.round(total - lastTotal);
                        /* SensorEvent.timestamp 是开机后纳秒，换算成墙钟时间再取日期 */
                        long wallMs = System.currentTimeMillis()
                                + (event.timestamp - SystemClock.elapsedRealtimeNanos()) / 1000000L;
                        addSteps(sp, dateOf(wallMs), delta);
                    }
                    /* total 变小 = 手机重启后传感器重新计数，重置基线，不把旧累计值当增量 */
                    lastTotal = total;
                    sp.edit().putFloat(K_LAST_TOTAL, total).apply();
                }
            }

            @Override
            public void onAccuracyChanged(Sensor s, int accuracy) { }
        };
        sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL);
        listening = true;
    }

    /** 把旧版 {date, bootTotal, base} 的数据迁到按日期分桶，升级后首次读取只做一次 */
    private void migrateLegacy(SharedPreferences sp, String today, float total) {
        if (sp.getBoolean(K_V2, false)) return;
        float base = sp.getFloat(K_BASE, -1f);
        float boot = sp.getFloat(K_BOOT, -1f);
        String legacyDate = sp.getString(K_DATE, "");
        if (base >= 0 && boot >= 0 && legacyDate != null && !legacyDate.isEmpty()) {
            int known = Math.max(0, Math.round(boot - base));
            addSteps(sp, legacyDate, known);
            if (legacyDate.equals(today)) {
                /* 同一天升级：把上次读取之后到现在的步数也补进来 */
                addSteps(sp, today, Math.max(0, Math.round(total - boot)));
            }
        }
        sp.edit().putBoolean(K_V2, true).apply();
    }

    /** 读当日步数。无权限/无传感器时返回 supported=false，前端降级为手记运动。 */
    @PluginMethod
    public void getToday(final PluginCall call) {
        JSObject r = new JSObject();
        if (!hasPermission()) {
            r.put("supported", false);
            r.put("reason", "no-permission");
            call.resolve(r);
            return;
        }
        ensureListener();

        SharedPreferences sp = prefs();
        String date = today();

        /* 一次性读取用于：进程重启后补齐增量 / 监听尚未收到第一帧时取得基线 */
        final float[] holder = new float[]{-1f};
        SensorEventListener once = new SensorEventListener() {
            @Override
            public void onSensorChanged(SensorEvent event) {
                if (holder[0] >= 0) return;
                holder[0] = event.values[0];
                if (sm != null) sm.unregisterListener(this);
            }

            @Override
            public void onAccuracyChanged(Sensor s, int accuracy) { }
        };
        SensorManager localSm = sm;
        Sensor localSensor = sensor;
        if (localSm != null && localSensor != null) {
            localSm.registerListener(once, localSensor, SensorManager.SENSOR_DELAY_NORMAL);
            try {
                for (int i = 0; i < 24 && holder[0] < 0; i++) Thread.sleep(50);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            localSm.unregisterListener(once);
        }

        if (holder[0] >= 0) {
            float total = holder[0];
            synchronized (lock) {
                migrateLegacy(sp, date, total);
                if (lastTotal >= 0 && total >= lastTotal) {
                    int delta = Math.round(total - lastTotal);
                    /* 进程重启后的增量按「现在」归到当天；常驻监听在正常运行时已按事件日期分桶 */
                    addSteps(sp, date, delta);
                }
                lastTotal = total;
                sp.edit().putFloat(K_LAST_TOTAL, total).apply();
            }
        } else {
            /* 暂时取不到传感器帧，但只要今天已有分桶数据就照常返回，不再误报没数据 */
            migrateLegacy(sp, date, -1f);
        }

        /* 传感器分桶是底数（实时性好），Health Connect 是系统归档（能补关机/被杀期间），
           两者取大；HC 更大时把当天桶一起校正，避免下次同步又跌回去。 */
        int sensorSteps = sp.getInt(K_STEPS + date, 0);
        int hcSteps = healthSteps(date);
        int steps = sensorSteps;
        String source = "sensor";
        if (hcSteps > sensorSteps) {
            steps = hcSteps;
            source = "health";
            sp.edit().putInt(K_STEPS + date, steps).apply();
        }

        r.put("supported", true);
        r.put("steps", steps);
        r.put("sensorSteps", sensorSteps);
        r.put("source", source);
        r.put("date", date);
        r.put("total", Math.round(holder[0]));
        call.resolve(r);
    }
}
