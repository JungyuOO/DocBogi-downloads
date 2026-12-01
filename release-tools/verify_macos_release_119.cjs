const assert = require("node:assert/strict");
const { bridge, runVerification } = require("./verify_macos_candidate_114.cjs");
const { seedBaseline, verifyMigrated } = require("./verify_macos_release_115.cjs");
const { openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");
const { verifyFresh: verifyRelease118 } = require("./verify_macos_release_118.cjs");

const baseVersion = "1.1.8";

async function verifyWorkbench(page) {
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
  await recents.getByRole("button", { name: /installed-pdf-smoke\.pdf/ }).waitFor();
  await recents.getByRole("button", { name: "닫기", exact: true }).click();
  await recents.waitFor({ state: "hidden" });
  assert.equal(await workbench.getByRole("group", { name: "빠른 요청", exact: true }).count(), 0);
  assert.equal(await workbench.getByRole("group", { name: "Codex 전송 범위", exact: true }).count(), 0);
  await workbench.getByRole("textbox", { name: "AI에게 보낼 요청", exact: true }).waitFor();
  assert.equal(await workbench.getByRole("button", { name: "Codex에 요청", exact: true }).isEnabled(), false);
  console.log("[mac-smoke] passed single recent work entry and an offline workbench question form");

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

async function verifyFresh(app, page, scenario) {
  await verifyRelease118(app, page, scenario);
  await verifyWorkbench(page);
  await verifyCalendarActions(page);
}

runVerification({
  baseVersion,
  targetVersion: "1.1.9",
  seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, baseVersion),
  verifyMigrated,
  verifyFresh,
  openCalendar,
  verifyCalendarEditor,
});
