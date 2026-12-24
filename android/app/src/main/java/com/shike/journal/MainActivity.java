package com.shike.journal;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(StepsPlugin.class);
        registerPlugin(NotifyPlugin.class);
        registerPlugin(WidgetPlugin.class);
        handleOpenChat(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleOpenChat(intent);
    }

    /** 通知/小组件点了「记一笔」进来时打个标记，网页启动后消费 */
    private void handleOpenChat(Intent intent) {
        if (intent != null && intent.getBooleanExtra("openChat", false)) {
            getSharedPreferences(WidgetPlugin.PREF, Context.MODE_PRIVATE)
                    .edit().putBoolean("openChat", true).apply();
        }
    }
}
