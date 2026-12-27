package com.barbachu.pos.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;
import com.barbachu.pos.MainActivity;
import com.barbachu.pos.R;

/**
 * Native Android home-screen widget displaying Barbachu POS operational metrics
 * read from SharedPreferences, with manual refresh and deep-link quick actions.
 */
public class BarbachuWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_REFRESH_WIDGET = "com.barbachu.pos.ACTION_REFRESH_WIDGET";
    public static final String EXTRA_TARGET_ROUTE = "barbachu_target_route";

    private static final int REQ_OPEN_POS = 301;
    private static final int REQ_OPEN_KITCHEN = 302;
    private static final int REQ_REFRESH = 303;

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        for (int appWidgetId : appWidgetIds) {
            updateWidget(context, appWidgetManager, appWidgetId);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (intent != null && ACTION_REFRESH_WIDGET.equals(intent.getAction())) {
            updateAllWidgets(context);
        }
    }

    public static void updateAllWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        ComponentName provider = new ComponentName(context, BarbachuWidgetProvider.class);
        int[] ids = manager.getAppWidgetIds(provider);
        for (int id : ids) {
            updateWidget(context, manager, id);
        }
    }

    private static void updateWidget(
        Context context,
        AppWidgetManager appWidgetManager,
        int appWidgetId
    ) {
        WidgetSnapshotStore snapshot = WidgetSnapshotStore.load(context);
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.barbachu_widget);

        views.setTextViewText(R.id.widget_open_orders, String.valueOf(snapshot.openOrdersCount));
        views.setTextViewText(R.id.widget_ready_kitchen, String.valueOf(snapshot.readyKitchenCount));
        views.setTextViewText(R.id.widget_daily_sales, snapshot.formattedSales());
        views.setTextViewText(R.id.widget_sync_status, snapshot.statusLabel());
        views.setTextColor(R.id.widget_sync_status, snapshot.statusColor());
        views.setTextViewText(
            R.id.widget_updated_at,
            context.getString(R.string.widget_updated_prefix, snapshot.formattedUpdatedTime())
        );

        PendingIntent posIntent = createRoutePendingIntent(context, REQ_OPEN_POS, "/?view=pos", "pos");
        PendingIntent kitchenIntent = createRoutePendingIntent(
            context,
            REQ_OPEN_KITCHEN,
            "/?view=kitchen",
            "kitchen"
        );

        Intent refreshIntent = new Intent(context, BarbachuWidgetProvider.class);
        refreshIntent.setAction(ACTION_REFRESH_WIDGET);
        PendingIntent refreshPendingIntent = PendingIntent.getBroadcast(
            context,
            REQ_REFRESH,
            refreshIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        views.setOnClickPendingIntent(R.id.widget_root, posIntent);
        views.setOnClickPendingIntent(R.id.widget_btn_pos, posIntent);
        views.setOnClickPendingIntent(R.id.widget_btn_kitchen, kitchenIntent);
        views.setOnClickPendingIntent(R.id.widget_btn_refresh, refreshPendingIntent);

        appWidgetManager.updateAppWidget(appWidgetId, views);
    }

    private static PendingIntent createRoutePendingIntent(
        Context context,
        int requestCode,
        String relativeRoute,
        String routeName
    ) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        intent.setData(Uri.parse("https://localhost" + relativeRoute));
        intent.putExtra(EXTRA_TARGET_ROUTE, routeName);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);

        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
