const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { importDocuments } = require("./verify_macos_candidate_114.cjs");
const { verifyRelease } = require("./verify_macos_release_140.cjs");

const targetSummary = "Windows x64에서 모니터와 화면 배율 설정이 그대로라면 앱을 다시 열 때 최대화 전 일반 창의 위치와 크기를 화면 픽셀 단위로 복원합니다. 화면 구성이나 배율이 바뀌면 현재 화면 안에 창을 배치합니다.";

function readCompactCardLayout({ width, requireReady = false }) {
  const workspace = document.querySelector(".workspace");
  const explorer = workspace?.querySelector(".explorer-content");
  const firstCard = explorer?.querySelector('.document-cards tr[data-document-index="0"]');
  const secondCard = explorer?.querySelector('.document-cards tr[data-document-index="1"]');
  const rect = element => element?.getBoundingClientRect().toJSON() ?? null;
  const first = rect(firstCard);
  const second = rect(secondCard);
  const area = rect(explorer);
  const x = first ? first.left + first.width / 2 : 0;
  const y = first ? first.top + first.height / 2 : 0;
  const hit = document.elementFromPoint(x, y);
  const disclosures = [".library-toolbar-advanced", ".library-home-disclosure"].map(selector => {
    const element = workspace?.querySelector(selector);
    const body = element?.querySelector(":scope > .inline-disclosure-body");
    const animations = [...(element?.getAnimations() ?? []), ...(body?.getAnimations() ?? [])];
    return {
      selector, bounds: rect(element), body: rect(body),
      open: element?.hasAttribute("data-open") ?? null,
      animating: animations.some(animation => animation.pending || animation.playState === "running"),
    };
  });
  const layout = {
    width: innerWidth, height: innerHeight, x, y,
    compact: workspace?.hasAttribute("data-compact-library") ?? false,
    visible: !!first && !!area && first.width > 0 && first.height > 0
      && first.left >= Math.max(area.left, 0) - 1 && first.right <= Math.min(area.right, innerWidth) + 1
      && first.top >= Math.max(area.top, 0) - 1 && first.bottom <= Math.min(area.bottom, innerHeight) + 1
      && hit?.closest('tr[data-document-index="0"]') === firstCard,
    oneColumn: !!first && !!second && Math.abs(first.left - second.left) < 1
      && Math.abs(first.width - second.width) < 1 && second.top >= first.bottom - 1,
    explorerScroll: explorer?.scrollTop ?? null,
    workspaceScroll: workspace?.scrollTop ?? null,
    explorerOverflow: explorer ? explorer.scrollHeight - explorer.clientHeight : null,
    workspaceOverflow: workspace ? workspace.scrollHeight - workspace.clientHeight : null,
    first, second, explorer: area, disclosures,
    headers: Object.fromEntries([".topbar", ".workspace-heading", ".list-toolbar", ".library-toolbar-search", ".list-footnote"]
      .map(selector => [selector, rect(workspace?.querySelector(selector))])),
    selection: rect(workspace?.querySelector(".selection-toolbar")),
    hit: hit ? { tag: hit.tagName, className: hit.getAttribute("class") } : null,
  };
  const ready = innerWidth === width && innerHeight === 480 && layout.compact && layout.oneColumn && layout.visible
    && disclosures.every(disclosure => !disclosure.animating && disclosure.open === false && disclosure.bounds?.height <= 1);
  return !requireReady || ready ? layout : false;
}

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
    for (const width of [360, 420]) {
      await explorer.evaluate(element => { element.scrollTop = 0; });
      await session.send("Emulation.setDeviceMetricsOverride", { width, height: 480, deviceScaleFactor, mobile: false });
      let layout;
      try {
        const settled = await page.waitForFunction(readCompactCardLayout, { width, requireReady: true }, { timeout: 5000 });
        layout = await settled.jsonValue();
        await settled.dispose();
      } catch (error) {
        const diagnostic = await page.evaluate(readCompactCardLayout, { width });
        throw new Error(`Compact card layout did not settle at ${width} × 480: ${JSON.stringify(diagnostic)}`, { cause: error });
      }
      const context = JSON.stringify(layout);
      assert(layout.oneColumn && layout.visible && layout.explorerScroll === 0 && layout.workspaceScroll === 0, context);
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
  baseVersion: "1.4.3",
  baseBuildNumber: 1,
  targetVersion: "1.4.4",
  targetBuildNumber: 1,
  announcementVersion: "1.4.5",
  summary: "공식 릴리스 노트에서 다음 버전의 변경 내용을 확인할 수 있습니다.",
  targetSummary,
  verifySameVersionRebuild: true,
  verifyTabPadding: true,
  verifyNewFeatures: verifyCardGrid,
});
