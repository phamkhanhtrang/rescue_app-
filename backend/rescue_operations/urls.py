from django.urls import path
from . import (
    ble_views,
    dashboard_views,
    field_report_views,
    flow,
    route_views,
    sos_views,
    zone_views,
)

urlpatterns = [
    # Dashboard thống kê
    path('dashboard/', dashboard_views.dashboard_stats, name='dashboard-stats'),

    # Zone CRUD
    path('zones/', zone_views.zone_list, name='zone-list'),
    path('zones/create/', zone_views.zone_create, name='zone-create'),
    path('zones/unread-count/', zone_views.zone_unread_count, name='zone-unread-count'),
    path('zones/<uuid:pk>/seen/', zone_views.mark_zone_seen, name='zone-mark-seen'),
    path('zones/<uuid:pk>/', zone_views.zone_detail, name='zone-detail'),
    path('zones/manage/', flow.manage_zone, name='zone-manage'),

    # SOS Signal
    path('sos/', sos_views.sos_list, name='sos-list'),
    path('sos/draft/', flow.draft, name='sos-draft'),
    path('sos/create/', flow.create, name='sos-create'),
    path('sos/anonymous/', flow.create, name='sos-anonymous-create'),
    path('sos/bulk-offline-sync/', ble_views.bulk_offline_sync, name='sos-bulk-offline-sync'),
    path('sos/unread-count/', flow.sos_unread_count, name='sos-unread-count'),
    path('sos/<uuid:pk>/seen/', flow.mark_sos_seen, name='sos-mark-seen'),
    path('sos/<uuid:pk>/', flow.detail, name='sos-detail'),

    # SOS Images
    path('sos/<uuid:sos_id>/images/', flow.image_upload, name='sos-image-upload'),
    path('get-route/', route_views.get_rescue_route_api, name='get-route'),

    # Báo cáo hiện trường từ người dân & Vote xác thực (T2 + T3 + T4 + S2 + S4)
    path('field-reports/', field_report_views.field_report_list, name='field-report-list'),
    path('field-reports/preview-road/', field_report_views.preview_road_segment, name='field-report-preview-road'),
    path('field-reports/create/', field_report_views.field_report_create, name='field-report-create'),
    path('field-reports/<uuid:pk>/', field_report_views.field_report_detail, name='field-report-detail'),
    path('field-reports/<uuid:pk>/vote/', field_report_views.field_report_vote, name='field-report-vote'),
    path('safety-check/', field_report_views.safety_check, name='safety-check'),

    # Virtual BLE relay: giả lập sóng BLE qua mạng, chỉ bật khi DEBUG / BLE_VIRTUAL_RELAY_ENABLED
    path('ble-grid/packets/', ble_views.ble_virtual_relay, name='ble-virtual-relay'),
]
