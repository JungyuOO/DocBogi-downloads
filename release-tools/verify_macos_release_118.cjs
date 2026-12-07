const assert = require("node:assert/strict");
const { bridge, runVerification } = require("./verify_macos_candidate_114.cjs");
const { seedBaseline, verifyMigrated } = require("./verify_macos_release_115.cjs");
const { openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");
const { verifyFresh: verifyRelease117 } = require("./verify_macos_release_117.cjs");

const baseVersion = "1.1.7";

async function verifyExplorerActions(page) {
  const { version } = await bridge(page, "snapshot");
  const [major, minor, patch] = version.split(".").map(Number);
  const allowsCalendar = major > 1 || (major === 1 && (minor > 3 || (minor === 3 && patch >= 6)));
  const navigation = page.getByRole("navigation", { name: "문서함", exact: true });
  await navigation.getByRole("button", { name: /^전체 문서(?:\s|$)/ }).click();
  const library = page.getByRole("table", { name: "문서 목록", exact: true });
  await library.getByText("installed-pdf-smoke.pdf", { exact: true }).click();
  const details = page.getByRole("complementary", { name: "문서 설명", exact: true });

  for (const tab of ["요약", "검수", "정보"]) {
    await details.getByRole("tab", { name: tab, exact: true }).click();
    const actions = details.getByRole("group", { name: "문서 동작", exact: true });
    await actions.waitFor({ state: "visible" });
    const original = actions.getByRole("button", { name: "원본 열기", exact: true });
    const workbench = actions.getByRole("button", { name: "작업실에서 열기", exact: true });
    assert.equal(await details.getByRole("button", { name: "원본 열기", exact: true }).count(), 1);
    assert.equal(await details.getByRole("button", { name: "보관함 문서 열기", exact: true }).count(), 0);
    const calendar = actions.getByRole("button", { name: "캘린더에 추가", exact: true });
    assert.equal(await calendar.count(), allowsCalendar ? 1 : 0, "Offline calendar availability should match the installed version");
    if (allowsCalendar) assert(await calendar.isEnabled(), "An offline document can be linked to a manually dated event");
    assert.equal(await actions.getByRole("button", { name: "이름 변경", exact: true }).isEnabled(), true);
    assert.equal(await actions.getByRole("button", { name: "이동", exact: true }).isEnabled(), true);
    assert.equal(await original.isEnabled(), true);
    assert.equal(await workbench.isEnabled(), true);

    const compact = await actions.evaluate(group => {
      const rows = [...group.querySelectorAll(":scope > button")];
      const [open, workbench] = rows.map(button => button.getBoundingClientRect());
      return {
        labels: rows.slice(0, 2).map(button => button.textContent.trim()),
        startDifference: Math.abs(open.left - workbench.left),
        widthDifference: Math.abs(open.width - workbench.width),
        gap: workbench.top - open.bottom,
      };
    });
    assert.deepEqual(compact.labels, ["원본 열기", "작업실에서 열기"]);
    assert(compact.startDifference < 2 && compact.widthDifference < 2 && compact.gap >= 5 && compact.gap <= 11,
      "The two document actions should be aligned and have a compact row gap in " + tab);
  }
  console.log("[mac-smoke] passed single original action and compact explorer group in all document tabs");
}

async function verifyFresh(app, page, scenario) {
  await verifyRelease117(app, page, scenario);
  await verifyExplorerActions(page);
}

module.exports = { verifyFresh };

if (require.main === module) {
  runVerification({
    baseVersion,
    targetVersion: "1.1.8",
    seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, baseVersion),
    verifyMigrated,
    verifyFresh,
    openCalendar,
    verifyCalendarEditor,
  });
}
