package com.shike.journal;

import android.content.Context;
import android.os.Build;

import androidx.activity.result.contract.ActivityResultContract;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.PermissionController;
import androidx.health.connect.client.records.StepsRecord;
import androidx.health.connect.client.request.ReadRecordsRequest;
import androidx.health.connect.client.response.ReadRecordsResponse;
import androidx.health.connect.client.time.TimeRangeFilter;

import java.time.LocalDateTime;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 从 Health Connect 读「系统记录的当日步数」。
 *
 * Health Connect 是 Android 10+ 的健康数据平台（Android 14 起随系统预装），按天归档各来源
 * 写入的步数记录，因此能补上 TYPE_STEP_COUNTER 无能为力的两段：关机期间、App 进程被系统
 * 杀掉期间。它不是 GMS，不需要 Google 账号。
 *
 * 本类只在 API 26+ 才允许被加载（{@link StepsPlugin} 先做版本号 gate），因为
 * connect-client 声明 minSdk 26 且用到 java.time。
 */
final class HealthStepSource {

    /** 读步数权限，Health Connect 的固定权限名 */
    static final String READ_STEPS = "android.permission.health.READ_STEPS";

    private static final long TIMEOUT_MS = 2500;
    private static final int MAX_PAGES = 6;

    private HealthStepSource() { }

    /** Health Connect 是否可用（没装/版本太旧/系统不支持都返回 false） */
    static boolean available(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return false;
        try {
            return HealthConnectClient.Companion.getSdkStatus(ctx, null)
                    == HealthConnectClient.SDK_AVAILABLE;
        } catch (Throwable t) {
            return false;
        }
    }

    /** 拉起 HC 授权页用的 contract */
    static ActivityResultContract<Set<String>, Set<String>> permissionContract() {
        return PermissionController.createRequestPermissionResultContract();
    }

    /** 已经授予的 HC 权限集合，失败返回空集 */
    static Set<String> grantedPermissions(Context ctx) {
        try {
            final HealthConnectClient client = HealthConnectClient.Companion.getOrCreate(ctx, null);
            Object r = await(cont -> client.getPermissionController().getGrantedPermissions(cont));
            if (r instanceof Set) {
                //noinspection unchecked
                return (Set<String>) r;
            }
        } catch (Throwable ignored) { }
        return Collections.emptySet();
    }

    /**
     * 读今天的步数。
     *
     * @return 今日步数；不可用、没授权、今天没有任何记录时返回 -1（调用方回落到传感器）
     */
    static int readTodaySteps(Context ctx) {
        if (!available(ctx)) return -1;
        try {
            final HealthConnectClient client = HealthConnectClient.Companion.getOrCreate(ctx, null);
            LocalDateTime now = LocalDateTime.now();
            LocalDateTime start = now.toLocalDate().atStartOfDay();
            TimeRangeFilter filter = TimeRangeFilter.between(start, now.plusMinutes(1));

            long best = -1;
            String pageToken = null;
            for (int page = 0; page < MAX_PAGES; page++) {
                ReadRecordsRequest<StepsRecord> req = new ReadRecordsRequest<>(
                        kotlin.jvm.JvmClassMappingKt.getKotlinClass(StepsRecord.class),
                        filter,
                        Collections.emptySet(),
                        true,
                        1000,
                        pageToken,
                        ReadRecordsRequest.DEDUPLICATION_STRATEGY_DISABLED);
                final ReadRecordsRequest<StepsRecord> request = req;
                Object raw = await(cont -> client.readRecords(request, cont));
                if (!(raw instanceof ReadRecordsResponse)) break;
                ReadRecordsResponse<?> resp = (ReadRecordsResponse<?>) raw;

                /* 同一段活动可能被手机自带计步、手表、运动 App 同时写入，HC 不做跨源去重，
                   直接相加会翻倍。按来源分别求和，再取最大的那个来源当作当日真实步数。 */
                Map<String, Long> bySource = new HashMap<>();
                for (Object item : resp.getRecords()) {
                    if (!(item instanceof StepsRecord)) continue;
                    StepsRecord rec = (StepsRecord) item;
                    String pkg = "unknown";
                    try { pkg = rec.getMetadata().getDataOrigin().getPackageName(); } catch (Throwable ignored) { }
                    Long cur = bySource.get(pkg);
                    bySource.put(pkg, (cur == null ? 0L : cur) + rec.getCount());
                }
                for (long v : bySource.values()) best = Math.max(best, v);

                pageToken = resp.getPageToken();
                if (pageToken == null || pageToken.isEmpty()) break;
            }
            if (best <= 0) return -1;
            return (int) Math.min(best, Integer.MAX_VALUE);
        } catch (Throwable t) {
            return -1;
        }
    }

    /* --------------------------------------------------- 调 Kotlin suspend 函数 */

    private interface SuspendBody {
        Object call(kotlin.coroutines.Continuation<Object> cont);
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static Object await(SuspendBody body) throws Exception {
        final Object[] value = new Object[1];
        final Throwable[] error = new Throwable[1];
        final CountDownLatch latch = new CountDownLatch(1);

        kotlin.coroutines.Continuation<Object> cont = new kotlin.coroutines.Continuation<Object>() {
            @Override
            public kotlin.coroutines.CoroutineContext getContext() {
                return kotlin.coroutines.EmptyCoroutineContext.INSTANCE;
            }

            @Override
            public void resumeWith(Object result) {
                if (result instanceof kotlin.Result.Failure) {
                    error[0] = ((kotlin.Result.Failure) result).exception;
                } else {
                    value[0] = result;
                }
                latch.countDown();
            }
        };

        Object immediate = body.call(cont);
        if (immediate != kotlin.coroutines.intrinsics.CoroutineSingletons.COROUTINE_SUSPENDED) {
            return immediate;
        }
        if (!latch.await(TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
            throw new IllegalStateException("health connect timeout");
        }
        if (error[0] != null) throw new IllegalStateException(error[0]);
        return value[0];
    }
}
