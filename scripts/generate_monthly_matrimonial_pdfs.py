#!/usr/bin/env python3
"""
Monthly Matrimonial PDF Generator & Email Dispatcher for KhadayataOnline.

Generates 4 A4 PDFs on the 1st of every month:
  - nri-boys-YYYYMMDD.pdf    (Male, current location outside India)
  - nri-girls-YYYYMMDD.pdf   (Female, current location outside India)
  - india-boys-YYYYMMDD.pdf  (Male, current location in India)
  - india-girls-YYYYMMDD.pdf (Female, current location in India)

Privacy:
  - Candidate email addresses are NEVER included in any generated PDF.
  - Deleted, suspended, and archived matrimonial profiles are omitted from every PDF.

Ad Pages:
  - Pulls active A4-sized PDFs from the `matrimonial_ad_pdfs` table (managed in Admin)
    ordered by `display_order ASC, created_at ASC` and appends them to each PDF.

Delivery:
  - Emails all generated PDFs as attachments (Acumbamail SMTP primary, EmailIT fallback)
    to: roshan@khadayataonline.com, rinashah075@gmail.com
"""

from __future__ import annotations

import base64
import json
import os
import smtplib
import sys
import tempfile
import time
from datetime import datetime, timezone
from email.mime.application import MIMEApplication
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from io import BytesIO
from typing import Any

import pypdf
import qrcode
import requests
from PIL import Image as PilImage
from PIL import ImageOps
from PIL.Image import Resampling

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matrimonial_pdf_helpers import (
    active_profiles_for_monthly_pdf,
    build_profile_sections,
    compute_member_age,
)
from reportlab.lib.colors import black, blue
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas as pdf_canvas
from reportlab.platypus import (
    Frame,
    Image,
    PageBreak,
    PageTemplate,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

# ── Configuration ─────────────────────────────────────────────────────────────

RECIPIENTS = [
    "roshan@khadayataonline.com",
    "rinashah075@gmail.com",
]
ACUMBAMAIL_ME_URL = "https://acumbamail.com/api/1/me/"
ACUMBAMAIL_SMTP_HOST = "smtp.acumbamail.com"
ACUMBAMAIL_SMTP_PORT = 587
EMAILIT_API_URL = "https://api.emailit.com/v2/emails"
FROM_EMAIL = "KhadayataOnline <noreply@khadayataonline.com>"
BARE_FROM_EMAIL = "noreply@khadayataonline.com"
SITE_BASE_URL = os.environ.get("SITE_BASE_URL", "https://khadayataonline.com").rstrip("/")
CONTACT_INFO = "For corrections/updates please contact: +1-682-432-9400 or write to roshan@khadayataonline.com"

MAX_IMAGE_WIDTH = 2.4 * inch
MAX_IMAGE_HEIGHT = 2.8 * inch
JPEG_QUALITY = 82
FOOTER_HORIZONTAL_MARGIN = 0.5 * inch
FOOTER_VERTICAL_POSITION = 20
MAX_COMBINED_ATTACHMENT_BYTES = 8 * 1024 * 1024
PLACEHOLDER_NAME_TOKENS = {"", "member", "pending", "verification"}


# ── Classification & Sorting ──────────────────────────────────────────────────

def is_india_location(country: str | None) -> bool:
    """Return True if the profile's current country is India."""
    if not country:
        return False
    normalized = country.strip().lower()
    return normalized in {"india", "in", "ind", "bharat"}


def normalize_gender(gender: str | None) -> str | None:
    """Normalize gender to 'male' or 'female', or None if unknown."""
    if not gender:
        return None
    g = gender.strip().lower()
    if g in {"male", "m", "boy", "groom"}:
        return "male"
    if g in {"female", "f", "girl", "bride"}:
        return "female"
    return None


def compute_age(member_or_dob: dict[str, Any] | str | None) -> int | None:
    if isinstance(member_or_dob, dict):
        return compute_member_age(member_or_dob)
    if not member_or_dob:
        return None
    return compute_member_age({"dob": member_or_dob})


def is_excluded_member(member: dict[str, Any]) -> bool:
    first = (member.get("first_name") or "").strip().lower()
    last = (member.get("last_name") or "").strip().lower()
    if first == "e2e":
        return True
    if first in PLACEHOLDER_NAME_TOKENS and last in PLACEHOLDER_NAME_TOKENS:
        return True
    return False


def categorize_profiles(
    profiles: list[dict[str, Any]],
    archived_ids: set[str] | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """
    Split active matrimonial profiles into the 4 monthly PDF buckets:
      - nri-boys
      - nri-girls
      - india-boys
      - india-girls
    Each bucket is sorted by age ascending, then first_name ascending.
    Deleted, suspended, and archived profiles are left out of every bucket.
    """
    buckets: dict[str, list[dict[str, Any]]] = {
        "nri-boys": [],
        "nri-girls": [],
        "india-boys": [],
        "india-girls": [],
    }

    for p in active_profiles_for_monthly_pdf(profiles, archived_ids):
        member = p.get("member") or {}
        if is_excluded_member(member):
            continue
        gender = normalize_gender(member.get("gender"))
        if not gender:
            continue

        country = p.get("country") or member.get("current_country")
        in_india = is_india_location(country)

        if in_india and gender == "male":
            buckets["india-boys"].append(p)
        elif in_india and gender == "female":
            buckets["india-girls"].append(p)
        elif not in_india and gender == "male":
            buckets["nri-boys"].append(p)
        elif not in_india and gender == "female":
            buckets["nri-girls"].append(p)

    for key in buckets:
        buckets[key].sort(
            key=lambda item: (
                compute_member_age(item.get("member") or {}) or 999,
                ((item.get("member") or {}).get("first_name") or "").strip().lower(),
            )
        )

    return buckets


# ── Data Loading ──────────────────────────────────────────────────────────────

def load_data_from_json_file(
    path: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[str]]:
    with open(path, "r", encoding="utf-8") as f:
        payload = json.load(f)
    if isinstance(payload, dict):
        archived_ids = {
            str(profile_id)
            for profile_id in (payload.get("archived_profile_ids") or [])
            if str(profile_id).strip()
        }
        return list(payload.get("profiles") or []), list(payload.get("ad_pdfs") or []), archived_ids
    raise ValueError(f"Expected JSON object in {path}")


def fetch_archived_profile_ids(supabase_url: str, headers: dict[str, str]) -> set[str]:
    """Source ids already copied into matrimonial_profiles_archive.

    A missing archive table (404) returns an empty set so older databases
    still generate PDFs. Every other error fails the run.
    """
    archived_ids: set[str] = set()
    offset = 0
    page_size = 1000
    while True:
        archive_url = (
            f"{supabase_url.rstrip('/')}/rest/v1/matrimonial_profiles_archive"
            f"?select=source_profile_id&limit={page_size}&offset={offset}"
        )
        resp = requests.get(archive_url, headers=headers, timeout=30)
        if resp.status_code == 404:
            return set()
        resp.raise_for_status()
        rows = resp.json()
        if not isinstance(rows, list):
            raise RuntimeError("matrimonial_profiles_archive did not return a list")
        if not rows:
            break
        for row in rows:
            source_id = str((row or {}).get("source_profile_id") or "").strip()
            if source_id:
                archived_ids.add(source_id)
        if len(rows) < page_size:
            break
        offset += page_size
    return archived_ids


def fetch_supabase_data(
    supabase_url: str,
    service_role_key: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], set[str]]:
    headers = {
        "apikey": service_role_key,
        "Authorization": f"Bearer {service_role_key}",
        "Accept": "application/json",
    }

    # Fetch active matrimonial profiles with member details.
    # Deleted and archived rows are excluded again before categorization.
    profiles_url = (
        f"{supabase_url.rstrip('/')}/rest/v1/matrimonial_profiles"
        "?select=*,member:members!matrimonial_profiles_member_id_fkey("
        "id,global_id,first_name,last_name,gender,dob,birth_year,birth_month,photo_url,social_links,chapters(name))"
        "&is_deleted=eq.false"
        "&deleted_at=is.null"
        "&limit=5000"
    )
    resp = requests.get(profiles_url, headers=headers, timeout=30)
    resp.raise_for_status()
    profiles = resp.json()
    archived_ids = fetch_archived_profile_ids(supabase_url, headers)
    profiles = active_profiles_for_monthly_pdf(profiles, archived_ids)

    # Fetch active A4 ad PDFs in display order
    ads_url = (
        f"{supabase_url.rstrip('/')}/rest/v1/matrimonial_ad_pdfs"
        "?select=id,title,file_url,display_order"
        "&is_active=eq.true"
        "&order=display_order.asc,created_at.asc"
    )
    ads_resp = requests.get(ads_url, headers=headers, timeout=30)
    ads_resp.raise_for_status()
    ad_pdfs = ads_resp.json()

    return profiles, ad_pdfs, archived_ids


# ── Image & QR Helpers ────────────────────────────────────────────────────────

def fetch_optimized_photo(photo_url: str | None) -> BytesIO | None:
    if not photo_url or not photo_url.startswith("http"):
        return None
    for attempt in range(2):
        try:
            res = requests.get(photo_url, timeout=10)
            if res.status_code != 200:
                continue
            pil_img = ImageOps.exif_transpose(PilImage.open(BytesIO(res.content)))
            if pil_img.mode in ("RGBA", "P"):
                bg = PilImage.new("RGB", pil_img.size, (255, 255, 255))
                bg.paste(pil_img, (0, 0), pil_img if pil_img.mode == "RGBA" else None)
                pil_img = bg
            elif pil_img.mode != "RGB":
                pil_img = pil_img.convert("RGB")

            w, h = pil_img.size
            scale = min(int(MAX_IMAGE_WIDTH) / w, int(MAX_IMAGE_HEIGHT) / h)
            if scale < 1:
                pil_img = pil_img.resize((int(w * scale), int(h * scale)), Resampling.LANCZOS)

            buf = BytesIO()
            pil_img.save(buf, format="JPEG", quality=JPEG_QUALITY)
            buf.seek(0)
            return buf
        except Exception:
            if attempt == 0:
                time.sleep(1)
    return None


def make_qr_image(profile_id: str) -> BytesIO | None:
    try:
        url = f"{SITE_BASE_URL}/matrimonial/{profile_id}"
        qr = qrcode.QRCode(version=1, error_correction=qrcode.constants.ERROR_CORRECT_L, box_size=6, border=2)
        qr.add_data(url)
        qr.make(fit=True)
        img = qr.make_image(fill_color="black", back_color="white")
        buf = BytesIO()
        img.save(buf, format="PNG")
        buf.seek(0)
        return buf
    except Exception:
        return None


def esc(val: Any) -> str:
    return (
        str(val)
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


def format_field(label: str, value: Any) -> str | None:
    if value is None:
        return None
    text = ", ".join(str(v) for v in value if v) if isinstance(value, list) else str(value).strip()
    if not text or text.lower() in {"none", "nan", "null"}:
        return None
    return f"<b>{esc(label)}:</b> {esc(text)}"


# ── PDF Builder ───────────────────────────────────────────────────────────────

def build_category_pdf(
    title: str,
    profiles: list[dict[str, Any]],
    output_path: str,
    ad_pdf_paths: list[str],
) -> None:
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("TitleHeader", parent=styles["h1"], alignment=TA_CENTER, fontSize=24, spaceAfter=14, fontName="Helvetica-Bold")
    sub_style = ParagraphStyle("TitleSub", parent=styles["Normal"], alignment=TA_CENTER, fontSize=12, spaceAfter=8, fontName="Helvetica")
    count_style = ParagraphStyle("Count", parent=styles["Normal"], alignment=TA_CENTER, fontSize=14, spaceAfter=10, fontName="Helvetica-Bold")
    name_style = ParagraphStyle("ProfileName", parent=styles["h1"], alignment=TA_LEFT, fontSize=15, spaceAfter=4, fontName="Helvetica-Bold")
    id_style = ParagraphStyle("ProfileId", parent=styles["Normal"], alignment=TA_LEFT, fontSize=10.5, spaceAfter=3, fontName="Helvetica-Bold", textColor=blue)
    sec_style = ParagraphStyle("Section", parent=styles["h2"], alignment=TA_LEFT, fontSize=10.5, spaceBefore=5, spaceAfter=2, fontName="Helvetica-Bold")
    data_style = ParagraphStyle("Data", parent=styles["Normal"], fontSize=8.5, spaceAfter=1, leading=10.5, fontName="Helvetica")

    doc = SimpleDocTemplate(
        output_path,
        pagesize=A4,
        leftMargin=0.5 * inch,
        rightMargin=0.5 * inch,
        topMargin=0.45 * inch,
        bottomMargin=0.55 * inch,
    )
    frame = Frame(
        doc.leftMargin,
        doc.bottomMargin + 18,
        doc.width,
        doc.height - 22,
        id="normal",
    )
    doc.addPageTemplates([PageTemplate(id="Main", frames=[frame])])

    story: list[Any] = [
        Spacer(1, 1.2 * inch),
        Paragraph(esc(title), title_style),
        Spacer(1, 0.25 * inch),
        Paragraph(f"Generated on {datetime.now(timezone.utc).strftime('%d-%b-%Y')}", sub_style),
        Paragraph(f"Total Profiles: {len(profiles)}", count_style),
        Spacer(1, 0.2 * inch),
        Paragraph(esc(CONTACT_INFO), sub_style),
        Paragraph(f"Browse live profiles at {SITE_BASE_URL}/matrimonial", sub_style),
        Paragraph("Note: Candidate addresses and private login details are intentionally omitted. Use KhadayataOnline to message candidates privately.", sub_style),
        PageBreak(),
    ]

    for idx, p in enumerate(profiles, start=1):
        m = p.get("member") or {}
        full_name = f"{m.get('first_name') or ''} {m.get('last_name') or ''}".strip() or "Community Member"
        age = compute_member_age(m)
        photo_url = m.get("photo_url") or (p.get("photos") or [None])[0]
        photo_buf = fetch_optimized_photo(photo_url)

        if photo_buf:
            pil_img = PilImage.open(photo_buf)
            ow, oh = pil_img.size
            ratio = oh / ow if ow else 1.0
            nw = MAX_IMAGE_WIDTH
            nh = nw * ratio
            if nh > MAX_IMAGE_HEIGHT:
                nh = MAX_IMAGE_HEIGHT
                nw = nh / ratio
            photo_buf.seek(0)
            img_flowable: Any = Image(photo_buf, width=nw, height=nh)
        else:
            img_flowable = Paragraph("Photo not available", data_style)

        right_col: list[Any] = [img_flowable, Spacer(1, 0.15 * inch)]
        qr_buf = make_qr_image(str(p.get("id", "")))
        if qr_buf:
            right_col.append(Paragraph("<b>Scan for Live Profile</b>", data_style))
            right_col.append(Image(qr_buf, width=1.3 * inch, height=1.3 * inch))

        sections = build_profile_sections(p, age)
        left_col: list[Any] = [
            Paragraph(f"Profile #{idx} | {esc(m.get('global_id') or p.get('external_profile_id') or '')}", id_style),
            Paragraph(esc(full_name), name_style),
            Paragraph("Personal & Location", sec_style),
        ]

        # Private login/address details are intentionally omitted from exported PDFs.
        for label, value in sections["personal"]:
            line = format_field(label, value)
            if line:
                left_col.append(Paragraph(line, data_style))

        left_col.append(Paragraph("Education, Career & Lifestyle", sec_style))
        for label, value in sections["career_lifestyle"]:
            line = format_field(label, value)
            if line:
                left_col.append(Paragraph(line, data_style))

        table = Table([[left_col, right_col]], colWidths=[4.65 * inch, 2.55 * inch])
        table.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("ALIGN", (0, 0), (-1, -1), "LEFT"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ]))
        story.append(table)

        story.append(Paragraph("Family & Partner Preferences", sec_style))
        for label, value in sections["family_partner"]:
            line = format_field(label, value)
            if line:
                story.append(Paragraph(line, data_style))

        if idx < len(profiles):
            story.append(PageBreak())

    doc.build(story)

    # Append Admin-configured A4 ad PDFs (`ad_pages`)
    if ad_pdf_paths:
        merge_ad_pdfs(output_path, ad_pdf_paths)

    # Add Page X of Y footer
    add_pagination(output_path)


def merge_ad_pdfs(main_pdf_path: str, ad_pdf_paths: list[str]) -> None:
    writer = pypdf.PdfWriter()
    main_reader = pypdf.PdfReader(main_pdf_path)
    for page in main_reader.pages:
        writer.add_page(page)

    for ad_path in ad_pdf_paths:
        try:
            ad_reader = pypdf.PdfReader(ad_path)
            for page in ad_reader.pages:
                writer.add_page(page)
        except Exception as exc:
            print(f"Warning: skipping unreadable ad PDF {ad_path}: {exc}")

    tmp_path = f"{main_pdf_path}.merged.tmp"
    with open(tmp_path, "wb") as f:
        writer.write(f)
    os.replace(tmp_path, main_pdf_path)


def add_pagination(pdf_path: str) -> None:
    writer = pypdf.PdfWriter(clone_from=pdf_path)
    total_pages = len(writer.pages)
    created = datetime.now(timezone.utc).strftime("%d-%b-%Y")
    page_width, _ = A4

    for idx, page in enumerate(writer.pages, start=1):
        packet = BytesIO()
        can = pdf_canvas.Canvas(packet, pagesize=A4)
        can.setFont("Helvetica", 9)
        can.setFillColor(black)
        can.drawString(FOOTER_HORIZONTAL_MARGIN, FOOTER_VERTICAL_POSITION, f"Generated on: {created}")
        right_text = f"Page {idx} of {total_pages}"
        rw = can.stringWidth(right_text, "Helvetica", 9)
        can.drawString(page_width - FOOTER_HORIZONTAL_MARGIN - rw, FOOTER_VERTICAL_POSITION, right_text)
        can.save()
        footer_page = pypdf.PdfReader(packet).pages[0]
        page.merge_page(footer_page)

    tmp_path = f"{pdf_path}.paged.tmp"
    with open(tmp_path, "wb") as f:
        writer.write(f)
    os.replace(tmp_path, pdf_path)


# ── Email Delivery (Acumbamail SMTP Primary + EmailIT Fallback) ───────────────

def resolve_acumbamail_smtp_user(acumbamail_token: str) -> str:
    res = requests.post(
        ACUMBAMAIL_ME_URL,
        data={"auth_token": acumbamail_token, "response_type": "json"},
        timeout=15,
    )
    res.raise_for_status()
    data = res.json()
    email = (data.get("email") or "").strip()
    if not email:
        raise RuntimeError(f"Acumbamail /me/ did not return account email: {data}")
    return email


def build_email_summary_html(
    date_human: str,
    counts: dict[str, int],
    batch_files: list[tuple[str, str]],
    batch_index: int,
    total_batches: int,
) -> str:
    part_note = f" (Part {batch_index} of {total_batches})" if total_batches > 1 else ""
    attached_list = "".join(f"<li>{esc(name)}</li>" for name, _ in batch_files)
    return (
        f"<h2>KhadayataOnline Monthly Matrimonial PDFs — {esc(date_human)}{esc(part_note)}</h2>"
        "<p>Please find attached the auto-generated monthly matrimonial directories (candidate emails excluded):</p>"
        "<ul>"
        f"<li><strong>NRI Boys</strong>: {counts['nri-boys']} profiles</li>"
        f"<li><strong>NRI Girls</strong>: {counts['nri-girls']} profiles</li>"
        f"<li><strong>India Boys</strong>: {counts['india-boys']} profiles</li>"
        f"<li><strong>India Girls</strong>: {counts['india-girls']} profiles</li>"
        "</ul>"
        f"<p><strong>Attached in this email:</strong></p><ul>{attached_list}</ul>"
    )


def send_batch_via_acumbamail_smtp(
    acumbamail_token: str,
    recipients: list[str],
    subject: str,
    html: str,
    batch_files: list[tuple[str, str]],
) -> None:
    smtp_user = resolve_acumbamail_smtp_user(acumbamail_token)
    msg = MIMEMultipart()
    msg["From"] = FROM_EMAIL
    msg["To"] = ", ".join(recipients)
    msg["Reply-To"] = BARE_FROM_EMAIL
    msg["Subject"] = subject
    msg.attach(MIMEText(html, "html", "utf-8"))

    for filename, path in batch_files:
        with open(path, "rb") as f:
            part = MIMEApplication(f.read(), _subtype="pdf")
        part.add_header("Content-Disposition", "attachment", filename=filename)
        msg.attach(part)

    with smtplib.SMTP(ACUMBAMAIL_SMTP_HOST, ACUMBAMAIL_SMTP_PORT, timeout=60) as server:
        server.ehlo()
        server.starttls()
        server.ehlo()
        server.login(smtp_user, acumbamail_token)
        server.sendmail(BARE_FROM_EMAIL, recipients, msg.as_string())


def send_batch_via_emailit(
    emailit_api_key: str,
    recipients: list[str],
    subject: str,
    html: str,
    batch_files: list[tuple[str, str]],
) -> None:
    attachments = []
    for filename, path in batch_files:
        with open(path, "rb") as f:
            encoded = base64.b64encode(f.read()).decode("ascii")
        attachments.append({
            "filename": filename,
            "content": encoded,
            "content_type": "application/pdf",
        })

    payload = {
        "from": FROM_EMAIL,
        "to": recipients,
        "subject": subject,
        "html": html,
        "attachments": attachments,
    }

    res = requests.post(
        EMAILIT_API_URL,
        headers={
            "Authorization": f"Bearer {emailit_api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=90,
    )
    if not res.ok:
        raise RuntimeError(f"Emailit API error ({res.status_code}): {res.text}")


def chunk_attachments_by_size(
    pdf_files: list[tuple[str, str]],
    max_bytes: int = MAX_COMBINED_ATTACHMENT_BYTES,
) -> list[list[tuple[str, str]]]:
    total_size = sum(os.path.getsize(path) for _, path in pdf_files)
    if total_size <= max_bytes:
        return [pdf_files]
    return [[item] for item in pdf_files]


def dispatch_pdfs(
    acumbamail_token: str,
    emailit_api_key: str,
    pdf_files: list[tuple[str, str]],
    counts: dict[str, int],
    recipients: list[str],
) -> None:
    date_human = datetime.now(timezone.utc).strftime("%B %Y")
    batches = chunk_attachments_by_size(pdf_files)
    total_batches = len(batches)

    for idx, batch_files in enumerate(batches, start=1):
        suffix = f" (Part {idx}/{total_batches} — {batch_files[0][0]})" if total_batches > 1 else ""
        subject = f"KhadayataOnline Monthly Matrimonial PDFs — {date_human}{suffix}"
        html = build_email_summary_html(date_human, counts, batch_files, idx, total_batches)
        names = ", ".join(name for name, _ in batch_files)

        acumba_err: Exception | None = None
        if acumbamail_token:
            try:
                send_batch_via_acumbamail_smtp(acumbamail_token, recipients, subject, html, batch_files)
                print(f"Sent batch {idx}/{total_batches} ({names}) via Acumbamail SMTP to {', '.join(recipients)}")
                continue
            except Exception as exc:
                acumba_err = exc
                print(f"Warning: Acumbamail SMTP failed for batch {idx}/{total_batches}: {exc}")

        if emailit_api_key:
            try:
                send_batch_via_emailit(emailit_api_key, recipients, subject, html, batch_files)
                print(f"Sent batch {idx}/{total_batches} ({names}) via EmailIT fallback to {', '.join(recipients)}")
                continue
            except Exception as exc:
                raise RuntimeError(
                    f"Both Acumbamail SMTP ({acumba_err}) and EmailIT ({exc}) failed for {names}"
                ) from exc

        raise RuntimeError(f"Email dispatch failed for {names}: {acumba_err or 'no provider credentials'}")


def main() -> int:
    data_json_file = os.environ.get("DATA_JSON_FILE", "").strip()
    supabase_url = os.environ.get("SUPABASE_URL", "").strip()
    service_role_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    acumbamail_token = os.environ.get("ACUMBAMAIL_AUTH_TOKEN", "").strip()
    emailit_key = os.environ.get("EMAILIT_API_KEY", "").strip()
    output_dir_env = os.environ.get("OUTPUT_DIR", "").strip()
    recipients_override = os.environ.get("RECIPIENTS_OVERRIDE", "").strip()
    dry_run = os.environ.get("DRY_RUN", "").lower() in {"1", "true", "yes"}

    recipients = (
        [r.strip() for r in recipients_override.split(",") if r.strip()]
        if recipients_override
        else list(RECIPIENTS)
    )

    if data_json_file:
        profiles, ad_pdf_rows, archived_ids = load_data_from_json_file(data_json_file)
    elif supabase_url and service_role_key:
        profiles, ad_pdf_rows, archived_ids = fetch_supabase_data(supabase_url, service_role_key)
    else:
        print(
            "Error: Either DATA_JSON_FILE or (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY) are required.",
            file=sys.stderr,
        )
        return 1

    date_str = datetime.now(timezone.utc).strftime("%Y%m%d")
    buckets = categorize_profiles(profiles, archived_ids)

    with tempfile.TemporaryDirectory() as tmpdir:
        out_dir = output_dir_env or tmpdir
        os.makedirs(out_dir, exist_ok=True)

        # Download active A4 ad PDFs
        ad_pdf_paths: list[str] = []
        for idx, ad in enumerate(ad_pdf_rows):
            url = ad.get("file_url")
            if not url:
                continue
            try:
                r = requests.get(url, timeout=20)
                r.raise_for_status()
                ad_file = os.path.join(tmpdir, f"ad_{idx:03d}.pdf")
                with open(ad_file, "wb") as f:
                    f.write(r.content)
                ad_pdf_paths.append(ad_file)
            except Exception as exc:
                print(f"Warning: could not download ad PDF {ad.get('title')}: {exc}")

        specs = [
            ("nri-boys", f"nri-boys-{date_str}.pdf", "Khadayata NRI Matrimony — Boys"),
            ("nri-girls", f"nri-girls-{date_str}.pdf", "Khadayata NRI Matrimony — Girls"),
            ("india-boys", f"india-boys-{date_str}.pdf", "Khadayata India Matrimony — Boys"),
            ("india-girls", f"india-girls-{date_str}.pdf", "Khadayata India Matrimony — Girls"),
        ]

        generated: list[tuple[str, str]] = []
        for key, filename, title in specs:
            out_path = os.path.join(out_dir, filename)
            build_category_pdf(title, buckets[key], out_path, ad_pdf_paths)
            size_mb = os.path.getsize(out_path) / (1024 * 1024)
            generated.append((filename, out_path))
            print(f"Generated {filename} ({len(buckets[key])} profiles, {len(ad_pdf_paths)} ad PDFs, {size_mb:.2f} MB)")

        counts = {k: len(v) for k, v in buckets.items()}
        if dry_run:
            print("DRY_RUN enabled — skipping email dispatch.")
            return 0

        if not acumbamail_token and not emailit_key:
            print("Error: ACUMBAMAIL_AUTH_TOKEN or EMAILIT_API_KEY is required to send emails.", file=sys.stderr)
            return 1

        dispatch_pdfs(acumbamail_token, emailit_key, generated, counts, recipients)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
