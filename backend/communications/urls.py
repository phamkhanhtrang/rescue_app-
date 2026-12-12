from django.urls import path
from . import views

urlpatterns = [
    path('notifications/', views.admin_notification_list, name='admin-notification-list'),
    path('notifications/unread-count/', views.admin_notification_unread_count, name='admin-notification-unread-count'),
    path('notifications/<uuid:pk>/read/', views.mark_admin_notification_read, name='admin-notification-read'),

    # Alert CRUD
    path('alerts/', views.alert_list, name='alert-list'),
    path('alerts/create/', views.alert_create, name='alert-create'),
    path('alerts/<uuid:pk>/', views.alert_detail, name='alert-detail'),
    path('alerts/<uuid:pk>/read/', views.alert_read, name='alert-read'),
    path('push-devices/', views.push_device, name='push-device'),

    # Alert Vote (xác nhận cộng đồng)
    path('alerts/<uuid:alert_id>/vote/', views.alert_vote, name='alert-vote'),
]
