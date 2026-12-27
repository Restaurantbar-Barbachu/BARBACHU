package com.barbachu.pos.widget;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lightweight Capacitor plugin bridging src/lib/widgetBridge.ts to Android
 * SharedPreferences and immediate AppWidget redraws.
 */
@CapacitorPlugin(name = "BarbachuWidget")
public class BarbachuWidgetPlugin extends Plugin {
    @PluginMethod
    public void updateSnapshot(PluginCall call) {
        String json = call.getString("json");
        if (json == null || json.trim().isEmpty()) {
            call.reject("Missing widget snapshot json");
            return;
        }
        WidgetSnapshotStore.saveJson(getContext(), json);
        BarbachuWidgetProvider.updateAllWidgets(getContext());
        call.resolve();
    }

    @PluginMethod
    public void clearSnapshot(PluginCall call) {
        WidgetSnapshotStore.clear(getContext());
        BarbachuWidgetProvider.updateAllWidgets(getContext());
        call.resolve();
    }
}
