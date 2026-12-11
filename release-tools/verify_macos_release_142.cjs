const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { importDocuments } = require("./verify_macos_candidate_114.cjs");
const { verifyRelease } = require("./verify_macos_release_140.cjs");

const targetSummary = "문서함의 카드 보기가 문서 영역의 너비에 맞춰 한 줄에 표시하는 카드 수를 조정합니다. 긴 파일명은 최대 두 줄로 표시되며, 마우스를 올리면 전체 이름을 볼 수 있습니다.";

async function verifyCardGrid(app, page, scenario) {
  const filenames = [
    "DocBogiCardGridUnbrokenFilenameSegment".repeat(4) + ".docx",
    "문서함 카드 보기 확인용 매우 긴 한글 파일 이름 ".repeat(3).trim() + ".docx",
  ];
  const sources = filenames.map(name => path.join(scenario, name));
  for (const [index, source] of sources.entries()) {
    const fixture = path.join(scenario, "..", "fixtures", "layout-fixture-" + (index + 1) + ".docx");
    await fs.copyFile(fixture, source);
  }
  const documents = await importDocuments(app, page, sources);
  assert.deepEqual(documents.map(document => document.name.normalize("NFC")), filenames);

  await page.reload({ waitUntil: "domcontentloaded" });
  const session = await page.context().newCDPSession(page);
  const width = 1320;
  const deviceScaleFactor = await page.evaluate(() => devicePixelRatio);
  try {
    await session.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor, mobile: false });
    await page.waitForFunction(expected => innerWidth === expected, width, { timeout: 5000 });

    const navigation = page.getByRole("navigation", { name: "문서함", exact: true });
    await navigation.getByRole("button", { name: /^전체 문서(?:\s|$)/ }).click();
    const search = page.getByRole("textbox", { name: "파일명·폴더·본문 검색" });
    await search.clear();
    assert.equal(await search.inputValue(), "");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "카드 보기", exact: true }).click();

    const details = page.locator('button[aria-controls="docvia-details"]');
    const openDetails = details.and(page.getByRole("button", { name: "설명 패널 열기", exact: true }));
    const closeDetails = details.and(page.getByRole("button", { name: "설명 패널 닫기", exact: true }));
    const waitForColumns = (columns, expanded) => page.waitForFunction(({ columns, expanded, width }) => {
      const toggle = document.querySelector('button[aria-controls="docvia-details"]');
      if (innerWidth !== width || toggle?.getAttribute("aria-expanded") !== String(expanded)) return false;
      const grid = document.querySelector(".document-cards tbody");
      const cards = [...(grid?.querySelectorAll(":scope > tr[data-document-id]") ?? [])]
        .map(card => card.getBoundingClientRect());
      if (cards.length <= columns) return false;
      return cards.slice(0, columns).every((card, index) =>
        Math.abs(card.top - cards[0].top) < 1 && (index === 0 || card.left > cards[index - 1].right)
      ) && cards[columns].top > cards[0].bottom && Math.abs(cards[columns].left - cards[0].left) < 1;
    }, { columns, expanded, width }, { timeout: 5000 });

    await details.waitFor();
    if (await closeDetails.isVisible()) await closeDetails.click();
    await openDetails.click();
    await waitForColumns(2, true);
    await closeDetails.click();
    await waitForColumns(3, false);

    for (const [index, document] of documents.entries()) {
      const card = page.locator('.document-cards tr[data-document-id="' + document.id + '"]');
      const title = card.locator(".file-name strong");
      await title.scrollIntoViewIfNeeded();
      const fullName = filenames[index];
      assert.equal((await title.getAttribute("title"))?.normalize("NFC"), fullName);
      assert.equal((await title.textContent())?.normalize("NFC"), fullName);
      const metrics = await title.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const range = element.ownerDocument.createRange();
        range.selectNodeContents(element);
        const lineTops = [...range.getClientRects()]
          .filter(rect => rect.width > 0 && rect.top + rect.height / 2 >= bounds.top && rect.top + rect.height / 2 < bounds.bottom)
          .map(rect => Math.round(rect.top));
        return {
          lines: new Set(lineTops).size,
          height: bounds.height,
          lineHeight: parseFloat(getComputedStyle(element).lineHeight),
        };
      });
      assert.equal(metrics.lines, 2, JSON.stringify({ filename: fullName, ...metrics }));
      assert(Math.abs(metrics.height - 2 * metrics.lineHeight) < 1, JSON.stringify(metrics));
    }

    await openDetails.click();
    await waitForColumns(2, true);
    console.log("[mac-smoke] passed installed card grid at 1320 px (2 → 3 → 2 columns) and two-line English and Korean filenames with full hover titles");
  } finally {
    try {
      await session.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      await session.detach();
    }
  }
}

verifyRelease({
  baseVersion: "1.4.1",
  baseBuildNumber: 1,
  targetVersion: "1.4.2",
  targetBuildNumber: 1,
  announcementVersion: "1.4.3",
  summary: "공식 릴리스 노트에서 다음 버전의 변경 내용을 확인할 수 있습니다.",
  targetSummary,
  verifySameVersionRebuild: true,
  verifyTabPadding: true,
  verifyNewFeatures: verifyCardGrid,
});
