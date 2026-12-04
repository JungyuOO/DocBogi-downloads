const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { bridge, importDocuments, runVerification } = require("./verify_macos_candidate_114.cjs");
const { seedBaseline, verifyMigrated, verifyPdf } = require("./verify_macos_release_115.cjs");

const baseVersion = "1.1.5";

async function openCalendar(page) {
  const navigation = page.getByRole("navigation", { name: "문서함", exact: true });
  const entry = navigation.getByRole("button", { name: "업무 캘린더", exact: true });
  await entry.click();
  const calendar = page.getByRole("main", { name: "업무 캘린더", exact: true });
  await calendar.getByRole("heading", { level: 1, name: "업무 캘린더", exact: true }).waitFor();
  await calendar.getByRole("button", { name: /처리 현황/ }).waitFor();
  await navigation.waitFor({ state: "visible" });
  assert.equal(await entry.getAttribute("aria-current"), "page");
  assert.equal(await page.getByRole("main").count(), 1, "The calendar should be the active main workspace");
  assert.equal(await page.getByRole("complementary", { name: "업무 캘린더", exact: true }).count(), 0);
  const [navBounds, calendarBounds] = await Promise.all([navigation.boundingBox(), calendar.boundingBox()]);
  assert(navBounds && calendarBounds && calendarBounds.x >= navBounds.x + navBounds.width - 1,
    "The calendar workspace should start after the visible left navigation");
  return calendar;
}

async function verifyCalendarEditor(page, calendar, editor) {
  await editor.waitFor({ state: "visible" });
  const view = calendar.getByRole("region", { name: "업무 캘린더 보기", exact: true });
  await view.waitFor({ state: "visible" });
  await page.getByRole("navigation", { name: "문서함", exact: true }).waitFor({ state: "visible" });
  assert(await editor.evaluate(element => element.closest("main")?.id === "docvia-calendar" && !element.matches(":modal")),
    "The wide editor should be a non-modal dialog inside the calendar workspace");
  await editor.evaluate(async element => {
    const dock = element.closest(".calendar-editor-dock");
    // An open dialog is visible before the dock and drawer reach their final positions.
    await new Promise(resolve => requestAnimationFrame(resolve));
    const animations = [...element.getAnimations(), ...(dock?.getAnimations() ?? [])];
    await Promise.allSettled(animations.map(animation => animation.finished));
  });
  const [viewBounds, editorBounds, workspaceBounds] = await Promise.all([
    view.boundingBox(), editor.boundingBox(), calendar.boundingBox(),
  ]);
  assert(viewBounds && editorBounds && workspaceBounds &&
    editorBounds.x >= viewBounds.x + viewBounds.width - 1 &&
    Math.abs(editorBounds.x + editorBounds.width - workspaceBounds.x - workspaceBounds.width) <= 1,
    "The editor should occupy the right edge of the calendar workspace");
}

function usesClaudeCode(version) {
  const release = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version);
  assert(release, "The app snapshot should report its semantic version");
  const [major, minor, patch] = release.slice(1, 4).map(Number);
  return major > 1 || (major === 1 && (minor > 3 || (minor === 3 && patch >= 5)));
}

async function verifyClaudeCode(page, settings) {
  const card = settings.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Claude Code", exact: true }),
  });
  await card.getByText("Console 브라우저 로그인 · API 과금", { exact: true }).waitFor({ state: "visible" });
  await card.getByRole("button", { name: "브라우저 연결", exact: true }).click();
  const connection = settings.getByRole("region", { name: "Claude Code 로그인 관리", exact: true });
  await connection.getByRole("status").filter({
    hasText: /공식 Claude Code CLI를 설치한 뒤 다시 확인해 주세요|브라우저에서 Claude Console 계정에 로그인해 주세요/,
  }).waitFor({ state: "visible" });

  const { phase } = await bridge(page, "claudeCliState");
  assert(["missing", "signedOut"].includes(phase), "Claude Code must not sign in automatically");
  const login = connection.getByRole("button", { name: "브라우저로 로그인", exact: true });
  await login.waitFor({ state: "visible" });
  if (phase === "missing") {
    assert.equal(await login.isEnabled(), false, "Console login must be disabled when the official CLI is missing");
    await connection.getByRole("button", { name: "공식 설치 안내", exact: true }).waitFor({ state: "visible" });
  } else {
    await login.and(page.locator(":enabled")).waitFor({ state: "visible" });
  }
  assert.equal(await settings.locator(".profile-form").isVisible(), false,
    "A fresh Console connection should not ask the user to paste an API key");
  await connection.getByRole("button", { name: "Claude Code 관리 접기", exact: true }).click();
  await connection.waitFor({ state: "hidden" });
  console.log("[mac-smoke] passed Claude Code Console connection setup (" + phase + ")");
}

async function verifyProfileCheckboxes(page, claudeCode) {
  await page.getByRole("button", { name: "내 문서로", exact: true }).click();
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "설정", exact: true });
  const form = settings.locator(".profile-form");

  if (claudeCode) await verifyClaudeCode(page, settings);
  const providers = claudeCode ? ["사용자 지정 LLM"] : ["Claude API", "사용자 지정 LLM"];
  for (const provider of providers) {
    const card = settings.getByRole("article").filter({
      has: page.getByRole("heading", { name: provider, exact: true }),
    });
    await card.getByRole("button", { name: "프로필 추가", exact: true }).click();
    const checkbox = form.getByRole("checkbox", { name: "이 PC에 프로필 저장", exact: true });
    await checkbox.waitFor({ state: "visible" });
    await checkbox.locator("..").scrollIntoViewIfNeeded();

    const measurement = await checkbox.evaluate(input => {
      const label = input.labels?.[0];
      const profileForm = input.closest("form");
      const dialog = input.closest("dialog");
      const header = dialog?.querySelector(".modal-heading");
      const labelText = Array.from(label?.childNodes ?? []).find(
        node => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
      );
      if (!labelText || !profileForm || !dialog || !header) return null;

      const text = labelText.textContent;
      const range = document.createRange();
      range.setStart(labelText, text.search(/\S/));
      range.setEnd(labelText, text.trimEnd().length);
      const textRects = Array.from(range.getClientRects()).filter(rect => rect.width > 0);
      const checkboxRect = input.getBoundingClientRect();
      const formRect = profileForm.getBoundingClientRect();
      const dialogRect = dialog.getBoundingClientRect();
      const left = Math.max(formRect.left, dialogRect.left + dialog.clientLeft, 0);
      const right = Math.min(formRect.right, dialogRect.left + dialog.clientLeft + dialog.clientWidth, innerWidth);
      const top = Math.max(formRect.top, header.getBoundingClientRect().bottom, 0);
      const bottom = Math.min(formRect.bottom, dialogRect.top + dialog.clientTop + dialog.clientHeight, innerHeight);
      return {
        width: checkboxRect.width,
        height: checkboxRect.height,
        labelInForm: textRects.length > 0 && textRects.every(rect =>
          rect.left >= Math.max(left, checkboxRect.right) - 1 && rect.right <= right + 1 &&
          rect.top >= top - 1 && rect.bottom <= bottom + 1),
      };
    });
    assert(measurement && measurement.width >= 13 && measurement.width <= 17 &&
      measurement.height >= 13 && measurement.height <= 17,
    provider + " profile checkbox should remain compact");
    assert(measurement.labelInForm, provider + " profile checkbox text should be visible inside the form");
    assert.equal(await checkbox.isChecked(), true);
    await checkbox.uncheck();
    assert.equal(await checkbox.isChecked(), false);
    await checkbox.check();
    assert.equal(await checkbox.isChecked(), true);
    console.log("[mac-smoke] passed " + provider + " profile checkbox label and toggle (" +
      measurement.width + " × " + measurement.height + " px)");

    await form.getByRole("button", { name: "취소", exact: true }).click();
    await form.waitFor({ state: "hidden" });
  }

  await settings.getByRole("button", { name: "닫기", exact: true }).click();
  await settings.waitFor({ state: "hidden" });
}

async function verifyLedgerFilename(app, page, scenario) {
  const filename = "유지보수계약서_LongMaintenanceContractDocumentForLedgerLayoutLongMaintenanceContractDocumentForLedgerLayout.pdf";
  const customer = "표시검증 고객사";
  const file = path.join(scenario, filename);
  const fixture = await fs.readFile(path.join(scenario, "installed-pdf-smoke.pdf"), "utf8");
  const ledgerFixture = fixture.replace("DocBogi installed PDF smoke fixture", "DocBogi installed PDF table fixture");
  assert.notEqual(ledgerFixture, fixture, "The ledger fixture must have a distinct import hash");
  assert.equal(Buffer.byteLength(ledgerFixture), Buffer.byteLength(fixture), "The PDF offsets must stay valid");
  await fs.writeFile(file, ledgerFixture, { flag: "wx" });
  const [document] = await importDocuments(app, page, [file]);
  assert.equal(document.name, filename);
  const record = await bridge(page, "ledgerEnsureRow", {
    ledgerId: "maintenance-contracts", documentId: document.id,
  });
  await bridge(page, "ledgerSaveEntry", {
    rowId: record.id, columnId: "customer", revision: record.revision,
    change: { mode: "confirmed", value: customer },
  });
  const saved = await bridge(page, "ledgerRow", record.id);
  assert.equal(saved.entries.customer.value, customer);

  await page.reload({ waitUntil: "domcontentloaded" });
  const ledgerButton = page.getByRole("button", { name: "업무대장", exact: true });
  if (!await ledgerButton.isVisible()) await page.getByRole("button", { name: "업무 도구", exact: true }).click();
  await ledgerButton.click();
  const ledger = page.getByRole("dialog", { name: "업무대장", exact: true });
  const row = ledger.locator(".ledger-table tbody tr").first();
  const documentButton = row.getByRole("button", { name: filename, exact: true });
  await documentButton.waitFor({ state: "visible" });

  const displayed = await row.evaluate(element => {
    const [documentCell, customerCell] = element.cells;
    const button = documentCell?.querySelector("button");
    const customerText = Array.from(customerCell?.childNodes ?? []).find(
      node => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
    );
    if (!button || !customerText) return null;

    function textRects(node) {
      const range = document.createRange();
      range.selectNodeContents(node);
      return Array.from(range.getClientRects()).filter(rect => rect.width > 0);
    }

    function fitsWithin(rects, cell) {
      const bounds = cell.getBoundingClientRect();
      return rects.length > 0 && rects.every(rect =>
        rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1 &&
        rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1);
    }

    const filenameRects = textRects(button);
    const customerRects = textRects(customerText);
    return {
      filename: button.textContent.trim(),
      customer: customerText.textContent.trim(),
      filenameWraps: filenameRects.length > 1,
      filenameInCell: fitsWithin(filenameRects, documentCell),
      customerInCell: fitsWithin(customerRects, customerCell),
      separated: filenameRects.length > 0 && customerRects.length > 0 &&
        Math.max(...filenameRects.map(rect => rect.right)) < Math.min(...customerRects.map(rect => rect.left)),
    };
  });
  assert(displayed, "The ledger row did not display both the document and customer");
  assert.equal(displayed.filename, filename);
  assert.equal(displayed.customer, customer);
  assert(displayed.filenameWraps && displayed.filenameInCell, "The long filename must wrap inside its document cell");
  assert(displayed.customerInCell && displayed.separated, "The filename must not overlap the populated customer cell");
  console.log("[mac-smoke] passed ledger filename and customer separation");
  await ledger.getByRole("button", { name: "닫기", exact: true }).click();
  await ledger.waitFor({ state: "hidden" });
}

async function verifyFresh(app, page, scenario) {
  await verifyPdf(app, page, scenario);
  const { version } = await bridge(page, "snapshot");
  const claudeCode = usesClaudeCode(version);
  if (claudeCode) {
    const handoff = page.getByRole("button", { name: "Claude Code로 열기", exact: true });
    await handoff.waitFor({ state: "visible" });
    assert(await handoff.isEnabled(), "The current PDF should offer the Claude Code terminal handoff");
    console.log("[mac-smoke] passed Claude Code document handoff availability");
  }
  await verifyProfileCheckboxes(page, claudeCode);
  await verifyLedgerFilename(app, page, scenario);
}

module.exports = { verifyFresh, openCalendar, verifyCalendarEditor };

if (require.main === module) {
  runVerification({
    baseVersion,
    targetVersion: "1.1.6",
    seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, baseVersion),
    verifyMigrated,
    verifyFresh,
    openCalendar,
    verifyCalendarEditor,
  });
}
