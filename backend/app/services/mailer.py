"""Outgoing email – a small, swappable seam.

``EMAIL_BACKEND``:

* ``log`` (default) – nothing leaves the machine: the message is written to the log and kept
  in ``outbox`` (last 100), which tests and local development read.
* ``smtp`` – sent through ``SMTP_HOST`` (any provider that speaks SMTP; no SDK, no extra cost
  from Tablio itself).

Demo restaurants never send real email. Sending never raises: a mail server that is down must
not undo the action that triggered the email; ``send`` returns whether it went out.
"""

from __future__ import annotations

import logging
import smtplib
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.message import EmailMessage

from fastapi.concurrency import run_in_threadpool

from app.core.config import settings

log = logging.getLogger("tablio.mail")


@dataclass
class Mail:
    to: list[str]
    subject: str
    text: str
    sent_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))


outbox: deque[Mail] = deque(maxlen=100)


def _smtp(mail: Mail) -> None:
    msg = EmailMessage()
    msg["From"] = settings.EMAIL_FROM
    msg["To"] = ", ".join(mail.to)
    msg["Subject"] = mail.subject
    msg.set_content(mail.text)
    with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as smtp:
        if settings.SMTP_STARTTLS:
            smtp.starttls()
        if settings.SMTP_USER:
            smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
        smtp.send_message(msg)


async def send(to: list[str], subject: str, text: str, *, demo: bool = False) -> bool:
    to = [a for a in dict.fromkeys(to) if a]
    if not to:
        return False
    if demo:
        log.info("mail not sent (demo restaurant)", extra={"subject": subject})
        return False
    mail = Mail(to=to, subject=subject, text=text)
    if settings.EMAIL_BACKEND == "smtp":
        try:
            await run_in_threadpool(_smtp, mail)
        except (OSError, smtplib.SMTPException):
            log.exception("mail failed", extra={"subject": subject})
            return False
    else:
        log.info("mail (log backend)", extra={"to": to, "subject": subject})
    outbox.append(mail)
    return True
