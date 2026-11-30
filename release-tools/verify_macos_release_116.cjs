const assert = require("node:assert/strict");
const { runVerification } = require("./verify_macos_candidate_114.cjs");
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

async function verifyProfileCheckboxes(page) {
  await page.getByRole("button", { name: "내 문서로", exact: true }).click();
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "설정", exact: true });
  const form = settings.locator(".profile-form");

  for (const provider of ["Claude API", "사용자 지정 LLM"]) {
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

async function verifyFresh(app, page, scenario) {
  await verifyPdf(app, page, scenario);
  await verifyProfileCheckboxes(page);
}

runVerification({
  baseVersion,
  targetVersion: "1.1.6",
  seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, baseVersion),
  verifyMigrated,
  verifyFresh,
  openCalendar,
  verifyCalendarEditor,
});
