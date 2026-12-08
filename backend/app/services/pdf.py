"""PDFs made locally with reportlab: the report summary and the table QR cards."""

from __future__ import annotations

import io
from dataclasses import dataclass
from pathlib import Path

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, A6
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from app.schemas.reports import Report

INK = colors.HexColor("#16181A")
MUTED = colors.HexColor("#5E6368")
LINE = colors.HexColor("#E3E4E1")
FAINT = colors.HexColor("#9A9C98")
PERIOD = {"day": "Ditore", "week": "Javore", "month": "Mujore"}


def euro(v: float) -> str:
    return f"{v:,.2f} €".replace(",", " ").replace(".", ",")


def _change(now: float, before: float) -> str:
    if not before:
        return "–"
    pct = (now - before) / before * 100
    return f"{'+' if pct >= 0 else ''}{pct:.0f}%"


def report_pdf(restaurant: str, r: Report) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm)
    st = getSampleStyleSheet()
    h1, small = st["Title"], st["Normal"]
    h1.alignment = 0
    story = [
        Paragraph(f"{restaurant} – Raporti {PERIOD[r.period].lower()}", h1),
        Paragraph(f"{r.start.strftime('%d.%m.%Y')} – {r.end.strftime('%d.%m.%Y')}", small),
        Spacer(1, 6 * mm),
    ]
    t, p = r.totals, r.previous
    kpis = [
        ["Të ardhurat", "Porosi", "Porosia mesatare", "Koha në kuzhinë"],
        [
            euro(t.revenue),
            str(t.orders),
            euro(t.avg_order),
            f"{t.kitchen_min:.1f} min" if t.kitchen_min is not None else "–",
        ],
        [
            _change(t.revenue, p.revenue),
            _change(t.orders, p.orders),
            _change(t.avg_order, p.avg_order),
            "vs. periudha e kaluar",
        ],
    ]
    story.append(_table(kpis, header=True, widths=[42 * mm] * 4))
    story += [Spacer(1, 7 * mm), Paragraph("Të ardhurat", st["Heading3"])]
    rows = [["Ora" if r.period == "day" else "Data", "Porosi", "Të ardhurat"]]
    rows += [[pt.label, str(pt.orders), euro(pt.revenue)] for pt in r.series]
    story.append(_table(rows, header=True, widths=[50 * mm, 30 * mm, 40 * mm]))
    story += [Spacer(1, 7 * mm), Paragraph("Më të shiturat", st["Heading3"])]
    rows = [["Artikulli", "Copë", "Të ardhurat"]] + [[i.name, str(i.quantity), euro(i.revenue)] for i in r.best_sellers]
    story.append(_table(rows, header=True, widths=[90 * mm, 25 * mm, 40 * mm]))
    if r.worst_sellers:
        story += [Spacer(1, 7 * mm), Paragraph("Më pak të shiturat", st["Heading3"])]
        rows = [["Artikulli", "Copë", "Të ardhurat"]]
        rows += [[i.name, str(i.quantity), euro(i.revenue)] for i in r.worst_sellers]
        story.append(_table(rows, header=True, widths=[90 * mm, 25 * mm, 40 * mm]))
    story += [Spacer(1, 8 * mm), Paragraph("Powered by tablio", small)]
    doc.build(story)
    return buf.getvalue()


def _table(rows: list[list[str]], header: bool, widths: list[float]) -> Table:
    t = Table(rows, colWidths=widths, hAlign="LEFT")
    style = [
        ("FONT", (0, 0), (-1, -1), "Helvetica", 9.5),
        ("TEXTCOLOR", (0, 0), (-1, -1), INK),
        ("LINEBELOW", (0, 0), (-1, -1), 0.4, LINE),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
    ]
    if header:
        style += [("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 9.5), ("TEXTCOLOR", (0, 0), (-1, 0), MUTED)]
    t.setStyle(TableStyle(style))
    return t


# --------------------------------------------------------------------------- QR cards
def _qr(c: canvas.Canvas, url: str, x: float, y: float, size: float) -> None:
    widget = QrCodeWidget(url, barLevel="M")
    x0, y0, x1, y1 = widget.getBounds()
    d = Drawing(size, size, transform=[size / (x1 - x0), 0, 0, size / (y1 - y0), 0, 0])
    d.add(widget)
    renderPDF.draw(d, c, x, y)


@dataclass
class QrCard:
    number: int
    url: str
    zone: str = ""


def _logo(path: Path | None) -> ImageReader | None:
    if not path:
        return None
    try:
        return ImageReader(str(path))
    except Exception:  # an unreadable logo must never stop the cards from printing
        return None


def _card(c: canvas.Canvas, restaurant: str, card: QrCard, logo: ImageReader | None, x, y, w, h) -> None:
    """One table card: logo, restaurant, QR, "TAVOLINA 7", how to use it – scaled to the slot."""
    k = h / A6[1]  # 1.0 on an A6 page, smaller on the 6-per-sheet layout
    inset = 5 * mm * k
    c.setStrokeColor(LINE)
    c.setLineWidth(0.6)
    c.roundRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset, 5 * mm * k)
    cx = x + w / 2
    top = y + h - inset - 9 * mm * k
    if logo:
        size = 16 * mm * k
        iw, ih = logo.getSize()
        lw, lh = (size, size * ih / iw) if iw >= ih else (size * iw / ih, size)
        c.drawImage(logo, cx - lw / 2, top - lh, lw, lh, mask="auto", preserveAspectRatio=True)
        top -= size + 5 * mm * k
    c.setFillColor(INK)
    c.setFont("Times-Roman", 13 * k)
    c.drawCentredString(cx, top - 3 * mm * k, restaurant)
    top -= 9 * mm * k
    qr = min(w * 0.5, h * 0.36)
    pad = 3 * mm * k
    c.setStrokeColor(LINE)
    c.roundRect(cx - qr / 2 - pad, top - qr - pad, qr + 2 * pad, qr + 2 * pad, 3 * mm * k)
    _qr(c, card.url, cx - qr / 2, top - qr, qr)
    top -= qr + pad + 9 * mm * k
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 6.5 * k)
    c.drawCentredString(cx, top, "TAVOLINA  ·  TABLE", charSpace=1.6 * k)
    c.setFillColor(INK)
    c.setFont("Times-Roman", 30 * k)
    c.drawCentredString(cx, top - 11 * mm * k, str(card.number))
    c.setFillColor(MUTED)
    c.setFont("Helvetica", 7.5 * k)
    if card.zone:
        c.drawCentredString(cx, top - 15.5 * mm * k, card.zone)
    c.drawCentredString(cx, y + inset + 9 * mm * k, "Skanoni për menynë dhe porositni · Scan to order")
    c.setFillColor(FAINT)
    c.setFont("Helvetica", 6 * k)
    c.drawCentredString(cx, y + inset + 4.5 * mm * k, "tablio")


def qr_pdf(restaurant: str, cards: list[QrCard], layout: str, logo: Path | None = None) -> bytes:
    """``a6``: one card per A6 page; ``sheet``: 6 cards on an A4 sheet (cut along the frames)."""
    buf = io.BytesIO()
    image = _logo(logo)
    if layout == "a6":
        c = canvas.Canvas(buf, pagesize=A6)
        w, h = A6
        for card in cards:
            _card(c, restaurant, card, image, 0, 0, w, h)
            c.showPage()
    else:
        c = canvas.Canvas(buf, pagesize=A4)
        w, h = A4
        cw, ch = w / 2, h / 3
        for n, card in enumerate(cards):
            slot = n % 6
            if n and slot == 0:
                c.showPage()
            col, row = slot % 2, slot // 2
            _card(c, restaurant, card, image, col * cw, h - (row + 1) * ch, cw, ch)
        c.showPage()
    c.save()
    return buf.getvalue()


def qr_svg(url: str, size: int = 240) -> str:
    from reportlab.graphics import renderSVG

    widget = QrCodeWidget(url, barLevel="M")
    x0, y0, x1, y1 = widget.getBounds()
    d = Drawing(size, size, transform=[size / (x1 - x0), 0, 0, size / (y1 - y0), 0, 0])
    d.add(widget)
    return renderSVG.drawToString(d)
