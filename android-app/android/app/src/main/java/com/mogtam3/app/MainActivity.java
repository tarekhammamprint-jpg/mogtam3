package com.mogtam3.app;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    private static final String APP_URL = "https://mogtam3.vercel.app";

    private View splashOverlay;
    private ProgressBar splashSpinner;
    private TextView splashStatus;
    private Button splashRetryBtn;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private boolean splashDismissed = false;

    private final Runnable domReadyPollRunnable = new Runnable() {
        @Override
        public void run() {
            if (splashDismissed || bridge == null || bridge.getWebView() == null) return;
            WebView webView = bridge.getWebView();
            String url = webView.getUrl();
            if (url != null && url.startsWith(APP_URL)) {
                webView.evaluateJavascript(
                    "(function(){return !!(document.body && document.getElementById('initialLoader'));})()",
                    value -> {
                        if ("true".equals(value)) {
                            dismissSplashOverlay();
                        } else if (!splashDismissed) {
                            uiHandler.postDelayed(domReadyPollRunnable, 350);
                        }
                    }
                );
            } else {
                uiHandler.postDelayed(domReadyPollRunnable, 350);
            }
        }
    };

    private final Runnable slowNetworkHintRunnable = new Runnable() {
        @Override
        public void run() {
            if (!splashDismissed && splashOverlay != null && splashOverlay.getVisibility() == View.VISIBLE) {
                if (splashStatus != null) {
                    splashStatus.setText("الاتصال بطيء على بيانات الهاتف... جاري الفتح");
                }
                if (splashRetryBtn != null) {
                    splashRetryBtn.setVisibility(View.VISIBLE);
                }
            }
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createHighPriorityNotificationChannel();
        configureWebViewAndSplash();
    }

    @Override
    public void onDestroy() {
        uiHandler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private int dp(int value) {
        return (int) TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        );
    }

    private void configureWebViewAndSplash() {
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                WebView webView = this.bridge.getWebView();
                webView.setBackgroundColor(Color.WHITE);
                WebSettings settings = webView.getSettings();
                if (settings != null) {
                    settings.setDomStorageEnabled(true);
                    settings.setCacheMode(WebSettings.LOAD_DEFAULT);
                }
            }
        } catch (Exception ignored) {}

        installNativeSplashOverlay();

        if (this.bridge != null) {
            this.bridge.addWebViewListener(new WebViewListener() {
                @Override
                public void onPageLoaded(WebView webView) {
                    if (splashDismissed) return;
                    uiHandler.post(() -> {
                        if (splashDismissed || webView == null) return;
                        webView.evaluateJavascript(
                            "(function(){return !!(document.body && document.getElementById('initialLoader'));})()",
                            value -> {
                                if ("true".equals(value)) {
                                    dismissSplashOverlay();
                                }
                            }
                        );
                    });
                }

                @Override
                public void onReceivedError(WebView webView) {
                    if (splashDismissed) return;
                    uiHandler.post(() -> {
                        if (splashDismissed || webView == null) return;
                        // Only treat as main-page connection failure if Mogtam3 DOM has not mounted
                        webView.evaluateJavascript(
                            "(function(){return !!(document.body && document.getElementById('initialLoader'));})()",
                            value -> {
                                if ("true".equals(value)) {
                                    dismissSplashOverlay();
                                    return;
                                }
                                if (splashDismissed) return;
                                if (splashSpinner != null) splashSpinner.setVisibility(View.GONE);
                                if (splashStatus != null) {
                                    splashStatus.setText("تعذر الاتصال — تحقق من بيانات الهاتف ثم أعد المحاولة");
                                }
                                if (splashRetryBtn != null) splashRetryBtn.setVisibility(View.VISIBLE);
                            }
                        );
                    });
                }
            });
        }

        uiHandler.postDelayed(domReadyPollRunnable, 350);
        uiHandler.postDelayed(slowNetworkHintRunnable, 8500);
    }

    private void installNativeSplashOverlay() {
        ViewGroup root = findViewById(android.R.id.content);
        if (root == null) return;

        LinearLayout overlay = new LinearLayout(this);
        overlay.setOrientation(LinearLayout.VERTICAL);
        overlay.setGravity(Gravity.CENTER);
        overlay.setBackgroundColor(Color.WHITE);
        overlay.setClickable(true);
        overlay.setFocusable(true);
        overlay.setPadding(dp(28), dp(28), dp(28), dp(28));

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.mogtam3_splash_logo);
        logo.setAdjustViewBounds(true);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        LinearLayout.LayoutParams logoParams = new LinearLayout.LayoutParams(dp(200), ViewGroup.LayoutParams.WRAP_CONTENT);
        logoParams.bottomMargin = dp(24);
        overlay.addView(logo, logoParams);

        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            spinner.setIndeterminateTintList(ColorStateList.valueOf(Color.parseColor("#0E7490")));
        }
        LinearLayout.LayoutParams spinParams = new LinearLayout.LayoutParams(dp(34), dp(34));
        spinParams.bottomMargin = dp(14);
        overlay.addView(spinner, spinParams);

        TextView status = new TextView(this);
        status.setText("جاري فتح مجتمعنا...");
        status.setTextColor(Color.parseColor("#0B1F3A"));
        status.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        status.setTypeface(Typeface.DEFAULT_BOLD);
        status.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams statusParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        statusParams.bottomMargin = dp(18);
        overlay.addView(status, statusParams);

        Button retryBtn = new Button(this);
        retryBtn.setText("إعادة المحاولة");
        retryBtn.setTextColor(Color.WHITE);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        retryBtn.setTypeface(Typeface.DEFAULT_BOLD);
        retryBtn.setAllCaps(false);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#0B1F3A"));
        btnBg.setCornerRadius(dp(24));
        retryBtn.setBackground(btnBg);
        retryBtn.setPadding(dp(28), dp(10), dp(28), dp(10));
        retryBtn.setVisibility(View.GONE);
        retryBtn.setOnClickListener(v -> {
            retryBtn.setVisibility(View.GONE);
            spinner.setVisibility(View.VISIBLE);
            status.setText("جاري إعادة الاتصال...");
            uiHandler.removeCallbacks(domReadyPollRunnable);
            uiHandler.removeCallbacks(slowNetworkHintRunnable);
            uiHandler.postDelayed(domReadyPollRunnable, 350);
            uiHandler.postDelayed(slowNetworkHintRunnable, 8500);
            if (bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().loadUrl(APP_URL);
            }
        });
        overlay.addView(retryBtn);

        FrameLayout.LayoutParams rootParams = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
        root.addView(overlay, rootParams);

        this.splashOverlay = overlay;
        this.splashSpinner = spinner;
        this.splashStatus = status;
        this.splashRetryBtn = retryBtn;
    }

    private void dismissSplashOverlay() {
        if (splashDismissed || splashOverlay == null) return;
        splashDismissed = true;
        uiHandler.removeCallbacks(domReadyPollRunnable);
        uiHandler.removeCallbacks(slowNetworkHintRunnable);
        splashOverlay.animate()
            .alpha(0f)
            .setDuration(220)
            .setListener(new AnimatorListenerAdapter() {
                @Override
                public void onAnimationEnd(Animator animation) {
                    if (splashOverlay != null) {
                        splashOverlay.setVisibility(View.GONE);
                    }
                }
            })
            .start();
    }

    private void createHighPriorityNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;

            // Remove legacy default-sound channel so Android uses the new custom-sound channel
            try {
                manager.deleteNotificationChannel("mogtam3_messages");
            } catch (Exception ignored) {}

            String channelId = "mogtam3_chime_v2";
            CharSequence name = "إشعارات مجتمعنا";
            String description = "إشعارات الرسائل والتفاعلات والمتابعات الفورية بنغمة مجتمعنا المميزة";
            NotificationChannel channel = new NotificationChannel(
                channelId,
                name,
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription(description);
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[]{0, 180, 90, 180});
            channel.enableLights(true);
            channel.setLightColor(Color.parseColor("#0E7490"));
            channel.setShowBadge(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

            Uri soundUri = Uri.parse(
                ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + getPackageName() + "/" + R.raw.mogtam3_chime
            );
            AudioAttributes audioAttrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            channel.setSound(soundUri, audioAttrs);

            manager.createNotificationChannel(channel);
        }
    }
}
