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
const weekHighlight = rgb(0.89, 0.94, 0.98);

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

function longDate(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00.000Z`));
}

export async function createWeeklyPayrollPdf(
  input: WeeklyPayrollReportPayload,
  options: { revision?: number; correctedCopy?: boolean } = {},
) {
  const payload = currentWeeklyPayrollPayload(input);
  const revision = options.revision ?? 1;
  const start = new Date(`${payload.period.start}T12:00:00.000Z`);
  const end = new Date(`${payload.period.end}T12:00:00.000Z`);
  const isPayWeek =
    start.getUTCDay() === 1 &&
    end.getUTCDay() === 0 &&
    Math.round((end.getTime() - start.getTime()) / 86_400_000) === 6;
  const reportTitle = isPayWeek ? "WEEKLY PAYROLL REVIEW" : "PAYROLL REVIEW";
  const correctionTitle = options.correctedCopy ? ` - CORRECTED COPY (VERSION ${revision})` : "";
  const pdf = await PDFDocument.create();
  pdf.setTitle(
    `Quick Pass Emissions payroll review ${payload.period.start} through ${payload.period.end}${correctionTitle}`,
  );
  pdf.setAuthor("Quick Pass Emissions");
  pdf.setSubject("Employee presence and commission review");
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
    const periodText = isPayWeek
      ? `Pay week: ${shortDate(payload.period.start)} - ${shortDate(payload.period.end)}`
      : `Selected dates: ${longDate(payload.period.start)} - ${longDate(payload.period.end)}`;
    page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: navy });
    draw("QUICK PASS EMISSIONS", X, H - 32, 9, bold, navy);
    draw(
      `${continued ? `${reportTitle} (CONTINUED)` : reportTitle}${correctionTitle}`,
      X,
      H - 55,
      15,
      bold,
      navy,
    );
    page.drawRectangle({
      x: X,
      y: H - 90,
      width: CW,
      height: 24,
      color: weekHighlight,
    });
    draw(periodText, X + 10, H - 81, 9, bold, navy);
    draw(
      `Generated ${new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(payload.generatedAt))} Eastern`,
      X,
      H - 104,
      8,
      regular,
      muted,
    );
    page.drawLine({
      start: { x: X, y: H - 116 },
      end: { x: X + CW, y: H - 116 },
      thickness: 0.7,
      color: line,
    });
    y = H - 134;
  };

  const nextPage = () => {
    page = pdf.addPage([W, H]);
    header(true);
  };

  const ensureRoom = (height: number) => {
    if (y - height < BOTTOM) nextPage();
  };

  header(false);

  y -= 12;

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

  draw("Employee pay totals", X, y, 10, bold, navy);
  y -= 16;
  page.drawRectangle({ x: X, y: y - 14, width: CW, height: 18, color: pale });
  draw("EMPLOYEE", X + 4, y - 8, 7, bold, muted);
  draw("WORKED / ABSENT", X + 178, y - 8, 7, bold, muted);
  draw("TESTS", X + 267, y - 8, 7, bold, muted);
  drawRight("BASE", X + 374, y - 8, 7, bold, muted);
  drawRight("COMMISSION", X + 459, y - 8, 7, bold, muted);
  drawRight("GROSS", X + CW - 4, y - 8, 7, bold, muted);
  y -= 27;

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
    const gross = money(totals.totalCents);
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

  const dailyColumns = [
    { label: "EMPLOYEE", x: X + 3 },
    { label: "DATE", x: X + 89 },
    { label: "PRESENCE / SOURCE", x: X + 141 },
    { label: "TESTS", x: X + 242 },
    { label: "SHOP CARS", x: X + 272 },
    { label: "BASE", right: X + 378 },
    { label: "COMMISSION", right: X + 454 },
    { label: "TOTAL", right: X + CW - 3 },
  ] as const;
  const dailyGridX = [X, X + 86, X + 138, X + 239, X + 269, X + 317, X + 382, X + 458, X + CW];
  const drawDailyHeader = () => {
    const top = y;
    const bottom = top - 20;
    page.drawRectangle({ x: X, y: bottom, width: CW, height: top - bottom, color: pale });
    for (const column of dailyColumns) {
      if ("right" in column) {
        drawRight(column.label, column.right, top - 13, 6.5, bold, muted);
      } else {
        draw(column.label, column.x, top - 13, 6.5, bold, muted);
      }
    }
    for (const x of dailyGridX) {
      page.drawLine({
        start: { x, y: bottom },
        end: { x, y: top },
        thickness: 0.45,
        color: line,
      });
    }
    page.drawLine({
      start: { x: X, y: top },
      end: { x: X + CW, y: top },
      thickness: 0.45,
      color: line,
    });
    page.drawLine({
      start: { x: X, y: bottom },
      end: { x: X + CW, y: bottom },
      thickness: 0.55,
      color: line,
    });
    y = bottom;
  };

  drawDailyHeader();
  for (const employee of payload.employees) {
    for (const day of employee.days) {
      if (y - 18 < BOTTOM) {
        nextPage();
        drawDailyHeader();
      }
      const rowTop = y;
      const rowBottom = rowTop - 18;
      const baseline = rowTop - 12;
      const presence =
        day.status === "PRESENT"
          ? "Present"
          : day.status === "ABSENT"
            ? "Absent"
            : day.status === "CLOSED"
              ? "Closed"
              : "Absent";
      const evidence =
        day.source === "Testing activity"
          ? "testing activity"
          : day.source === "Recorded absence"
            ? "recorded absence"
            : day.source.toLowerCase();
      const source = fit(`${presence} - ${evidence}`, regular, 7, 97);
      draw(fit(employee.name, regular, 7, 82), dailyColumns[0].x, baseline, 7);
      draw(shortDate(day.date), dailyColumns[1].x, baseline, 7);
      draw(source, dailyColumns[2].x, baseline, 7);
      draw(day.tests === null ? "—" : String(day.tests), dailyColumns[3].x, baseline, 7);
      draw(day.shopCars === null ? "—" : String(day.shopCars), dailyColumns[4].x, baseline, 7);
      drawRight(money(day.baseCents), dailyColumns[5].right, baseline, 7);
      drawRight(money(day.commissionCents), dailyColumns[6].right, baseline, 7);
      drawRight(money(day.totalCents), dailyColumns[7].right, baseline, 7, bold);
      y = rowBottom;
      for (const x of dailyGridX) {
        page.drawLine({
          start: { x, y: rowBottom },
          end: { x, y: rowTop },
          thickness: 0.45,
          color: line,
        });
      }
      page.drawLine({
        start: { x: X, y: rowBottom },
        end: { x: X + CW, y: rowBottom },
        thickness: 0.25,
        color: line,
      });
      if (day === employee.days.at(-1)) {
        page.drawLine({
          start: { x: X, y: rowBottom },
          end: { x: X + CW, y: rowBottom },
          thickness: 1.15,
          color: navy,
        });
      }
    }
  }

  ensureRoom(48);
  y -= 18;
  drawWrapped(
    "Test activity counts as a worked day; without test activity, no base pay or commission is counted. Closed Sundays are not absences. Commission uses qualifying shop-wide daily activity and eligibility.",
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
