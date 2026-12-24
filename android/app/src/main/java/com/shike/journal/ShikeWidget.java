package com.shike.journal;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/** 桌面小组件：显示今日净摄入 / 目标 / 步数，点一下直接进「记一笔」。 */
public class ShikeWidget extends AppWidgetProvider {

    static void update(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        if (mgr == null) return;
        ComponentName cn = new ComponentName(context, ShikeWidget.class);
        int[] ids = mgr.getAppWidgetIds(cn);
        if (ids == null || ids.length == 0) return;
        for (int id : ids) updateOne(context, mgr, id);
    }

    private static void updateOne(Context context, AppWidgetManager mgr, int widgetId) {
        SharedPreferences sp = context.getSharedPreferences(WidgetPlugin.PREF, Context.MODE_PRIVATE);
        String date = sp.getString("date", "");
        int kcal = sp.getInt("kcal", 0);
        int target = sp.getInt("target", 0);
        int steps = sp.getInt("steps", 0);
        int burned = sp.getInt("burned", 0);
        String workout = sp.getString("workout", "");
        int net = kcal - burned;

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_shike);
        String label = date.length() >= 10 ? date.substring(5) : date;
        views.setTextViewText(R.id.w_date, label.isEmpty() ? "食刻 · 今日" : label);
        views.setTextViewText(R.id.w_kcal, String.valueOf(net));
        views.setTextViewText(R.id.w_target,
                target > 0 ? "目标 " + target + " 千卡" : "还没有目标");
        String foot = steps > 0 ? "👣 " + steps + " 步 · 动−" + burned : "点一下记一笔";
        if (workout != null && !workout.isEmpty()) {
            foot = workout + (steps > 0 ? " · 👣 " + steps : "");
        }
        views.setTextViewText(R.id.w_steps, foot);

        Intent open = new Intent(context, MainActivity.class);
        open.putExtra("openChat", true);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(context, widgetId, open, flags);
        views.setOnClickPendingIntent(R.id.w_root, pi);
        mgr.updateAppWidget(widgetId, views);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager mgr, int[] appWidgetIds) {
        for (int id : appWidgetIds) updateOne(context, mgr, id);
    }

    @Override
    public void onEnabled(Context context) {
        update(context);
    }

    @Override
    public void onDisabled(Context context) { }
}
