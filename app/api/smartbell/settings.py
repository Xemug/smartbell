"""Settings read from the environment (and an optional `.env` file)."""

from functools import lru_cache
from typing import Annotated, Any, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from smartbell.notifications.allowlist import EmailAllowlist

DEV_DATABASE_URL = "postgresql+asyncpg://smartbell:smartbell@localhost:5432/smartbell"
DEV_SECRET_KEY = "dev-only-insecure-secret-key"  # noqa: S105 - dev default, refused outside dev
# A `demo-` project cannot reach any real Firebase resource, so dev can't touch the live one.
DEV_FIREBASE_PROJECT_ID = "demo-smartbell"
DEV_FIREBASE_AUTH_EMULATOR_HOST = "127.0.0.1:9099"
DEV_APP_BASE_URL = "http://localhost:5173"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    env: Literal["dev", "test", "prod"] = "dev"
    database_url: str = ""
    secret_key: str = ""
    cors_origins: list[str] = ["http://localhost:5173"]
    firebase_project_id: str = ""
    # firebase-admin skips signature checks when this is set, so anyone could forge a token.
    firebase_auth_emulator_host: str = ""
    # Smartbell staff, not ranch roles: who may read fake-door counts and edit support copy.
    # Matched against a token's *verified* email, so an unconfirmed sign-up can't claim one.
    # Comma-separated in the environment: ADMIN_EMAILS=ana@smartbell.mx,luis@smartbell.mx
    admin_emails: Annotated[list[str], NoDecode] = []
    # Where uploaded profile photos are kept: a Cloud Storage bucket when MEDIA_BUCKET is set
    # (hosted; the deploy sets it), else this local folder (dev, tests).
    media_dir: str = "media"
    media_bucket: str = ""
    # Google Geocoding for Datos Rancho (`services/geocoding`). Unset means OpenStreetMap's free
    # Nominatim, which only allows low volume, so every hosted deploy sets it.
    google_maps_api_key: str = ""
    # RevenueCat (`services/revenuecat`). The webhook refuses every call while either secret is
    # unset. WEBHOOK_AUTH is the whole Authorization header value set in RevenueCat's dashboard.
    revenuecat_webhook_auth: str = ""
    revenuecat_secret_key: str = ""
    revenuecat_api_url: str = "https://api.revenuecat.com"
    revenuecat_allow_sandbox: bool = False
    # Run the daily alert job (`jobs/daily`) inside the API process at 05:00 ranch time. Off by
    # default: Cloud Run scales to zero, so hosted deploys run `python -m smartbell.jobs.daily` on
    # a schedule instead, and several instances would each run it (harmless, it is idempotent).
    daily_job_enabled: bool = False
    # Off-app notifications (`notifications`). EMAIL_PROVIDER picks how email leaves:
    #   ""        off (the default): the daily digest is skipped and says so in the log;
    #   "console" logs each email; "file" writes it to EMAIL_OUTBOX_DIR (dev, previews);
    #   "smtp"    any SMTP server: Mailpit in dev (docker compose), or a provider's relay;
    #   "resend"  Resend's HTTP API with RESEND_API_KEY.
    # Production uses Resend from alertas@smartbell.farm (docs/roadmap/email-digest.md).
    email_provider: Literal["", "console", "file", "smtp", "resend"] = ""
    email_from: str = "Smartbell <alertas@smartbell.farm>"
    # The only addresses email may go to (`notifications.allowlist`), so staging never emails a
    # real customer. Comma-separated addresses and domains: EMAIL_ALLOWLIST=smartbell.farm,
    # ana@gmail.com. Unset (production) means anyone; staging's deploy always sets it. Set but
    # empty is refused, so a blank secret can't quietly mean "anyone".
    email_allowlist: Annotated[list[str] | None, NoDecode] = None
    # The send-volume guard (`notifications.quota`): emails per UTC day and month, by default
    # Resend's free tier. A WARNING is logged at 80%; at the cap the rest of the day is skipped.
    email_daily_limit: int = Field(default=100, ge=0)
    email_monthly_limit: int = Field(default=3000, ge=0)
    email_outbox_dir: str = "outbox"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_starttls: bool = True
    resend_api_key: str = ""
    resend_api_url: str = "https://api.resend.com"
    # Where links in emails point: the web app's origin, no trailing slash.
    app_base_url: str = DEV_APP_BASE_URL
    # Web push (`notifications.push`): the key pair this server signs with, base64url, made by
    # `python -m smartbell.notifications.vapid`, and a contact for the push services (mailto: or
    # https:). All unset: push is off, and the app doesn't offer it. The API only needs the public
    # key; the 06:00 job needs all three. Each environment has its own pair, so a copy of another
    # one's database can't push to its people.
    vapid_public_key: str = ""
    vapid_private_key: str = ""
    vapid_subject: str = ""
    # OneSignal (`services.onesignal`): what farmers do starts the founder's journeys there. Both
    # unset: off, nothing is queued or sent. EMAIL_ALLOWLIST applies here too.
    onesignal_app_id: str = ""
    onesignal_api_key: str = ""
    onesignal_api_url: str = "https://api.onesignal.com"
    # Test-only: lets an `X-Test-Today: YYYY-MM-DD` header set the ranch's date for that request
    # (`routes.animals.get_today`), so the end-to-end suite (app/web/e2e/golden-path.spec.ts) can
    # walk a cow through months of her cycle. Anyone could move a ranch's clock with it, so it is
    # refused when ENV=prod, and no deploy sets it.
    test_clock_enabled: bool = False

    @field_validator("admin_emails", "email_allowlist", mode="before")
    @classmethod
    def _split_email_lists(cls, value: Any) -> Any:
        emails = value.split(",") if isinstance(value, str) else value
        if not isinstance(emails, list):
            return emails
        return [str(email).strip().lower() for email in emails if str(email).strip()]

    @model_validator(mode="after")
    def _require_secrets_outside_dev(self) -> "Settings":
        if self.env == "dev":
            self.database_url = self.database_url or DEV_DATABASE_URL
            self.secret_key = self.secret_key or DEV_SECRET_KEY
            if not self.firebase_project_id:
                self.firebase_project_id = DEV_FIREBASE_PROJECT_ID
                self.firebase_auth_emulator_host = (
                    self.firebase_auth_emulator_host or DEV_FIREBASE_AUTH_EMULATOR_HOST
                )
        required = ("database_url", "secret_key", "firebase_project_id")
        missing = [name for name in required if not getattr(self, name)]
        if missing:
            names = ", ".join(name.upper() for name in missing)
            raise ValueError(f"{names} must be set when ENV={self.env}")
        if self.firebase_auth_emulator_host and not self.firebase_project_id.startswith("demo-"):
            raise ValueError("FIREBASE_AUTH_EMULATOR_HOST needs a demo- FIREBASE_PROJECT_ID")
        if self.email_provider == "smtp" and not self.smtp_host:
            raise ValueError("SMTP_HOST must be set when EMAIL_PROVIDER=smtp")
        if self.email_allowlist is not None:
            if not self.email_allowlist:
                raise ValueError("EMAIL_ALLOWLIST is set but lists no address or domain")
            EmailAllowlist.parse(self.email_allowlist)  # Refuses an entry that is neither.
        if self.email_provider == "resend" and not self.resend_api_key:
            raise ValueError("RESEND_API_KEY must be set when EMAIL_PROVIDER=resend")
        if bool(self.onesignal_app_id) != bool(self.onesignal_api_key):
            raise ValueError("ONESIGNAL_APP_ID and ONESIGNAL_API_KEY must be set together")
        self.app_base_url = self.app_base_url.rstrip("/")
        if self.env == "prod" and self.email_provider and self.app_base_url == DEV_APP_BASE_URL:
            raise ValueError("APP_BASE_URL must be set when ENV=prod and EMAIL_PROVIDER is set")
        if self.env == "prod" and self.vapid_private_key and self.app_base_url == DEV_APP_BASE_URL:
            raise ValueError("APP_BASE_URL must be set when ENV=prod and VAPID_PRIVATE_KEY is set")
        if self.env == "prod" and self.test_clock_enabled:
            raise ValueError("TEST_CLOCK_ENABLED can't be set when ENV=prod")
        if self.env == "prod" and self.firebase_project_id.startswith("demo-"):
            raise ValueError("FIREBASE_PROJECT_ID can't be a demo- project when ENV=prod")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
