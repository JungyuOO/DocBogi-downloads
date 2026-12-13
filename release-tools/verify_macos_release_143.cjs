const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { importDocuments } = require("./verify_macos_candidate_114.cjs");
const { verifyRelease } = require("./verify_macos_release_140.cjs");

const targetSummary = "폭과 높이가 작은 창에서도 문서함을 열면 첫 문서가 바로 보입니다. 검색 옆에서 상세 필터와 홈 작업을 열 수 있고, 앱을 다시 열면 마지막 창 위치와 크기, 최대화 상태를 복원합니다.";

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

    await closeDetails.click();
    await waitForColumns(3, false);
    const workspace = page.locator(".workspace");
    const explorer = workspace.locator(".explorer-content");
    const firstCard = explorer.locator('.document-cards tr[data-document-index="0"]');
    for (const width of [360, 420]) {
      await explorer.evaluate(element => { element.scrollTop = 0; });
      await session.send("Emulation.setDeviceMetricsOverride", { width, height: 480, deviceScaleFactor, mobile: false });
      await page.waitForFunction(width => innerWidth === width && innerHeight === 480, width, { timeout: 5000 });
      await workspace.and(page.locator("[data-compact-library]")).waitFor();
      await firstCard.waitFor();
      const layout = await firstCard.evaluate(card => {
        const explorer = card.closest(".explorer-content");
        const workspace = explorer.closest(".workspace");
        const bounds = card.getBoundingClientRect();
        const area = explorer.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2;
        const y = bounds.top + bounds.height / 2;
        return {
          x, y, visible: bounds.top >= area.top - 1 && bounds.bottom <= Math.min(area.bottom, innerHeight) + 1
            && !!document.elementFromPoint(x, y)?.closest('tr[data-document-index="0"]'),
          explorerScroll: explorer.scrollTop,
          workspaceScroll: workspace.scrollTop,
          explorerOverflow: explorer.scrollHeight - explorer.clientHeight,
          workspaceOverflow: workspace.scrollHeight - workspace.clientHeight,
        };
      });
      const context = JSON.stringify({ width, ...layout });
      assert(layout.visible && layout.explorerScroll === 0 && layout.workspaceScroll === 0, context);
      assert(layout.explorerOverflow > 0 && layout.workspaceOverflow <= 1, context);
      await page.mouse.move(layout.x, layout.y);
      await page.mouse.wheel(0, 350);
      await page.waitForFunction(() => document.querySelector(".explorer-content").scrollTop > 0, undefined, { timeout: 5000 });
      assert.equal(await workspace.evaluate(element => element.scrollTop), 0, context);
    }
    console.log("[mac-smoke] passed installed first-card visibility and explorer-only scrolling at 360 × 480 and 420 × 480");
  } finally {
    try {
      await session.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      await session.detach();
    }
  }
}

verifyRelease({
  baseVersion: "1.4.2",
  baseBuildNumber: 1,
  targetVersion: "1.4.3",
  targetBuildNumber: 1,
  announcementVersion: "1.4.4",
  summary: "공식 릴리스 노트에서 다음 버전의 변경 내용을 확인할 수 있습니다.",
  targetSummary,
  verifySameVersionRebuild: true,
  verifyTabPadding: true,
  verifyNewFeatures: verifyCardGrid,
});
