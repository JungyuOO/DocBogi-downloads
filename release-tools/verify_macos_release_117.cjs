const assert = require("node:assert/strict");
const { bridge, runVerification } = require("./verify_macos_candidate_114.cjs");
const { seedBaseline, verifyMigrated } = require("./verify_macos_release_115.cjs");
const { verifyFresh: verifyRelease116, openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");

const baseVersion = "1.1.6";
const title = "설치 검증 업무 일정";
const initialNote = "처음 저장한 일정 메모";
const updatedNote = "다시 열어 수정한 검증 메모";
const period = { start: "2028-06-12", end: "2028-06-13" };

async function verifyTimedCalendar(page) {
  const calendar = await openCalendar(page);
  await calendar.getByRole("button", { name: "일정 추가", exact: true }).click();
  const create = page.getByRole("dialog", { name: "일정 추가", exact: true });
  await create.getByLabel("제목", { exact: true }).fill(title);
  await create.getByLabel("시작일", { exact: true }).fill(period.start);
  await create.getByLabel("종료일", { exact: true }).fill(period.end);
  await create.getByRole("checkbox", { name: "종일", exact: true }).uncheck();
  await create.getByLabel("시작 시각", { exact: true }).fill("16:30");
  await create.getByLabel("종료 시각", { exact: true }).fill("09:45");
  await create.locator("textarea").fill(initialNote);
  await create.getByRole("button", { name: "저장", exact: true }).click();
  await create.waitFor({ state: "hidden" });

  const event = calendar.getByRole("button", { name: new RegExp("^" + title + " ·") });
  const edit = page.getByRole("dialog", { name: "일정 편집", exact: true });
  const storedEvent = async () => {
    const view = await bridge(page, "calendarView", period);
    const saved = view.events.find(item => item.title === title);
    assert(saved, "The calendar editor did not save the synthetic event");
    return saved;
  };
  await event.click();
  assert.equal(await edit.getByLabel("시작일", { exact: true }).inputValue(), period.start);
  assert.equal(await edit.getByLabel("종료일", { exact: true }).inputValue(), period.end);
  assert.equal(await edit.getByLabel("시작 시각", { exact: true }).inputValue(), "16:30");
  assert.equal(await edit.getByLabel("종료 시각", { exact: true }).inputValue(), "09:45");
  assert.equal(await edit.locator("textarea").inputValue(), initialNote);
  const initial = await storedEvent();

  await edit.getByLabel("종료 시각", { exact: true }).fill("10:20");
  await edit.locator("textarea").fill(updatedNote);
  await edit.getByRole("button", { name: "저장", exact: true }).click();
  await edit.waitFor({ state: "hidden" });
  await event.click();
  assert.equal(await edit.getByLabel("종료 시각", { exact: true }).inputValue(), "10:20");
  assert.equal(await edit.locator("textarea").inputValue(), updatedNote);
  const timed = await storedEvent();
  assert.equal(timed.id, initial.id);
  assert(timed.revision > initial.revision);
  assert.equal(timed.time, "16:30");
  assert.equal(timed.endTime, "10:20");
  assert.equal(timed.notes, updatedNote);
  console.log("[mac-smoke] passed timed calendar creation, update and reread");

  await edit.getByRole("checkbox", { name: "종일", exact: true }).check();
  const hiddenEndTime = edit.getByLabel("종료 시각", { exact: true });
  await hiddenEndTime.waitFor({ state: "hidden" });
  if (await hiddenEndTime.count()) assert.equal(await hiddenEndTime.isDisabled(), true);
  await edit.getByRole("button", { name: "저장", exact: true }).click();
  await edit.waitFor({ state: "hidden" });
  await event.click();
  assert.equal(await edit.getByRole("checkbox", { name: "종일", exact: true }).isChecked(), true);
  assert.equal(await edit.locator("textarea").inputValue(), updatedNote);
  const allDay = await storedEvent();
  assert.equal(allDay.id, initial.id);
  assert.equal(allDay.date, period.start);
  assert.equal(allDay.endDate, period.end);
  assert.equal(allDay.time, null);
  assert.equal(allDay.endTime, null);
  assert.equal(allDay.notes, updatedNote);
  console.log("[mac-smoke] passed conversion to an all-day period without losing the saved note");
  await edit.getByRole("button", { name: "닫기", exact: true }).click();
  await edit.waitFor({ state: "hidden" });
}

async function verifyFresh(app, page, scenario) {
  await verifyRelease116(app, page, scenario);
  await verifyTimedCalendar(page);
}

module.exports = { verifyFresh };

if (require.main === module) {
  runVerification({
    baseVersion,
    targetVersion: "1.1.7",
    seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, baseVersion),
    verifyMigrated,
    verifyFresh,
    openCalendar,
    verifyCalendarEditor,
  });
}
