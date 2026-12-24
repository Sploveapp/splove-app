package com.splove.app;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Masque plein écran Android pendant le login Google natif.
 * Couvre la WebView. N’ouvre aucun Custom Tab et ne touche pas au flux iOS.
 */
@CapacitorPlugin(name = "SploveAndroidOAuthMask")
public class SploveAndroidOAuthMaskPlugin extends Plugin {
    private static final int MASK_ID = 0x5107e01;

    @PluginMethod
    public void showConnecting(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("no_activity");
            return;
        }
        activity.runOnUiThread(() -> {
            showMask(activity);
            call.resolve();
        });
    }

    @PluginMethod
    public void hide(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            hideMask(activity);
            call.resolve();
        });
    }

    private void showMask(Activity activity) {
        ViewGroup content = activity.findViewById(android.R.id.content);
        if (content == null || content.findViewById(MASK_ID) != null) return;

        FrameLayout root = new FrameLayout(activity);
        root.setId(MASK_ID);
        root.setBackgroundColor(Color.parseColor("#0B0B0F"));
        root.setClickable(true);
        root.setFocusable(false);
        root.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);

        LinearLayout stack = new LinearLayout(activity);
        stack.setOrientation(LinearLayout.VERTICAL);
        stack.setGravity(Gravity.CENTER_HORIZONTAL);

        TextView title = new TextView(activity);
        title.setText("Connexion sécurisée…");
        title.setTextColor(Color.argb(240, 255, 255, 255));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        title.setGravity(Gravity.CENTER);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));

        TextView subtitle = new TextView(activity);
        subtitle.setText("Retour automatique dans l'application.");
        subtitle.setTextColor(Color.argb(133, 255, 255, 255));
        subtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        subtitle.setGravity(Gravity.CENTER);

        LinearLayout.LayoutParams subtitleParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        subtitleParams.topMargin = dp(activity, 10);
        stack.addView(title);
        stack.addView(subtitle, subtitleParams);

        int side = dp(activity, 32);
        stack.setPadding(side, 0, side, 0);
        FrameLayout.LayoutParams stackParams = new FrameLayout.LayoutParams(
            dp(activity, 300),
            ViewGroup.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        );
        root.addView(stack, stackParams);

        content.addView(
            root,
            new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        );
        root.bringToFront();
    }

    private void hideMask(Activity activity) {
        ViewGroup content = activity.findViewById(android.R.id.content);
        if (content == null) return;
        View mask = content.findViewById(MASK_ID);
        if (mask != null) content.removeView(mask);
    }

    private static int dp(Activity activity, int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }
}
