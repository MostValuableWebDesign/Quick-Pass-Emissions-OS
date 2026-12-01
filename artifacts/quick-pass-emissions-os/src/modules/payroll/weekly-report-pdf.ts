import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  currentWeeklyPayrollPayload,
  type WeeklyPayrollReportPayload,
} from "./weekly-report-schema";

const W = 612;
const H = 792;
const X = 42;
const CW = 528;
const BOTTOM = 48;
const ink = rgb(0.11, 0.16, 0.22);
const muted = rgb(0.38, 0.44, 0.5);
const navy = rgb(0.07, 0.15, 0.24);
const line = rgb(0.84, 0.87, 0.89);
const pale = rgb(0.94, 0.97, 0.99);
const warning = rgb(1, 0.97, 0.88);

function safeText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/†/g, "+")
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7e]/g, "?");
}

function wrap(value: string, font: PDFFont, size: number, maxWidth: number) {
  const result: string[] = [];
  for (const paragraph of safeText(value).split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else if (current) {
        result.push(current);
        current = word;
      } else {
        let part = "";
        for (const character of word) {
          if (font.widthOfTextAtSize(part + character, size) > maxWidth && part) {
            result.push(part);
            part = "";
          }
          part += character;
        }
        current = part;
      }
    }
    if (current || !paragraph) result.push(current);
  }
  return result;
}

function fit(value: string, font: PDFFont, size: number, maxWidth: number) {
  let text = safeText(value);
  while (text.length > 1 && font.widthOfTextAtSize(text, size) > maxWidth) {
    text = `${text.slice(0, -4).trimEnd()}...`;
  }
  return text;
}

const money = (cents: number | null) =>
  cents === null
    ? "Not confirmed"
    : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

function shortDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00.000Z`));
}

export async function createWeeklyPayrollPdf(input: WeeklyPayrollReportPayload) {
  const payload = currentWeeklyPayrollPayload(input);
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Quick Pass Emissions weekly payroll review ${payload.period.start}`);
  pdf.setAuthor("Quick Pass Emissions");
  pdf.setSubject("Weekly employee presence and commission review");
  pdf.setCreationDate(new Date(payload.generatedAt));
  pdf.setModificationDate(new Date(payload.generatedAt));
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = pdf.addPage([W, H]);
  let y = 0;

  const draw = (value: string, x: number, yy: number, size = 9, font = regular, color = ink) =>
    page.drawText(safeText(value), { x, y: yy, size, font, color });

  const drawRight = (
    value: string,
    right: number,
    yy: number,
    size = 9,
    font = regular,
    color = ink,
  ) => {
    const text = safeText(value);
    draw(text, right - font.widthOfTextAtSize(text, size), yy, size, font, color);
  };

  const drawWrapped = (
    value: string,
    x: number,
    size: number,
    width: number,
    font = regular,
    color = ink,
    lineHeight = size + 3,
  ) => {
    const lines = wrap(value, font, size, width);
    for (const text of lines) {
      draw(text, x, y, size, font, color);
      y -= lineHeight;
    }
    return lines.length * lineHeight;
  };

  const header = (continued: boolean) => {
    page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: navy });
    draw("QUICK PASS EMISSIONS", X, H - 32, 9, bold, navy);
    draw(
      continued ? "WEEKLY PAYROLL REVIEW (CONTINUED)" : "WEEKLY PAYROLL REVIEW",
      X,
      H - 55,
      15,
      bold,
      navy,
    );
    draw(
      `Pay week: ${shortDate(payload.period.start)} - ${shortDate(payload.period.end)}`,
      X,
      H - 72,
      9,
    );
    draw(
      `Generated ${new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(payload.generatedAt))} Eastern`,
      X,
      H - 86,
      8,
      regular,
      muted,
    );
    page.drawLine({
      start: { x: X, y: H - 98 },
      end: { x: X + CW, y: H - 98 },
      thickness: 0.7,
      color: line,
    });
    y = H - 116;
  };

  const nextPage = () => {
    page = pdf.addPage([W, H]);
    header(true);
  };

  const ensureRoom = (height: number) => {
    if (y - height < BOTTOM) nextPage();
  };

  header(false);

  page.drawRectangle({ x: X, y: y - 43, width: CW, height: 42, color: warning });
  y -= 15;
  drawWrapped(
    "Review estimate only; this does not approve payroll or confirm wages paid. Missing or zero employee tests mean absent and unpaid. Any testing activity, including free retests, counts as a full paid day.",
    X + 10,
    8,
    CW - 20,
    regular,
    ink,
    11,
  );
  y -= 39;

  const grossTitle =
    payload.incompleteEmployeeCount > 0 ? "Known gross so far (partial)" : "Recorded gross";
  page.drawRectangle({ x: X, y: y - 43, width: CW, height: 42, color: pale });
  draw(grossTitle, X + 10, y - 14, 8, regular, muted);
  draw(money(payload.recordedGrossCents), X + 10, y - 31, 13, bold, navy);
  draw("Employees", X + 208, y - 14, 8, regular, muted);
  draw(String(payload.employeeCount), X + 208, y - 31, 13, bold, navy);
  draw("Missing pay inputs", X + 344, y - 14, 8, regular, muted);
  draw(String(payload.incompleteEmployeeCount), X + 344, y - 31, 13, bold, navy);
  y -= 58;

  draw("Employee weekly totals", X, y, 10, bold, navy);
  y -= 16;
  page.drawRectangle({ x: X, y: y - 14, width: CW, height: 18, color: pale });
  draw("EMPLOYEE", X + 4, y - 8, 7, bold, muted);
  draw("WORKED / ABSENT", X + 178, y - 8, 7, bold, muted);
  draw("TESTS", X + 267, y - 8, 7, bold, muted);
  drawRight("BASE", X + 374, y - 8, 7, bold, muted);
  drawRight("COMMISSION", X + 459, y - 8, 7, bold, muted);
  drawRight("GROSS", X + CW - 4, y - 8, 7, bold, muted);
  y -= 21;

  if (!payload.employees.length) {
    draw(
      "No payroll-eligible employees were included in this report.",
      X + 4,
      y,
      9,
      regular,
      muted,
    );
    y -= 18;
  }

  for (const employee of payload.employees) {
    ensureRoom(20);
    const totals = employee.totals;
    const gross = totals.complete ? money(totals.totalCents) : `${money(totals.totalCents)}*`;
    draw(fit(employee.name, bold, 8, 166), X + 4, y, 8, bold);
    draw(`${totals.presentDays} / ${totals.absentDays}`, X + 178, y, 8);
    draw(
      `${totals.testsTotal}${totals.testsRecordedDays < totals.presentDays ? "†" : ""}`,
      X + 267,
      y,
      8,
    );
    drawRight(money(totals.baseCents), X + 374, y, 8);
    drawRight(money(totals.commissionCents), X + 459, y, 8);
    drawRight(gross, X + CW - 4, y, 8, bold);
    y -= 14;
    page.drawLine({
      start: { x: X, y: y + 4 },
      end: { x: X + CW, y: y + 4 },
      thickness: 0.35,
      color: line,
    });
    y -= 5;
  }

  ensureRoom(48);
  y -= 5;
  draw("Daily presence and performance", X, y, 10, bold, navy);
  y -= 16;

  for (const employee of payload.employees) {
    ensureRoom(48);
    draw(employee.name, X, y, 9, bold);
    y -= 13;
    for (const day of employee.days) {
      const status =
        day.status === "PRESENT"
          ? "Present"
          : day.status === "ABSENT"
            ? "Absent"
            : day.status === "CLOSED"
              ? "Closed"
              : "Absent";
      const evidence =
        day.source === "Testing activity"
          ? "test activity"
          : day.source === "Recorded absence"
            ? "recorded absence"
            : day.source.toLowerCase();
      const tests = day.tests === null ? "tests not reported" : `${day.tests} tests`;
      const shop = day.shopCars === null ? "shop count not reported" : `${day.shopCars} shop cars`;
      const base = day.baseCents === null ? "base not confirmed" : `base ${money(day.baseCents)}`;
      const commission =
        day.commissionCents === null
          ? "commission not confirmed"
          : `commission ${money(day.commissionCents)}`;
      const amount = `${shortDate(day.date)} | ${status} (${evidence}) | ${tests} | ${shop} | ${base} | ${commission}`;
      const lines = wrap(amount, regular, 7.5, CW - 8);
      ensureRoom(lines.length * 10 + 2);
      for (const lineText of lines) {
        draw(lineText, X + 8, y, 7.5, regular, muted);
        y -= 10;
      }
    }
    y -= 7;
  }

  ensureRoom(34);
  page.drawLine({
    start: { x: X, y: y + 8 },
    end: { x: X + CW, y: y + 8 },
    thickness: 0.6,
    color: line,
  });
  drawWrapped(
    "Worked days require employee tests; no tests means no base pay or commission. Closed Sundays are not absences. * Gross is partial when a worked day is missing pay inputs. Commission uses qualifying shop-wide daily activity and eligibility.",
    X,
    7,
    CW,
    regular,
    muted,
  );

  for (const pdfPage of pdf.getPages()) {
    pdfPage.drawText(`Page ${pdf.getPages().indexOf(pdfPage) + 1}`, {
      x: W - X - 42,
      y: 24,
      size: 7,
      font: regular,
      color: muted,
    });
  }

  return pdf.save({ useObjectStreams: false });
}
