package com.linse.music;

import android.Manifest;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;

import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile int cachedSafeTopDp = 0;
    private volatile int cachedSafeBottomDp = 0;

    private void pushSafeAreaInsetsToWebView() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) return;
        final int topDp = cachedSafeTopDp;
        final int bottomDp = cachedSafeBottomDp;
        webView.post(() -> webView.evaluateJavascript(
            "try{"
                + "document.documentElement.style.setProperty('--linse-safe-top','" + topDp + "px');"
                + "document.documentElement.style.setProperty('--linse-safe-bottom','" + bottomDp + "px');"
                + "}catch(e){}",
            null
        ));
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // 必须在 super.onCreate 之前注册原生桥接插件
        registerPlugin(LinseNativePlugin.class);
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.setStatusBarColor(Color.parseColor("#09090B"));
        window.setNavigationBarColor(Color.parseColor("#09090B"));
        WindowInsetsControllerCompat insetsController =
            WindowCompat.getInsetsController(window, window.getDecorView());
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);
        }

        // 将 Android 15+ 真实状态栏与导航条高度实时注入 WebView CSS 变量，彻底解决顶部胶囊/标题/弹窗遮挡状态栏
        final float density = Math.max(1f, getResources().getDisplayMetrics().density);
        View decor = window.getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            cachedSafeTopDp = (int) Math.ceil(bars.top / density);
            cachedSafeBottomDp = (int) Math.ceil(bars.bottom / density);
            pushSafeAreaInsetsToWebView();
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(decor);
        // 页面加载完成后兜底再注入两次，确保首屏与刷新后立即生效
        decor.postDelayed(this::pushSafeAreaInsetsToWebView, 450L);
        decor.postDelayed(this::pushSafeAreaInsetsToWebView, 1400L);

        // 拦截系统返回键 / 全面屏侧滑返回手势，交由前端按层级收起弹窗/舞台/搜索/切回首页，避免误触退出软件
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView != null) {
                    webView.post(() -> webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('linse-back-press'));",
                        null
                    ));
                } else {
                    moveTaskToBack(true);
                }
            }
        });

        // Android 13+ 请求锁屏/通知栏播控通知权限
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    1001
                );
            }
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        // 正在播放音乐退到后台时，尽量保持 WebView 定时器活跃以便继续预解析后续队列曲目
        if (LinsePlaybackService.isPlaybackActive() && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().resumeTimers();
            } catch (Throwable ignored) {}
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        pushSafeAreaInsetsToWebView();
    }
}
