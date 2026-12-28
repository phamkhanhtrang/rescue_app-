"""
WSGI config for sentinel project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/5.2/howto/deployment/wsgi/
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "sentinel.settings")

application = get_wsgi_application()

from ai.crawl_jobs import start_scheduler  # noqa: E402 - cần Django nạp xong app

start_scheduler()
