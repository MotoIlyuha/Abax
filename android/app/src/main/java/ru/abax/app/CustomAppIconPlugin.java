package ru.abax.app;

import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Collections;

@CapacitorPlugin(name = "CustomAppIcon")
public class CustomAppIconPlugin extends Plugin {
    private static final String SHORTCUT_ID = "abax-custom-icon";

    @PluginMethod
    public void setIcon(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.resolve(result(false));
            return;
        }

        String dataUrl = call.getString("png");
        if (dataUrl == null || !dataUrl.startsWith("data:image/png;base64,") || dataUrl.length() > 2 * 1024 * 1024) {
            call.resolve(result(false));
            return;
        }

        try {
            byte[] bytes = Base64.decode(dataUrl.substring(dataUrl.indexOf(',') + 1), Base64.DEFAULT);
            Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (bitmap == null) {
                call.resolve(result(false));
                return;
            }

            Intent launchIntent = new Intent(getContext(), MainActivity.class);
            launchIntent.setAction(Intent.ACTION_MAIN);
            launchIntent.addCategory(Intent.CATEGORY_LAUNCHER);
            ShortcutInfo shortcut = new ShortcutInfo.Builder(getContext(), SHORTCUT_ID)
                .setShortLabel("Abax")
                .setIntent(launchIntent)
                .setIcon(Icon.createWithBitmap(bitmap))
                .build();

            ShortcutManager manager = getContext().getSystemService(ShortcutManager.class);
            if (manager == null) {
                call.resolve(result(false));
                return;
            }
            boolean pinned = false;
            for (ShortcutInfo item : manager.getPinnedShortcuts()) {
                if (SHORTCUT_ID.equals(item.getId())) {
                    pinned = true;
                    break;
                }
            }
            boolean changed = pinned
                ? manager.updateShortcuts(Collections.singletonList(shortcut))
                : manager.requestPinShortcut(shortcut, null);
            bitmap.recycle();
            call.resolve(result(changed));
        } catch (Exception error) {
            call.resolve(result(false));
        }
    }

    private JSObject result(boolean changed) {
        JSObject value = new JSObject();
        value.put("changed", changed);
        return value;
    }
}
