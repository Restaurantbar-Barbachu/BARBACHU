package com.barbachu.pos.widget;

import android.content.Context;
import android.content.SharedPreferences;
import java.text.NumberFormat;
import java.util.Locale;
import org.json.JSONObject;

/**
 * SharedPreferences-backed store for the non-sensitive BarbachuWidgetSnapshot JSON
 * written by the Capacitor bridge and read by BarbachuWidgetProvider.
 */
public final class WidgetSnapshotStore {
    public static final String PREFS_NAME = "barbachu_widget_prefs";
    public static final String KEY_SNAPSHOT = "barbachu_widget_snapshot";

    public final int openOrdersCount;
    public final int readyKitchenCount;
    public final int dailySalesCents;
    public final String syncStatus;
    public final String updatedAt;

    public WidgetSnapshotStore(
        int openOrdersCount,
        int readyKitchenCount,
        int dailySalesCents,
        String syncStatus,
        String updatedAt
    ) {
        this.openOrdersCount = Math.max(0, openOrdersCount);
        this.readyKitchenCount = Math.max(0, readyKitchenCount);
        this.dailySalesCents = Math.max(0, dailySalesCents);
        this.syncStatus = sanitizeStatus(syncStatus);
        this.updatedAt = updatedAt != null ? updatedAt : "";
    }

    public static WidgetSnapshotStore load(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SNAPSHOT, null);
        if (raw == null || raw.trim().isEmpty()) {
            return new WidgetSnapshotStore(0, 0, 0, "offline", "");
        }
        try {
            JSONObject obj = new JSONObject(raw);
            return new WidgetSnapshotStore(
                obj.optInt("openOrdersCount", 0),
                obj.optInt("readyKitchenCount", 0),
                obj.optInt("dailySalesCents", 0),
                obj.optString("syncStatus", "offline"),
                obj.optString("updatedAt", "")
            );
        } catch (Exception ignored) {
            return new WidgetSnapshotStore(0, 0, 0, "offline", "");
        }
    }

    public static void saveJson(Context context, String json) {
        if (json == null || json.trim().isEmpty()) {
            return;
        }
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_SNAPSHOT, json).apply();
    }

    public static void clear(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().remove(KEY_SNAPSHOT).apply();
    }

    public String formattedSales() {
        NumberFormat format = NumberFormat.getCurrencyInstance(Locale.forLanguageTag("es-MX"));
        return format.format(dailySalesCents / 100.0);
    }

    public String statusLabel() {
        switch (syncStatus) {
            case "synced":
                return "Sincronizado";
            case "syncing":
                return "Sincronizando";
            case "error":
                return "Error";
            default:
                return "Sin conexión";
        }
    }

    public int statusColor() {
        switch (syncStatus) {
            case "synced":
                return 0xFF25D366;
            case "syncing":
                return 0xFFE5A43B;
            case "error":
                return 0xFFE05252;
            default:
                return 0xFFB5A996;
        }
    }

    public String formattedUpdatedTime() {
        if (updatedAt.length() >= 16) {
            // Extracts HH:mm from ISO-8601 string safely as compact fallback
            int tIdx = updatedAt.indexOf('T');
            if (tIdx >= 0 && updatedAt.length() >= tIdx + 6) {
                return updatedAt.substring(tIdx + 1, tIdx + 6) + " UTC";
            }
        }
        return "—";
    }

    private static String sanitizeStatus(String status) {
        if ("synced".equals(status) || "syncing".equals(status) || "error".equals(status)) {
            return status;
        }
        return "offline";
    }
}
