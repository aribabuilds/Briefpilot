"""Regenerates the fictional Finanzamt letter used for the reviewer demo.

Every name, address and number on it is invented. The letter is designed so
the REAL pipeline produces each review state on its own, with nothing
hard-coded:

- letter date "15.12.2026" in digits           -> traced, high confidence
- "Bitte zahlen Sie bis zum 10.12.2026."       -> deadline before the letter
                                                  date, flagged by validators.py
- amount written only in words                 -> no digits to match, so
  ("zweihundertfünfzig Euro")                     source-span linking marks it
                                                  unverified
- "§ 152 AO" (in the validator whitelist)      -> traced cleanly

No digit sequence "250" appears anywhere on the page, on purpose.

Usage (from the repo root, with the backend venv, which already has Pillow):
    backend/.venv/bin/python scripts/make_mock_letter.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT_DIR = Path(__file__).resolve().parent.parent / "docs" / "demo"
PDF_PATH = OUT_DIR / "mock-letter-finanzamt.pdf"
PNG_PATH = OUT_DIR / "mock-letter-finanzamt.png"

DPI = 200
PAGE_W, PAGE_H = 1654, 2339  # A4 at 200 dpi
MARGIN_X = 190

FONT_REGULAR = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

# (text, style). Empty text is a blank line. Styles: "body", "bold", "small".
LINES: list[tuple[str, str]] = [
    ("Finanzamt Musterstadt", "bold"),
    ("Musterallee 12, 12345 Musterstadt", "small"),
    ("Steuernummer: 123/456/78901", "small"),
    ("", "body"),
    ("", "body"),
    ("Herrn", "body"),
    ("Max Mustermann", "body"),
    ("Beispielweg 7", "body"),
    ("12345 Musterstadt", "body"),
    ("", "body"),
    ("", "body"),
    ("Musterstadt, 15.12.2026", "body"),
    ("", "body"),
    ("Festsetzung eines Verspätungszuschlags zur Einkommensteuer 2025", "bold"),
    ("", "body"),
    ("Sehr geehrter Herr Mustermann,", "body"),
    ("", "body"),
    ("Ihre Einkommensteuererklärung für das Jahr 2025 ist nicht fristgerecht", "body"),
    ("bei uns eingegangen. Nach § 152 AO wird daher ein Verspätungszuschlag", "body"),
    ("festgesetzt.", "body"),
    ("", "body"),
    ("Der Verspätungszuschlag beträgt zweihundertfünfzig Euro.", "body"),
    ("", "body"),
    ("Bitte zahlen Sie bis zum 10.12.2026.", "body"),
    ("", "body"),
    ("Wir bitten Sie, den Betrag unter Angabe Ihrer Steuernummer zu überweisen.", "body"),
    ("", "body"),
    ("Mit freundlichen Grüßen", "body"),
    ("Ihr Finanzamt Musterstadt", "body"),
]

FOOTER = "Fiktives Testdokument. Alle Daten sind erfunden."


def render() -> Image.Image:
    fonts = {
        "body": ImageFont.truetype(FONT_REGULAR, 34),
        "bold": ImageFont.truetype(FONT_BOLD, 34),
        "small": ImageFont.truetype(FONT_REGULAR, 28),
    }
    image = Image.new("RGB", (PAGE_W, PAGE_H), "white")
    draw = ImageDraw.Draw(image)

    y = 200
    for text, style in LINES:
        if text:
            draw.text((MARGIN_X, y), text, fill="black", font=fonts[style])
        y += 58

    # Small, grey and well below the body, so it never sits near a field.
    footer_font = ImageFont.truetype(FONT_REGULAR, 22)
    draw.text((MARGIN_X, PAGE_H - 140), FOOTER, fill=(90, 90, 90), font=footer_font)
    return image


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    image = render()
    image.save(PNG_PATH)
    image.save(PDF_PATH, "PDF", resolution=DPI)
    print(f"wrote {PDF_PATH}\nwrote {PNG_PATH}")


if __name__ == "__main__":
    main()
