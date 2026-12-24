package com.shike.journal;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** 网页层把首页汇总写进来，桌面小组件从 SharedPreferences 读。 */
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {

    public static final String PREF = "shike_widget";

    @PluginMethod
    public void update(final PluginCall call) {
        SharedPreferences sp = getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
        sp.edit()
                .putString("date", call.getString("date", ""))
                .putInt("kcal", call.getInt("kcal", 0))
                .putInt("target", call.getInt("target", 0))
                .putInt("steps", call.getInt("steps", 0))
                .putInt("burned", call.getInt("burned", 0))
                .putString("workout", call.getString("workout", ""))
                .apply();
        /* 通知小组件刷新 */
        ShikeWidget.update(getContext());
        JSObject r = new JSObject();
        r.put("ok", true);
        call.resolve(r);
    }

    /** 通知/小组件点进来后，网页消费「打开聊天」标记（读后即清） */
    @PluginMethod
    public void takeOpen(final PluginCall call) {
        SharedPreferences sp = getContext().getSharedPreferences(PREF, Context.MODE_PRIVATE);
        boolean open = sp.getBoolean("openChat", false);
        if (open) sp.edit().putBoolean("openChat", false).apply();
        JSObject r = new JSObject();
        r.put("openChat", open);
        call.resolve(r);
    }
}
