const assert = require("node:assert/strict");
const { bridge, runVerification } = require("./verify_macos_candidate_114.cjs");
const {
  seedBaseline: seedExistingRecords,
  verifyMigrated: verifyExistingRecords,
} = require("./verify_macos_release_115.cjs");
const { openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");
const { verifyFresh } = require("./verify_macos_release_119.cjs");

const baseVersion = "1.1.9";

async function seedBaseline(app, page, scratch, scenario) {
  const fixture = await seedExistingRecords(app, page, scratch, scenario, baseVersion);
  const allDocuments = await bridge(page, "saveLibraryView", {
    name: "Legacy DOCX search",
    criteria: { scope: "all", query: fixture.documents[0].name, extension: "docx", sort: "name", period: "7d" },
  });
  const review = await bridge(page, "saveLibraryView", {
    name: "Legacy review filter",
    criteria: { scope: "review", query: "", extension: "pdf", sort: "type", period: "30d" },
  });
  await bridge(page, "setFavorite", "document", fixture.documents[0].id, true);

  const baseline = await bridge(page, "snapshot");
  assert.deepEqual(baseline.savedViews, [allDocuments, review]);
  assert.deepEqual(baseline.favorites.documents, [fixture.documents[0].id]);
  return { ...fixture, savedViews: baseline.savedViews };
}

async function verifyMigrated(page, fixture) {
  await verifyExistingRecords(page, fixture);
  const [first, second] = fixture.documents;
  const navigation = page.getByRole("navigation", { name: "문서함", exact: true });
  const allDocuments = navigation.getByRole("button", { name: /^전체 문서(?:\s|$)/ });
  const favorites = navigation.getByRole("button", { name: /^즐겨찾기(?:\s|$)/ });
  const firstRow = page.getByRole("row", { name: first.name, exact: true });
  const secondRow = page.getByRole("row", { name: second.name, exact: true });
  const format = page.getByRole("combobox", { name: "문서 형식", exact: true });

  const migrated = await bridge(page, "snapshot");
  assert.deepEqual(migrated.savedViews, fixture.savedViews, "Legacy saved view records must survive the upgrade");
  assert.deepEqual(migrated.favorites.documents, [first.id], "The existing favorite must survive the upgrade");

  await allDocuments.click();
  await firstRow.waitFor();
  await secondRow.waitFor();
  await format.click();
  await page.getByRole("option", { name: "PDF", exact: true }).click();
  await page.getByRole("heading", { name: "필터 조건에 맞는 문서가 없습니다.", exact: true }).waitFor();
  assert.equal(await firstRow.count(), 0);
  assert.equal(await secondRow.count(), 0);
  assert.equal(await page.locator(".saved-view-navigation, .save-view-button, .saved-view-edit, .saved-view-banner, .saved-view-form").count(), 0);
  assert.equal(await page.getByRole("button", { name: /보기 저장|보기 이름·조건 편집/, includeHidden: true }).count(), 0);
  assert.equal(await page.getByRole("region", { name: "저장된 보기", exact: true, includeHidden: true }).count(), 0);
  for (const view of fixture.savedViews) {
    assert.equal(await page.getByText(view.name, { exact: true }).count(), 0);
  }

  await format.click();
  await page.getByRole("option", { name: "DOCX", exact: true }).click();
  await firstRow.waitFor();
  await secondRow.waitFor();
  await favorites.click();
  await firstRow.waitFor();
  assert.equal(await secondRow.count(), 0);

  await allDocuments.click();
  const addFavorite = secondRow.getByRole("button", { name: second.name + " 즐겨찾기 추가", exact: true });
  const removeFavorite = secondRow.getByRole("button", { name: second.name + " 즐겨찾기 해제", exact: true });
  await addFavorite.click();
  await removeFavorite.waitFor();
  await favorites.click();
  await secondRow.waitFor();
  await removeFavorite.click();
  await secondRow.waitFor({ state: "hidden" });
  await firstRow.waitFor();
  await allDocuments.click();

  const after = await bridge(page, "snapshot");
  assert.deepEqual(after.savedViews, fixture.savedViews);
  assert.deepEqual(after.favorites.documents, [first.id]);
  console.log("[mac-smoke] passed legacy saved view preservation, removed controls, document filters and favorites");
}

runVerification({
  baseVersion,
  targetVersion: "1.2.0",
  seedBaseline,
  verifyMigrated,
  verifyFresh,
  openCalendar,
  verifyCalendarEditor,
});
