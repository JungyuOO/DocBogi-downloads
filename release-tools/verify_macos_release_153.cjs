const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const { bridge, importDocuments } = require("./verify_macos_candidate_114.cjs");
const { verifyRelease } = require("./verify_macos_release_140.cjs");

const targetSummary = "문서 작업실에서 PDF 표 인용을 누르면 같은 행에서 위치가 확인된 셀을 각각 테두리로 표시합니다. 계약 종료일과 갱신 통보 조건 같은 문구도 원문에서 바로 확인할 수 있습니다.";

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

function syntheticContractPdf() {
  const rows = [
    ["Amount", "1,350,000", 439],
    ["End date", "2027-06-30", 370],
    ["Renewal terms", "Notify in writing 30 days before expiry", 301],
  ];
  const stream = rows.flatMap(([label, value, y]) => [
    `BT /F1 13 Tf 1 0 0 1 58 ${y} Tm (${label}) Tj ET`,
    `BT /F1 14 Tf 1 0 0 1 211 ${y} Tm (${value}) Tj ET`,
  ]).join("\n") + "\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 700] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map(offset => String(offset).padStart(10, "0") + " 00000 n \n").join("");
  return Buffer.from(pdf + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "ascii");
}

async function verifyPdfTableCitations(app, page, scenario, expectedUserData = path.join(scenario, "data")) {
  const runtime = await app.evaluate(({ app }) => ({ data: app.getPath("userData"), isolatedData: process.env.DOCVIA_DATA_DIR }));
  assert(runtime.isolatedData, "Citation smoke requires explicitly isolated application data");
  const data = await fs.realpath(runtime.data);
  assert.equal(await fs.realpath(runtime.isolatedData), data);
  assert.equal(await fs.realpath(expectedUserData), data);
  const relativeData = path.relative(await fs.realpath(scenario), data);
  assert(relativeData && relativeData !== ".." && !relativeData.startsWith(".." + path.sep) && !path.isAbsolute(relativeData),
    "Application data must be inside the smoke test scenario");

  const file = path.join(scenario, "contract-table-citation-smoke.pdf");
  await fs.writeFile(file, syntheticContractPdf(), { flag: "wx" });
  const [document] = await importDocuments(app, page, [file]);
  const deadline = Date.now() + 40000;
  let loaded;
  while (Date.now() < deadline) {
    const snapshot = await bridge(page, "snapshot");
    const status = snapshot.documents.find(item => item.id === document.id)?.extractionStatus;
    if (status === "ready" || status === "partial") {
      loaded = await bridge(page, "workbenchLoad", document.id);
      if (loaded.paragraphs.length) break;
      await bridge(page, "workbenchCloseDocument", document.id);
    }
    await new Promise(resolve => setTimeout(resolve, Math.min(250, Math.max(0, deadline - Date.now()))));
  }
  assert(loaded?.paragraphs.length, "The test PDF did not provide workbench paragraphs before the deadline");
  assert.equal(loaded.pdf?.pages.length, 1);
  assert.equal(loaded.sourceHash, document.hash);
  const targets = [
    { text: /1,350,000/, positions: [211], baseline: 439 },
    { text: /2027-06-30/, positions: [211], baseline: 370 },
    { text: /Renewal\s+terms\s+Notify\s+in\s+writing\s+30\s+days\s+before\s+expiry/, positions: [58, 211], baseline: 301 },
  ];
  const citations = targets.map(({ text }) => {
    const matches = loaded.paragraphs.flatMap(paragraph => {
      const match = text.exec(paragraph.text);
      return match ? [{
        paragraphId: paragraph.id, field: "text", quote: match[0], start: match.index,
        location: paragraph.location, sourceHash: createHash("sha256").update(paragraph.text, "utf8").digest("hex"), source: "original",
      }] : [];
    });
    assert.equal(matches.length, 1, "Expected one real extracted PDF match for " + text);
    return matches[0];
  });
  await bridge(page, "workbenchDraft", loaded.id, "QA");
  await bridge(page, "workbenchCloseDocument", document.id);

  const { DatabaseSync } = require("node:sqlite");
  const filename = path.join(data, "docvia.sqlite");
  assert((await fs.lstat(filename)).isFile(), "Expected the owned application's SQLite database");
  const messageId = randomUUID();
  const db = new DatabaseSync(filename);
  try {
    db.exec("PRAGMA busy_timeout=3000");
    const row = db.prepare("SELECT data, draft FROM workbench_records WHERE document_id=? AND source_hash=?")
      .get(document.id, loaded.sourceHash);
    assert.equal(row?.draft, "QA");
    const record = JSON.parse(row.data);
    assert.equal(record.documentId, document.id);
    assert.equal(record.sourceHash, loaded.sourceHash);
    assert.deepEqual(record.messages, []);
    record.messages = [
      { id: randomUUID(), role: "user", text: "Where are the three contract details?" },
      { id: messageId, role: "assistant", text: "See the three entries in the contract.", answerKind: "document", citations },
    ];
    const updated = db.prepare("UPDATE workbench_records SET data=?, revision=revision+1 WHERE document_id=? AND source_hash=? AND data=? AND draft=?")
      .run(JSON.stringify(record), document.id, loaded.sourceHash, row.data, "QA");
    assert.equal(updated.changes, 1);
  } finally {
    db.close();
  }

  const session = await bridge(page, "workbenchLoad", document.id);
  try {
    assert.equal(session.messages.at(-1)?.id, messageId);
    for (const [citationIndex, { positions, baseline }] of targets.entries()) {
      const target = { messageId, citationIndex, conversationId: null };
      const preview = await bridge(page, "workbenchPdfCitationPage", session.id, 1, target);
      assert.equal(preview.index, 1);
      const bounds = preview.nativeTextBounds;
      const diagnostic = JSON.stringify({ citationIndex, bounds });
      assert.equal(bounds?.length, positions.length, diagnostic);
      for (const [index, boundsBox] of bounds.entries()) {
        assert(Math.abs(boundsBox.x - positions[index] / 600) < .02, diagnostic);
        assert(Math.abs(boundsBox.y + boundsBox.height / 2 - (700 - baseline) / 700) < .025, diagnostic);
        assert(boundsBox.width > 0 && boundsBox.height > 0, diagnostic);
      }
      if (bounds.length === 2) assert(bounds[0].x + bounds[0].width + .05 < bounds[1].x, diagnostic);
    }
    console.log("[release-smoke] passed three saved PDF table citations with separate amount, date and both renewal cells");
  } finally {
    await bridge(page, "workbenchCloseDocument", document.id);
  }
}

if (require.main === module) verifyRelease({
  baseVersion: "1.5.2",
  baseBuildNumber: 1,
  targetVersion: "1.5.3",
  targetBuildNumber: 1,
  announcementVersion: "1.5.4",
  summary: "공식 릴리스 노트에서 다음 버전의 변경 내용을 확인할 수 있습니다.",
  targetSummary,
  verifySameVersionRebuild: true,
  verifyTabPadding: true,
  verifyNewFeatures: async (app, page, scenario) => {
    await verifyCardGrid(app, page, scenario);
    await verifyPdfTableCitations(app, page, scenario);
  },
});

module.exports = { verifyPdfTableCitations };
