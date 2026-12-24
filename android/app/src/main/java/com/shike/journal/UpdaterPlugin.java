package com.shike.journal;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

/**
 * 应用内更新：网页层的 fetch 会被 CORS 拦住、WebView 也不会下载 APK，
 * 所以检查版本、下载安装包、调起系统安装器全部放在原生这一层做。
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private static final String APK_NAME = "shike-update.apk";

    private volatile List<String> pendingUrls = null;
    private volatile boolean busy = false;

    private HttpURLConnection open(String url) throws IOException {
        String current = url;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection c = (HttpURLConnection) new URL(current).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "ShikeUpdater/2.0 (Android)");
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("重定向缺少目标地址");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            return c;
        }
        throw new IOException("重定向次数过多");
    }

    private static String readAll(HttpURLConnection c) throws IOException {
        InputStream in = new BufferedInputStream(c.getInputStream());
        StringBuilder sb = new StringBuilder();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) sb.append(new String(buf, 0, n, "UTF-8"));
        in.close();
        return sb.toString();
    }

    /** 读取 version.json */
    @PluginMethod
    public void check(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("缺少更新地址");
            return;
        }
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection conn = null;
                try {
                    conn = open(url.trim());
                    int code = conn.getResponseCode();
                    if (code != 200) {
                        call.reject("更新服务器返回 HTTP " + code);
                        return;
                    }
                    String body = readAll(conn);
                    JSONObject json;
                    try {
                        json = new JSONObject(body);
                    } catch (Exception e) {
                        call.reject("这个地址返回的不是版本信息，检查一下更新地址（可能需要 sharecode）");
                        return;
                    }
                    if (json.optString("version", "").isEmpty()) {
                        call.reject("版本文件里没有 version 字段");
                        return;
                    }
                    JSObject ret = new JSObject();
                    ret.put("version", json.optString("version", ""));
                    ret.put("url", json.optString("url", ""));
                    ret.put("notes", json.optString("notes", ""));
                    ret.put("size", json.optLong("size", 0));
                    JSONArray fb = json.optJSONArray("fallbackUrls");
                    if (fb != null) {
                        JSArray arr = new JSArray();
                        for (int i = 0; i < fb.length(); i++) {
                            String s = fb.optString(i, "");
                            if (!s.isEmpty()) arr.put(s);
                        }
                        ret.put("fallbackUrls", arr);
                    }
                    call.resolve(ret);
                } catch (Exception e) {
                    call.reject("连不上更新服务器：" + msgOf(e));
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
        }).start();
    }

    /** 下载并调起安装器；支持多线路 fallbackUrls 自动回退；没权限时先去授权，回来自动继续 */
    @PluginMethod
    public void install(final PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("缺少安装包地址");
            return;
        }
        if (busy) {
            call.reject("正在下载，请稍候");
            return;
        }

        List<String> urls = new ArrayList<>();
        urls.add(url.trim());
        JSArray fb = call.getArray("fallbackUrls");
        if (fb != null) {
            for (int i = 0; i < fb.length(); i++) {
                String u = fb.optString(i, "").trim();
                if (!u.isEmpty() && !urls.contains(u)) urls.add(u);
            }
        }

        if (!canInstall()) {
            pendingUrls = urls;
            openInstallPermissionSettings();
            JSObject ret = new JSObject();
            ret.put("needPermission", true);
            call.resolve(ret);
            return;
        }

        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
        startDownload(urls);
    }

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private void openInstallPermissionSettings() {
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        } catch (Exception ignored) {
            // 个别 ROM 没有这个入口，交给系统安装器自己提示
        }
    }

    private void startDownload(final List<String> urls) {
        busy = true;
        notifyListeners("start", new JSObject());
        new Thread(new Runnable() {
            @Override
            public void run() {
                Exception lastErr = null;
                try {
                    File dir = new File(getContext().getCacheDir(), "apk");
                    if (!dir.exists() && !dir.mkdirs()) throw new IOException("无法创建缓存目录");
                    File apk = new File(dir, APK_NAME);

                    for (int idx = 0; idx < urls.size(); idx++) {
                        String u = urls.get(idx);
                        HttpURLConnection conn = null;
                        try {
                            if (apk.exists() && !apk.delete()) throw new IOException("无法清理旧安装包");
                            conn = open(u);
                            int code = conn.getResponseCode();
                            if (code != 200) throw new IOException("HTTP " + code);

                            long total = conn.getContentLengthLong();
                            InputStream in = new BufferedInputStream(conn.getInputStream());
                            FileOutputStream out = new FileOutputStream(apk);
                            byte[] buf = new byte[16384];
                            long got = 0;
                            long lastTick = 0;
                            int n;
                            while ((n = in.read(buf)) > 0) {
                                out.write(buf, 0, n);
                                got += n;
                                long now = System.currentTimeMillis();
                                if (now - lastTick > 180) {
                                    lastTick = now;
                                    JSObject p = new JSObject();
                                    p.put("received", got);
                                    p.put("total", total);
                                    p.put("pct", total > 0 ? (int) (got * 100 / total) : -1);
                                    notifyListeners("progress", p);
                                }
                            }
                            out.flush();
                            out.close();
                            in.close();

                            if (got < 1024) throw new IOException("下载到的文件不完整");

                            JSObject done = new JSObject();
                            done.put("size", got);
                            notifyListeners("downloaded", done);
                            openInstaller(apk);
                            return;
                        } catch (Exception e) {
                            lastErr = e;
                        } finally {
                            if (conn != null) conn.disconnect();
                        }
                    }

                    JSObject err = new JSObject();
                    err.put("message", lastErr != null ? msgOf(lastErr) : "所有下载线路均失败");
                    notifyListeners("error", err);
                } catch (Exception e) {
                    JSObject err = new JSObject();
                    err.put("message", msgOf(e));
                    notifyListeners("error", err);
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void openInstaller(File apk) {
        String authority = getContext().getPackageName() + ".fileprovider";
        Uri uri = FileProvider.getUriForFile(getContext(), authority, apk);

        final Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    getActivity().startActivity(intent);
                } catch (Exception e) {
                    JSObject err = new JSObject();
                    err.put("message", "调起安装器失败：" + msgOf(e));
                    notifyListeners("error", err);
                }
            }
        });
    }

    /** 从「允许安装未知应用」页面回来时，如果放行了就继续下载 */
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        final List<String> urls = pendingUrls;
        if (urls != null && !urls.isEmpty() && !busy && canInstall()) {
            pendingUrls = null;
            startDownload(urls);
        }
    }

    private static String msgOf(Exception e) {
        String m = e.getMessage();
        return m == null || m.isEmpty() ? e.getClass().getSimpleName() : m;
    }
}
