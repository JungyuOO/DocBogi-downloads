const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { bridge, runVerification } = require("./verify_macos_candidate_114.cjs");
const {
  seedBaseline: seedExistingRecords,
  verifyMigrated: verifyExistingRecords,
} = require("./verify_macos_release_115.cjs");
const { openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");
const { verifyFresh } = require("./verify_macos_release_119.cjs");

const baseVersion = "1.1.9";
const isRepack = process.env.DOCBOGI_MAC_RELEASE_DRAFT_TAG === "v1.2.0-repack-staging";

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

async function verifyRepackPdfAnnotations(page, pdf, toolbar, scenario) {
  const filename = "installed-pdf-smoke.pdf";
  const { documents, vault } = await bridge(page, "snapshot");
  const document = documents.find(item => item.name === filename);
  assert(document && vault, "The imported smoke PDF and its vault must be present");
  const originalPath = path.join(vault.root, document.relativePath);
  const source = await fs.readFile(path.join(scenario, filename));
  assert.deepEqual(await fs.readFile(originalPath), source);

  const readPdf = async () => {
    const session = await bridge(page, "workbenchLoad", document.id);
    assert(session?.pdf, "The imported PDF must have a workbench session");
    return session.pdf;
  };
  const initialPdf = await readPdf();
  assert.deepEqual(initialPdf.draft.annotations, []);
  assert.deepEqual(initialPdf.originalAnnotations, []);

  const button = (name) => pdf.getByRole("button", { name, exact: true });
  const info = (text) => pdf.getByText(text, { exact: true });
  const status = (text) => pdf.getByRole("status").filter({ hasText: text });
  const highlightHelp = info("미리보기에서 하이라이트할 곳을 사각형으로 드래그하세요.");
  const noteHelp = info("미리보기에서 메모를 남길 곳을 클릭하세요.");
  const keyboardHelp = info("방향키로 위치 이동 · Shift+방향키로 크기 변경 · Enter 또는 스페이스바로 선택 · 조정 중 Esc로 취소");
  const highlightPreview = status("하이라이트 영역 미리보기입니다. 하이라이트 추가를 눌러 초안에 담으세요.");
  const highlightAdded = status("하이라이트를 초안에 추가했습니다.");
  const notePreview = status("메모 위치 미리보기입니다. 메모 내용을 확인하고 메모 추가를 눌러 초안에 담으세요.");
  const noteAdded = status("메모를 초안에 추가했습니다.");
  const save = toolbar.getByRole("button", { name: "문서 사본 저장", exact: true });
  const cursor = pdf.locator(".pdf-keyboard-cursor");
  const undo = button("마지막 PDF 표시 되돌리기");
  const mode = pdf.getByRole("combobox", { name: "PDF 표시 종류", exact: true });

  assert.equal(await highlightHelp.isVisible(), false);
  await info("PDF 하이라이트·메모").click();
  await highlightHelp.waitFor();
  await keyboardHelp.waitFor();
  assert.equal(await pdf.locator('input[type="number"]').count(), 0, "No raw-coordinate inputs should remain");
  const addHighlight = button("하이라이트 추가");
  assert(await addHighlight.isDisabled());
  await mode.click();
  await page.getByRole("option", { name: "영역 하이라이트", exact: true }).click();

  const highlightSurface = pdf.getByRole("group", { name: "PDF 1페이지 하이라이트 영역 선택", exact: true });
  await button("키보드로 하이라이트 영역 선택").click();
  await cursor.waitFor();
  const x = Number(await cursor.getAttribute("x"));
  const height = Number(await cursor.getAttribute("height"));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowDown");
  assert(Number(await cursor.getAttribute("x")) > x);
  assert(Number(await cursor.getAttribute("height")) > height);
  assert.equal(await highlightPreview.isVisible(), false);
  await page.keyboard.press("Enter");
  await cursor.waitFor({ state: "hidden" });
  await highlightPreview.waitFor();
  assert.equal(await highlightAdded.isVisible(), false);
  assert.equal(await save.count(), 0);
  assert.deepEqual((await readPdf()).draft.annotations, []);
  assert.equal(await highlightSurface.getAttribute("aria-describedby"), await keyboardHelp.getAttribute("id"));

  await addHighlight.click();
  await button("작성한 하이라이트 1 보기").waitFor();
  await highlightAdded.waitFor();
  await highlightPreview.waitFor({ state: "hidden" });
  await save.waitFor();

  await mode.click();
  await page.getByRole("option", { name: "메모 위치", exact: true }).click();
  await noteHelp.waitFor();
  assert.equal(await highlightHelp.isVisible(), false);
  assert.equal(await highlightAdded.isVisible(), false);
  const memo = pdf.getByRole("textbox", { name: "PDF 메모 내용", exact: true });
  const mouseMemo = "마우스로 위치를 고르기 전에 적은 메모";
  const keyboardMemo = "키보드로 위치를 고르기 전에 적은 메모";
  const addNote = button("메모 추가");
  const noteSurface = pdf.getByRole("group", { name: "PDF 1페이지 메모 위치 선택", exact: true });
  const keyboard = button("키보드로 메모 위치 선택");
  const helpId = await keyboardHelp.getAttribute("id");
  assert(helpId);
  assert.equal(await keyboard.getAttribute("aria-describedby"), helpId);
  assert.equal(await noteSurface.getAttribute("aria-describedby"), helpId);

  await memo.fill(mouseMemo);
  assert(await addNote.isDisabled());
  const bounds = await noteSurface.boundingBox();
  assert(bounds);
  await noteSurface.click({ position: { x: Math.round(bounds.width * .65), y: Math.round(bounds.height * .36) } });
  await notePreview.waitFor();
  assert.equal(await memo.inputValue(), mouseMemo);
  assert.equal(await noteAdded.isVisible(), false);
  assert.equal((await readPdf()).draft.annotations.length, 1);
  await addNote.click();
  const mouseMark = button("작성한 메모 2 보기");
  await mouseMark.waitFor();
  await noteAdded.waitFor();
  await notePreview.waitFor({ state: "hidden" });

  await memo.fill(keyboardMemo);
  assert(await addNote.isDisabled());
  await keyboard.press("Enter");
  await cursor.waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await cursor.waitFor({ state: "hidden" });
  assert.equal(await notePreview.isVisible(), false);
  assert.equal(await memo.inputValue(), keyboardMemo);
  await keyboard.press("Enter");
  await cursor.waitFor();
  const width = Number(await cursor.getAttribute("width"));
  await page.keyboard.press("Shift+ArrowRight");
  assert(Number(await cursor.getAttribute("width")) > width);
  assert.equal(await notePreview.isVisible(), false);
  assert.equal(await noteAdded.isVisible(), false);
  await page.keyboard.press("Space");
  await notePreview.waitFor();
  await cursor.waitFor({ state: "hidden" });
  assert.equal(await memo.inputValue(), keyboardMemo);
  assert.equal((await readPdf()).draft.annotations.length, 2);
  await addNote.press("Enter");
  const keyboardMark = button("작성한 메모 3 보기");
  await keyboardMark.waitFor();
  await noteAdded.waitFor();
  await notePreview.waitFor({ state: "hidden" });

  const addedPdf = await readPdf();
  assert.deepEqual(addedPdf.draft.annotations.map(({ page, kind, text }) => ({ page, kind, text })), [
    { page: 1, kind: "highlight", text: "" },
    { page: 1, kind: "note", text: mouseMemo },
    { page: 1, kind: "note", text: keyboardMemo },
  ]);
  assert.deepEqual(addedPdf.originalAnnotations, initialPdf.originalAnnotations);
  assert.deepEqual(await fs.readFile(originalPath), source, "Adding draft annotations must preserve the original PDF");

  await undo.click();
  await keyboardMark.waitFor({ state: "hidden" });
  await noteAdded.waitFor({ state: "hidden" });
  const afterUndo = await readPdf();
  assert.deepEqual(afterUndo.draft.annotations, addedPdf.draft.annotations.slice(0, -1));
  assert.deepEqual(afterUndo.originalAnnotations, initialPdf.originalAnnotations);
  assert.deepEqual(await fs.readFile(originalPath), source, "Undo must preserve the original PDF");
  console.log("[mac-smoke] passed PDF selection, draft annotations, mouse and keyboard note text, original preservation and undo");
}

module.exports = { verifyRepackPdfAnnotations };

if (require.main === module) {
  runVerification({
    baseVersion,
    targetVersion: "1.2.0",
    seedBaseline,
    verifyMigrated,
    verifyFresh: isRepack
      ? (app, page, scenario) => verifyFresh(app, page, scenario, verifyRepackPdfAnnotations)
      : verifyFresh,
    openCalendar,
    verifyCalendarEditor,
  });
}
