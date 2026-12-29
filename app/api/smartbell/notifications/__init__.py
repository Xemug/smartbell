"""Notifications (docs/roadmap/email-digest.md; alerts-dashboard-reports.md 1.6 and §3.3).

- `channels`: how a message leaves, behind one `Channel` interface: in-app, console, file,
  email over SMTP or Resend, and web push. `channels.email.email_channel(settings)` picks the
  email one.
- `templates`: what a message says, rendered from the template variables.
- `service`: sends one message to one user on one channel and logs it as a `Notification` row.
- `digest`: the daily multi-ranch alert email, sent by the 06:00 job.
- `push`: the same tasks as one push notification a day, from the same job.
- `subscriptions`: the devices a person turned push on in.
"""
