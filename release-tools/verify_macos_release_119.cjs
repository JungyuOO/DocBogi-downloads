const assert = require("node:assert/strict");
const { bridge, runVerification } = require("./verify_macos_candidate_114.cjs");
const { seedBaseline, verifyMigrated } = require("./verify_macos_release_115.cjs");
const { openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");
const { verifyFresh: verifyRelease118 } = require("./verify_macos_release_118.cjs");

const baseVersion = "1.1.8";

async function verifyWorkbench(page, verifyPdfAnnotations, scenario) {
  const details = page.getByRole("complementary", { name: "문서 설명", exact: true });
  await details.getByRole("button", { name: "작업실에서 열기", exact: true }).click();
  const workbench = page.getByRole("region", { name: "문서 작업실", exact: true });
  const pdf = workbench.getByRole("region", { name: "PDF 페이지 작업실", exact: true });
  await pdf.getByRole("img", { name: "PDF 원본 페이지 1", exact: true }).waitFor();

  const toolbar = workbench.locator(".workbench-toolbar");
  const recent = toolbar.getByRole("button", { name: "최근 작업", exact: true });
  assert.equal(await recent.count(), 1);
  assert.equal(await toolbar.getByText("작업 기록", { exact: true }).count(), 0);
  assert.equal(await toolbar.getByRole("button", { name: "저장된 작업 다시 불러오기", exact: true }).count(), 0);
  await recent.click();
  const recents = page.getByRole("dialog", { name: "최근 작업 문서", exact: true });
  await recents.getByRole("button", { name: "이 문서의 이전 작업 기록", exact: true }).click();
  await recents.getByRole("heading", { name: "이 문서의 이전 작업 기록", exact: true }).waitFor();
  await recents.getByRole("button", { name: "최근 문서 목록으로", exact: true }).click();
  await recents.getByRole("button", { name: /^installed-pdf-smoke\.pdf/ }).waitFor();
  await recents.getByRole("button", { name: "닫기", exact: true }).click();
  await recents.waitFor({ state: "hidden" });
  assert.equal(await workbench.getByRole("group", { name: "빠른 요청", exact: true }).count(), 0);
  assert.equal(await workbench.getByRole("group", { name: "Codex 전송 범위", exact: true }).count(), 0);
  await workbench.getByRole("textbox", { name: "AI에게 보낼 요청", exact: true }).waitFor();
  assert.equal(await workbench.getByRole("button", { name: "Codex에 요청", exact: true }).isEnabled(), false);
  console.log("[mac-smoke] passed single recent work entry and an offline workbench question form");

  await verifyPdfAnnotations(page, pdf, toolbar, scenario);
}

async function verifyLegacyPdfAnnotations(page, pdf) {
  await pdf.getByText("PDF 하이라이트·메모", { exact: true }).click();
  await pdf.getByRole("button", { name: "키보드로 페이지에서 선택", exact: true }).click();
  const canvas = pdf.getByRole("group", { name: "PDF 1페이지 표시 영역 선택", exact: true });
  await canvas.press("ArrowRight");
  const cursor = pdf.locator(".pdf-keyboard-cursor");
  const height = Number(await cursor.getAttribute("height"));
  await canvas.press("Shift+ArrowDown");
  assert(Number(await cursor.getAttribute("height")) > height);
  await canvas.press("Enter");
  await pdf.getByText("표시 영역을 선택했습니다.", { exact: true }).waitFor();
  assert.equal(await pdf.locator('input[type="number"]').count(), 0, "No raw-coordinate inputs should remain");
  await pdf.getByRole("button", { name: "PDF 표시 추가", exact: true }).click();
  const undo = pdf.getByRole("button", { name: "마지막 PDF 표시 되돌리기", exact: true });
  await undo.waitFor();
  await undo.click();
  await undo.waitFor({ state: "hidden" });
  console.log("[mac-smoke] passed keyboard PDF annotation selection, apply and undo");
}

async function verifyInstalledDisclosureMotion(page, editor) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const sample = async (mode) => editor.evaluate(async (dialog, mode) => {
    const option = dialog.querySelector("#calendar-time-options");
    const toggle = dialog.querySelector('input[aria-controls="calendar-time-options"]');
    const memo = dialog.querySelector("textarea");
    const clocks = option && Array.from(option.querySelectorAll('input[type="time"]'));
    if (!option || !toggle || !memo || clocks.length !== 2)
      throw new Error("Calendar time disclosure, its checkbox and time fields must be present");
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const read = () => ({
      height: option.getBoundingClientRect().height,
      memoTop: memo.getBoundingClientRect().top,
      open: option.hasAttribute("data-open"),
      allDay: toggle.checked,
      inert: option.inert,
      disabled: clocks.every(input => input.matches(":disabled")),
    });

    await frame();
    const initial = read();
    toggle.click();
    if (mode === "rapid") {
      await frame();
      toggle.click();
      await frame();
      toggle.click();
    }
    const frames = [];
    const deadline = performance.now() + (mode === "reduced" ? 85 : 350);
    do {
      await frame();
      frames.push(read());
    } while (performance.now() < deadline);
    return { initial, frames, final: frames.at(-1) };
  }, mode);
  const approx = (a, b) => Math.abs(a - b) <= 1;
  const assertCollapsed = (frame) => {
    assert(approx(frame.height, 0), "The closed time field row must take up no space");
    assert(frame.allDay && !frame.open && frame.inert && frame.disabled, "All-day fields must be closed, inert and disabled");
  };
  const assertExpanded = (frame) => {
    assert(frame.height > 25 && !frame.allDay && frame.open && !frame.inert && !frame.disabled,
      "Timed fields must finish open and enabled");
  };
  const heights = (result) => [result.initial, ...result.frames].map(frame => Number(frame.height.toFixed(1)));
  const assertIntermediate = (result, direction) => {
    const lower = Math.min(result.initial.height, result.final.height) + 1;
    const upper = Math.max(result.initial.height, result.final.height) - 1;
    const intermediate = new Set(result.frames.map(frame => Number(frame.height.toFixed(1)))
      .filter(height => height > lower && height < upper));
    assert(intermediate.size >= 2, "Expected multiple rendered intermediate heights while " + direction + ": " + heights(result).join(", "));
  };

  const opening = await sample("normal");
  assertCollapsed(opening.initial);
  assertExpanded(opening.final);
  assertIntermediate(opening, "opening");
  assert(approx(opening.final.memoTop - opening.initial.memoTop, opening.final.height), "The following memo must move with the time fields");
  const closing = await sample("normal");
  assertExpanded(closing.initial);
  assertCollapsed(closing.final);
  assertIntermediate(closing, "closing");
  assert(approx(closing.final.memoTop, opening.initial.memoTop), "Closing must restore the memo position exactly");

  const rapidOpening = await sample("rapid");
  assertExpanded(rapidOpening.final);
  const rapidClosing = await sample("rapid");
  assertCollapsed(rapidClosing.final);
  assert(approx(rapidClosing.final.memoTop, opening.initial.memoTop));

  let reducedOpening, reducedClosing;
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    reducedOpening = await sample("reduced");
    assertCollapsed(reducedOpening.initial);
    assertExpanded(reducedOpening.final);
    assert(reducedOpening.frames.every(frame => approx(frame.height, reducedOpening.final.height)),
      "Reduced motion must expand fully on the first rendered frame");
    reducedClosing = await sample("reduced");
    assertExpanded(reducedClosing.initial);
    assertCollapsed(reducedClosing.final);
    assert(reducedClosing.frames.every(frame => approx(frame.height, 0)),
      "Reduced motion must collapse fully on the first rendered frame");
  } finally {
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }

  console.log("[mac-smoke] passed installed disclosure motion " + JSON.stringify({
    opening: heights(opening), closing: heights(closing),
    rapidTerminal: [rapidOpening.final.height, rapidClosing.final.height],
    reducedOpening: heights(reducedOpening), reducedClosing: heights(reducedClosing),
    closedFields: { inert: closing.final.inert, disabled: closing.final.disabled },
    restoredMemoOffset: Number((closing.final.memoTop - opening.initial.memoTop).toFixed(1)),
  }));
}

async function verifyCalendarActions(page) {
  const title = "설치 후 일정 동작 검증";
  const date = "2029-06-11";
  const period = { start: date, end: date };
  const calendar = await openCalendar(page);
  const add = calendar.getByRole("button", { name: "일정 추가", exact: true });
  const create = page.getByRole("dialog", { name: "일정 추가", exact: true });
  const edit = page.getByRole("dialog", { name: "일정 편집", exact: true });
  const footer = dialog => dialog.locator(".calendar-editor-actions").getByRole("button");

  await add.click();
  await create.getByLabel("제목", { exact: true }).fill(title);
  await create.getByLabel("시작일", { exact: true }).fill(date);
  assert.deepEqual(await footer(create).allTextContents(), ["저장"]);
  await verifyInstalledDisclosureMotion(page, create);
  await create.getByRole("button", { name: "닫기", exact: true }).click();
  await create.waitFor({ state: "hidden" });
  assert(!(await bridge(page, "calendarView", period)).events.some(item => item.title === title));

  await add.click();
  await create.getByLabel("제목", { exact: true }).fill(title);
  await create.getByLabel("시작일", { exact: true }).fill(date);
  await create.getByLabel("종료일", { exact: true }).fill(date);
  await create.getByRole("button", { name: "저장", exact: true }).click();
  await create.waitFor({ state: "hidden" });
  const event = calendar.getByRole("button", { name: new RegExp("^" + title + " ·") });
  await event.click();
  assert.deepEqual(await footer(edit).allTextContents(), ["삭제", "저장"]);
  await edit.locator("textarea").fill("보관하면 안 되는 미저장 메모");
  await page.keyboard.press("Escape");
  await edit.waitFor({ state: "hidden" });
  const saved = (await bridge(page, "calendarView", period)).events.find(item => item.title === title);
  assert(saved && saved.notes === "");

  await event.click();
  await edit.getByRole("button", { name: "삭제", exact: true }).click();
  await edit.waitFor({ state: "hidden" });
  assert(!(await bridge(page, "calendarView", period)).events.some(item => item.id === saved.id));
  console.log("[mac-smoke] passed calendar close without saving, save and single-click delete");
}

async function verifyFresh(app, page, scenario, verifyPdfAnnotations = verifyLegacyPdfAnnotations) {
  await verifyRelease118(app, page, scenario);
  await verifyWorkbench(page, verifyPdfAnnotations, scenario);
  await verifyCalendarActions(page);
}

module.exports = { verifyFresh };

if (require.main === module) {
  runVerification({
    baseVersion,
    targetVersion: "1.1.9",
    seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, baseVersion),
    verifyMigrated,
    verifyFresh,
    openCalendar,
    verifyCalendarEditor,
  });
}
