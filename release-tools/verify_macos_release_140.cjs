const { createHash } = require("node:crypto");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { bridge, importDocuments, runVerification } = require("./verify_macos_candidate_114.cjs");
const { seedBaseline: seedExistingRecords, verifyMigrated: verifyExistingRecords } = require("./verify_macos_release_115.cjs");
const { openCalendar, verifyCalendarEditor } = require("./verify_macos_release_116.cjs");
const { verifyFresh: verifyExistingFresh } = require("./verify_macos_release_119.cjs");
const { verifyRepackPdfAnnotations } = require("./verify_macos_release_120.cjs");

const repository = "JungyuOO/DocBogi-downloads";
const apiUrl = `https://api.github.com/repos/${repository}/releases/latest`;
const releaseBase = `https://github.com/${repository}/releases`;

function releaseFor(version, buildNumber, summary) {
  const name = `DocBogi-${version}-mac-universal.dmg`;
  return {
    draft: false, prerelease: false, tag_name: `v${version}`,
    body: [
      `<!-- docbogi-build-number: ${buildNumber} -->`,
      "",
      "## 이번 버전의 변경 내용",
      summary,
      "",
      "## 설치 및 SHA-256",
      "- " + name,
    ].join("\n"),
    assets: [{ name, state: "uploaded", browser_download_url: `${releaseBase}/download/v${version}/${name}` }],
  };
}

function releaseFixture(config) {
  const { baseVersion, baseBuildNumber, targetVersion, targetBuildNumber, announcementVersion, summary, targetSummary = summary } = config;
  const release = { version: announcementVersion, buildNumber: 1 };
  const response = releaseFor(announcementVersion, 1, summary);
  return {
    ...config, targetSummary, release, response,
    notice: { ...release, summary },
    download: response.assets[0].browser_download_url,
    notes: `${releaseBase}/tag/v${announcementVersion}`,
    baseline: releaseFor(baseVersion, baseBuildNumber, targetSummary),
    target: releaseFor(targetVersion, targetBuildNumber, targetSummary),
    rebuild: releaseFor(targetVersion, targetBuildNumber + 1, targetSummary),
  };
}
const fixtures = path.join(__dirname, "fixtures-130");
const spacedFixture = path.join(__dirname, "fixtures-134", "spaced-body.pdf");
const spacingQuery = "계약만료일";
const noticeDialog = page => page.getByRole("dialog", { name: "새 버전 알림", exact: true });
const legacyNotice = page => page.getByRole("region", { name: "새 버전 알림", exact: true });
const searchBox = page => page.getByRole("textbox", { name: "파일명·폴더·본문 검색" });
const row = (page, document) => page.locator(`tbody tr[data-document-id="${document.id}"]`);
const showLibrary = page => page.getByRole("navigation", { name: "문서함", exact: true })
  .getByRole("button", { name: /^전체 문서(?:\s|$)/ }).click();

async function configureApplication(app, { version }, releases) {
  const { baseVersion, targetVersion, baseline, target, response, rebuild } = releases;
  await app.evaluate(({ app: electronApp, shell, session }, { apiUrl, defaultResponse, currentResponse, rebuildResponse, legacy }) => {
    const fresh = electronApp.getPath("userData").split("/").at(-2) === "fresh-install";
    const usage = { blocked: [], requests: [], opened: [], releaseCase: fresh || legacy ? "current" : "default" };
    global.__mac140Offline = usage;
    global.fetch = async (request, init) => {
      const url = typeof request === "string" ? request : request?.url ?? String(request);
      if (url !== apiUrl) {
        usage.blocked.push("fetch");
        throw new Error("External fetch is disabled during native acceptance");
      }
      usage.requests.push({ method: init?.method, credentials: init?.credentials, redirect: init?.redirect,
        authorized: new Headers(init?.headers).has("authorization"), body: init?.body ?? null });
      if (usage.releaseCase === "offline") throw new TypeError("Synthetic release connection failure");
      if (usage.releaseCase === "current") return Response.json(currentResponse);
      if (usage.releaseCase === "rebuild") return Response.json(rebuildResponse);
      return Response.json(defaultResponse);
    };
    session.defaultSession.webRequest.onBeforeRequest((request, callback) => {
      const allowed = /^(?:file:|data:|about:|blob:)/.test(request.url);
      if (!allowed) usage.blocked.push("default session");
      callback({ cancel: !allowed });
    });
    shell.openExternal = async url => { usage.opened.push(url); };
  }, {
    apiUrl,
    defaultResponse: version === targetVersion ? response : target,
    currentResponse: version === targetVersion ? target : baseline,
    rebuildResponse: rebuild,
    legacy: version === baseVersion,
  });
}

async function waitForBridgeState(label, timeout, condition) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    let timer;
    try {
      const expired = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(label + " timed out")), Math.max(0, deadline - Date.now()));
      });
      if (await Promise.race([condition(), expired]) === true) return;
    } finally {
      clearTimeout(timer);
    }
    const delay = Math.min(150, deadline - Date.now());
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
  }
  assert.fail(label + " timed out");
}

async function waitForOcr(page, document, query = "소방") {
  const params = { documentId: document.id, contentHash: document.hash, contentVersion: document.contentVersion, query, offset: 0 };
  let indexed;
  await waitForBridgeState("OCR indexed for " + document.name, 105000, async () => {
    indexed = await bridge(page, "searchDocumentHits", params);
    return indexed.ocr?.state === "indexed";
  });
  return indexed.hits;
}

async function verifySearchTarget(page, document, query, source, targetPage, verifySpacing = false) {
  const hits = await waitForOcr(page, document, query);
  const hit = hits.find(item => item.source === source && item.target?.page === targetPage);
  assert.equal(hit?.target?.contentHash, document.hash);
  if (verifySpacing) {
    const matches = await bridge(page, "searchLibraryDocuments", query);
    assert(!matches.exact.includes(document.id));
    assert(matches.spacing.includes(document.id));
    assert.equal(hit.spacingMatch, true);
    assert.equal(hit.match, "계약만 료일");
  }
  if (source === "ocr") {
    assert(hit.confidence >= .55);
    assert(hit.target.region.width > 0 && hit.target.region.height > 0);
  }
  await searchBox(page).fill(query);
  await row(page, document).locator(".file-name strong").click();
  await page.getByRole("tab", { name: "검색 결과", exact: true }).click();
  const results = page.getByRole("region", { name: "문서 내 검색 결과" });
  if (verifySpacing) await results.getByText("공백 보완", { exact: false }).waitFor({ state: "visible" });
  const button = results.getByRole("button", { name: `PDF ${targetPage}페이지 열기` }).first();
  await button.click();
  await page.getByRole("img", { name: `PDF 원본 페이지 ${targetPage}`, exact: true }).waitFor();
  await page.getByTestId("pdf-search-region").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "내 문서로", exact: true }).click();
  await searchBox(page).clear();
}

const expectedRequest = [{ method: "GET", credentials: "omit", redirect: "error", authorized: false, body: null }];

async function releaseUsage(app) {
  return app.evaluate(() => global.__mac140Offline);
}

const setReleaseCase = (app, mode) =>
  app.evaluate((_, value) => { global.__mac140Offline.releaseCase = value; }, mode);

async function verifyReleaseNotice(app, page, releases, { restarted = false, fresh = false } = {}) {
  const { announcementVersion, download, notes, notice, release, summary } = releases;
  const modal = noticeDialog(page);
  if (!restarted) {
    await modal.waitFor({ state: "visible" });
    assert.equal(await legacyNotice(page).count(), 0);
    assert.equal(await modal.evaluate(element => element.matches("dialog.modal:modal")), true);
    await modal.getByText(`DocBogi ${announcementVersion} 새 버전`, { exact: true }).waitFor();
    assert.deepEqual(await bridge(page, "releaseNotice"), notice);
    await modal.getByText(summary, { exact: true }).waitFor();
    assert.equal(await modal.getByText("빌드 1", { exact: true }).count(), 0);
    assert.doesNotMatch(await modal.innerText(), /SHA-256|DocBogi-1\.3\.5-mac-universal\.dmg|docbogi-build-number/);
    await modal.getByRole("button", { name: "공식 다운로드", exact: true }).click();
    await modal.getByRole("button", { name: "릴리스 노트", exact: true }).click();
    await assert.rejects(bridge(page, "actOnReleaseNotice", "https://example.invalid/file.dmg", release));
    await modal.getByRole("button", { name: fresh ? "닫기" : "나중에", exact: true }).click();
    await modal.waitFor({ state: "detached" });
  }
  await waitForBridgeState("automatic official release requested", 12000, async () => (await releaseUsage(app)).requests.length > 0);
  const usage = await releaseUsage(app);
  assert.deepEqual(usage.requests, Array.from({ length: fresh ? 2 : 1 }, () => expectedRequest[0]));
  assert.deepEqual(usage.blocked, []);
  assert.deepEqual(usage.opened, restarted ? [] : [download, notes]);
  assert.equal(await bridge(page, "releaseNotice"), null);
  assert.equal(await modal.count(), 0);
}

async function verifyManualRelease(app, page, releases) {
  const { announcementVersion, download, notes, summary, targetVersion, targetBuildNumber, verifySameVersionRebuild } = releases;
  const before = await releaseUsage(app);
  await page.locator(".topbar-actions").getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "설정", exact: true });
  const section = settings.getByRole("region", { name: "프로그램 업데이트" });
  const check = section.getByRole("button", { name: "업데이트 확인", exact: true });
  const status = section.getByRole("status");
  const openDownload = section.getByRole("button", { name: "공식 다운로드", exact: true });
  const openNotes = section.getByRole("button", { name: "릴리스 노트", exact: true });

  // A fresh install already ran the same manual check to raise the deferred notice.
  await new Promise(resolve => setTimeout(resolve, 1600));
  await setReleaseCase(app, "current");
  await check.click();
  await status.filter({ hasText: "설치된 버전보다 새로운 공식 배포가 없습니다." }).waitFor();
  assert.equal(await openDownload.count(), 0);
  await new Promise(resolve => setTimeout(resolve, 1600));
  await setReleaseCase(app, "default");
  await check.click();
  await status.filter({ hasText: `새 버전 ${announcementVersion} · 빌드 1` }).waitFor();
  assert.equal(await section.getByText(summary, { exact: true }).count(), 0);
  await openDownload.click();
  await openNotes.click();
  await assert.rejects(bridge(page, "openOfficialRelease", "notes", { version: targetVersion, buildNumber: 1 }));
  assert.equal(await bridge(page, "releaseNotice"), null);

  await new Promise(resolve => setTimeout(resolve, 1600));
  await setReleaseCase(app, "offline");
  await check.click();
  await status.filter({ hasText: /^공식 배포에 연결하지 못했습니다/ }).waitFor();
  assert.equal(await openDownload.count(), 0);
  assert.equal(await openNotes.count(), 0);
  const usage = await releaseUsage(app);
  assert.deepEqual(usage.requests.slice(before.requests.length), Array.from({ length: 3 }, () => expectedRequest[0]));
  assert.deepEqual(usage.opened.slice(before.opened.length), [download, notes]);
  assert.deepEqual(usage.blocked, []);
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "hidden" });
  console.log("[mac-smoke] passed manual release check for current, dismissed newer and offline responses");

  if (verifySameVersionRebuild) {
    await new Promise(resolve => setTimeout(resolve, 1600));
    await setReleaseCase(app, "rebuild");
    assert.deepEqual(await bridge(page, "officialReleaseCheck"), {
      state: "available", release: { version: targetVersion, buildNumber: targetBuildNumber + 1 },
    });
    assert.equal(await bridge(page, "releaseNotice"), null);
    assert.deepEqual((await releaseUsage(app)).requests.slice(usage.requests.length), expectedRequest);
    console.log("[mac-smoke] passed same-version build ordering");
  }
}

async function seedBaseline(app, page, scratch, scenario, releases) {
  const { baseVersion, targetVersion, targetBuildNumber, targetSummary } = releases;
  const fixture = await seedExistingRecords(app, page, scratch, scenario, baseVersion);
  await bridge(page, "createFolder", null, "이전 보관 폴더", "");
  const parent = (await bridge(page, "snapshot")).folders.find(folder => folder.name === "이전 보관 폴더");
  assert(parent);
  await bridge(page, "createFolder", parent.id, "스캔", "");
  const nested = (await bridge(page, "snapshot")).folders.find(folder => folder.parentId === parent.id);
  assert(nested);
  const source = path.join(scenario, "legacy-mixed.pdf");
  await fs.copyFile(path.join(fixtures, "mixed.pdf"), source);
  const spacedSource = path.join(scenario, "legacy-spaced-body.pdf");
  await fs.copyFile(spacedFixture, spacedSource);
  const [document, spaced] = await importDocuments(app, page, [source, spacedSource], nested.id);
  await bridge(page, "setFavorite", "document", document.id, true);
  await waitForBridgeState("Baseline spaced literal is indexed", 45000, async () =>
    (await bridge(page, "searchDocuments", "계약만 료일")).includes(spaced.id));
  await waitForBridgeState("Baseline spacing search is indexed", 45000, async () =>
    (await bridge(page, "searchLibraryDocuments", spacingQuery)).spacing.includes(spaced.id));
  const baselineSearch = await bridge(page, "searchLibraryDocuments", spacingQuery);
  assert(baselineSearch.spacing.includes(spaced.id), "The unchanged fixture should match via spacing search before migration");
  assert(!baselineSearch.exact.includes(spaced.id), "The unchanged fixture should not match the unspaced literal exactly");
  await waitForBridgeState("Baseline native text indexed for " + document.name, 45000, async () =>
    (await bridge(page, "searchDocuments", "NATIVE CONTROL")).includes(document.id));
  const indexed = await waitForOcr(page, document);
  assert.deepEqual(indexed.map(hit => [hit.source, hit.target?.page]), [["ocr", 2]]);
  assert((await bridge(page, "searchDocuments", "소방")).includes(document.id));
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitForBridgeState("baseline official release requested", 12000, async () => (await releaseUsage(app)).requests.length === 1);
  assert.equal(await noticeDialog(page).count(), 0);

  await setReleaseCase(app, "default");
  const baselineNotice = { version: targetVersion, buildNumber: targetBuildNumber };
  assert.deepEqual(await bridge(page, "officialReleaseCheck"), { state: "available", release: baselineNotice });
  const modal = noticeDialog(page);
  await modal.waitFor({ state: "visible" });
  await modal.getByText("DocBogi " + targetVersion + " 새 버전", { exact: true }).waitFor();
  await modal.getByText(targetSummary, { exact: true }).waitFor();
  assert.equal(await modal.getByText("빌드 1", { exact: true }).count(), 0);
  assert.deepEqual(await bridge(page, "releaseNotice"), { ...baselineNotice, summary: targetSummary });
  assert.equal(await legacyNotice(page).count(), 0);
  await modal.getByRole("button", { name: "나중에", exact: true }).click();
  await modal.waitFor({ state: "detached" });
  await bridge(page, "setAppearanceMode", "dark");
  assert.equal((await bridge(page, "snapshot")).appearanceMode, "dark");
  return { ...fixture, parent, nested, document, spaced };
}

async function verifyAppearance(app, page, restarted) {
  // Playwright applies a default color-scheme emulation in a new browser context.
  // Clear it before observing the installed window's actual native theme.
  await page.emulateMedia({ colorScheme: null });
  const native = () => app.evaluate(({ nativeTheme }) => ({
    mode: nativeTheme.themeSource,
    dark: nativeTheme.shouldUseDarkColors,
  }));
  const checkEffective = async (mode) => {
    const appearance = await native();
    assert.equal(appearance.mode, mode);
    const dark = mode === "system" ? appearance.dark : mode === "dark";
    await page.waitForFunction(expected => matchMedia("(prefers-color-scheme: dark)").matches === expected, dark);
  };
  await checkEffective("dark");

  await page.locator(".topbar-actions").getByRole("button", { name: "설정", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "설정", exact: true });
  const selector = settings.getByRole("group", { name: "화면 테마", exact: true });
  const option = (name) => selector.getByRole("radio", { name, exact: true });
  assert(await option("다크").isChecked());
  if (!restarted) {
    const palette = () => settings.evaluate(dialog => ({
      surface: getComputedStyle(dialog).backgroundColor,
      text: getComputedStyle(dialog).color,
    }));
    const select = async (label, mode) => {
      const radio = option(label);
      await radio.click();
      await radio.and(page.locator(":checked:enabled")).waitFor();
      assert.equal((await bridge(page, "snapshot")).appearanceMode, mode);
      await checkEffective(mode);
      return palette();
    };
    const light = await select("라이트", "light");
    const dark = await select("다크", "dark");
    assert.notEqual(light.surface, dark.surface, "The settings surface should use the selected palette");
    assert.notEqual(light.text, dark.text, "The settings text should use the selected palette");
    await select("시스템 설정 따르기", "system");
    await select("다크", "dark");
  }
  await settings.getByRole("button", { name: "닫기", exact: true }).click();
  await settings.waitFor({ state: "hidden" });
  console.log(restarted
    ? "[mac-smoke] passed persisted dark theme after installed app restart"
    : "[mac-smoke] passed installed light, dark and system appearance switches");
}

async function verifyMigrated(page, fixture, app, restarted, releases) {
  await verifyExistingRecords(page, fixture);
  const snapshot = await bridge(page, "snapshot");
  const document = snapshot.documents.find(item => item.id === fixture.document.id);
  assert.equal(document?.hash, fixture.document.hash);
  assert.equal(document.folderId, fixture.nested.id);
  assert(snapshot.folders.some(it => it.id === fixture.nested.id && it.parentId === fixture.parent.id));
  assert(snapshot.favorites.documents.includes(document.id));
  assert(snapshot.jobs.every(job => job.documentId !== document.id || job.step !== "analyze"));
  await verifyReleaseNotice(app, page, releases, { restarted });
  await verifyManualRelease(app, page, releases);
  const cached = await waitForOcr(page, document);
  assert.deepEqual(cached.map(hit => [hit.source, hit.target?.page]), [["ocr", 2]]);
  const spaced = snapshot.documents.find(item => item.id === fixture.spaced.id);
  assert.equal(spaced?.hash, fixture.spaced.hash);
  assert.equal(spaced.folderId, fixture.nested.id);
  await waitForBridgeState("Migrated spacing search is indexed", 45000, async () =>
    (await bridge(page, "searchLibraryDocuments", spacingQuery)).spacing.includes(spaced.id));
  if (!restarted) {
    await verifySearchTarget(page, document, "소방", "ocr", 2);
    await verifySearchTarget(page, spaced, spacingQuery, "original", 2, true);
  }
  await verifyAppearance(app, page, restarted);
  console.log("[mac-smoke] passed nested 1.3.7 migration, preserved OCR indexing and original spacing highlight");
}

async function verifyMonthlyCalendar(page) {
  const series = await bridge(page, "calendarSave", {
    title: "매월 말일 설치 검증",
    notes: "",
    date: "2028-01-31",
    endDate: "2028-02-02",
    time: "09:30",
    endTime: "16:00",
    repeat: "monthly",
    documentId: null,
    reminderEnabled: false,
    reminderDaysBefore: 0,
    reminderTime: null,
  });
  assert.deepEqual(series.documentIds, []);
  const calendar = await bridge(page, "calendarView", { start: "2028-02-03", end: "2028-03-31" });
  assert.deepEqual(calendar.events.filter(event => event.id === series.id).map(event => [event.date, event.endDate, event.time, event.endTime]), [
    ["2028-02-29", "2028-03-02", "09:30", "16:00"],
    ["2028-03-31", "2028-04-02", "09:30", "16:00"],
  ]);
  assert.equal((await bridge(page, "calendarEvent", series.id)).date, "2028-01-31");
  await bridge(page, "calendarDelete", { id: series.id, revision: series.revision });
  const afterDelete = await bridge(page, "calendarView", { start: "2028-02-03", end: "2028-03-31" });
  assert(!afterDelete.events.some(event => event.id === series.id));
  console.log("[mac-smoke] passed standalone monthly calendar creation, month-end and deletion");
}

async function verifyLedgerAmountDisplay(page) {
  const entries = await bridge(page, "ledgerRows", "maintenance-contracts", 0);
  const record = entries.rows.find(row => row.documentName.startsWith("유지보수계약서_LongMaintenance"));
  assert(record, "The installed ledger fixture must be available");
  const amount = "-9007199254740993.20";
  const formatted = "-9,007,199,254,740,993.20";
  await bridge(page, "ledgerSaveEntry", {
    rowId: record.id, columnId: "amount", revision: record.revision,
    change: { mode: "confirmed", value: amount },
  });
  assert.equal((await bridge(page, "ledgerRow", record.id)).entries.amount.value, amount);
  const ledgerButton = page.getByRole("button", { name: "업무대장", exact: true });
  if (!await ledgerButton.isVisible()) await page.getByRole("button", { name: "업무 도구", exact: true }).click();
  await ledgerButton.click();
  const ledger = page.getByRole("dialog", { name: "업무대장", exact: true });
  const documentButton = ledger.getByRole("button", { name: record.documentName, exact: true });
  const tableRow = documentButton.locator("xpath=ancestor::tr");
  await tableRow.getByRole("cell").filter({ hasText: formatted }).waitFor({ state: "visible" });
  await documentButton.click();
  const details = ledger.locator(".ledger-cell").filter({ hasText: "계약 금액" });
  const editor = details.getByRole("textbox", { name: "값 입력", exact: true });
  assert.equal(await editor.inputValue(), amount);
  await details.getByText("확정값 · " + formatted, { exact: true }).waitFor({ state: "visible" });
  await editor.fill("12000000.40");
  await details.getByText("표시 미리보기 · 12,000,000.40", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await editor.inputValue(), "12000000.40");
  assert.equal((await bridge(page, "ledgerRow", record.id)).entries.amount.value, amount);
  await ledger.getByRole("button", { name: "닫기", exact: true }).click();
  await ledger.waitFor({ state: "hidden" });
  console.log("[mac-smoke] passed exact ledger amount display, raw editing and preview");
}

async function verifyLibraryControls(app, page, mixed) {
  const button = (scope, name) => scope.getByRole("button", { name, exact: typeof name === "string" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  const reloadLibrary = async () => {
    await page.reload({ waitUntil: "domcontentloaded" });
    const menu = button(page, "문서함 메뉴 열기");
    if (await menu.isVisible()) await menu.click();
    await page.getByRole("navigation", { name: "문서함", exact: true }).waitFor({ state: "visible" });
    await showLibrary(page);
  };
  await setReleaseCase(app, "current");
  const projectName = "검증 보고서와 운영 인수인계를 위한 길고 상세한 프로젝트 이름";
  await bridge(page, "saveProject", { name: projectName, description: "합성 프로젝트 설명", color: "green" });
  await reloadLibrary();
  const projectRow = page.locator(".project-navigation .library-sidebar-row").filter({ hasText: projectName });
  const project = projectRow.locator(".nav-item");
  await project.hover();
  assert.equal(await project.getAttribute("title"), projectName);
  const geometry = await project.evaluate(element => {
    const dot = element.querySelector(".project-color");
    const name = element.querySelector(".project-name");
    const { width, height } = dot.getBoundingClientRect();
    return { width, height, round: getComputedStyle(dot).borderRadius === "50%", truncated: name.scrollWidth > name.clientWidth };
  });
  assert.deepEqual(geometry, { width: 8, height: 8, round: true, truncated: true });
  await button(projectRow, projectName + " 프로젝트 편집").waitFor();
  await project.click();
  await page.waitForFunction(name => [...document.querySelectorAll(".project-navigation .nav-item.active")]
    .some(item => item.getAttribute("title") === name), projectName);
  console.log("[mac-smoke] passed project name tooltip and round color marker");

  const parent = "라이브러리 선택 검증";
  await bridge(page, "createFolder", null, parent, "");
  const { folders } = await bridge(page, "snapshot");
  const parentId = folders.find(folder => folder.name === parent).id;
  for (const name of ["하위 기준", "하위 이웃"]) await bridge(page, "createFolder", parentId, name, "");
  await reloadLibrary();
  await button(page, "보관함 최상위 폴더 열기").click();
  const foldersView = page.locator('.folder-grid[aria-label="하위 폴더"]');
  await button(foldersView, parent + " 폴더 열기").click();
  const child = name => foldersView.locator("article").filter({ has: button(page, name + " 폴더 열기") });
  const first = child("하위 기준");
  const second = child("하위 이웃");
  await button(page, "목록 보기").click();
  await first.waitFor();
  await second.waitFor();
  await page.waitForFunction(() => document.querySelector(".folder-list"));
  const [listOne, listTwo] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  assert(listOne && listTwo && listOne.x === listTwo.x && listOne.width === listTwo.width &&
    listOne.y + listOne.height <= listTwo.y, "Folder list must show one row per child");
  await button(page, "카드 보기").click();
  await page.waitForFunction(() => document.querySelector(".folder-grid:not(.folder-list)"));
  const [cardOne, cardTwo] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  assert(cardOne && cardTwo && cardOne.x !== cardTwo.x && cardOne.y === cardTwo.y,
    "Folder cards must use separate columns at the verification width");
  await button(page, "목록 보기").click();
  console.log("[mac-smoke] passed installed folder list and card switching");

  await showLibrary(page);
  const ledgerButton = button(page, "업무대장");
  if (!await ledgerButton.isVisible()) await button(page, "업무 도구").click();
  await ledgerButton.click();
  const ledger = page.getByRole("dialog", { name: "업무대장", exact: true });
  const trigger = ledger.getByRole("combobox", { name: "보관함 문서", exact: true });
  await trigger.click();
  const picker = ledger.getByRole("dialog", { name: "보관함 문서 선택", exact: true });
  const search = picker.getByRole("combobox", { name: "보관함 문서 검색", exact: true });
  const option = picker.getByRole("option", { name: mixed.relativePath, exact: true });
  await search.and(page.locator(":focus")).waitFor();
  await search.fill(mixed.name);
  await option.waitFor();
  const keyword = "NATIVE CONTROL";
  assert(!mixed.relativePath.includes(keyword));
  await search.fill(keyword);
  await option.waitFor();
  await search.press("ArrowDown");
  await search.press("Enter");
  await picker.waitFor({ state: "hidden" });
  await trigger.getByText(mixed.relativePath, { exact: true }).waitFor();
  await button(ledger, "닫기").click();
  await ledger.waitFor({ state: "hidden" });

  await button(page.locator(".sidebar-folders-heading"), "새 폴더").click();
  const create = page.getByRole("dialog", { name: "새 폴더 만들기", exact: true });
  const parentTrigger = button(create, /^상위 폴더(?:\s|$)/);
  await parentTrigger.click();
  const folderSearch = create.getByRole("combobox", { name: "폴더 검색", exact: true });
  await folderSearch.and(page.locator(":focus")).waitFor();
  await folderSearch.fill("검증 / 하위 기");
  const pathLabel = parent + " / 하위 기준";
  await create.getByRole("option", { name: pathLabel, exact: true }).click();
  await parentTrigger.getByText(pathLabel, { exact: true }).waitFor();
  await button(create, "닫기").click();
  await create.waitFor({ state: "hidden" });
  await showLibrary(page);
  console.log("[mac-smoke] passed document filename and indexed body search and folder path search");
}

async function verifyPickerRefresh(app, page, match, other, revisionDocument) {
  const nativeWindow = await app.browserWindow(page);
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const query = "회귀검증흑요석";
  await app.evaluate(({ ipcMain }, { query, id }) => {
    const originalHandler = ipcMain._invokeHandlers.get("docvia:searchLibraryDocuments");
    if (!originalHandler) throw new Error("Search IPC handler is unavailable");
    globalThis.__macOriginalSearchHandler = originalHandler;
    const channel = "docvia:searchLibraryDocuments";
    const gate = { hold: false, exact: [id], spacing: [], pending: [] };
    globalThis.__macPickerSearchGate = gate;
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (event, term) => {
      if (term !== query) return originalHandler(event, term);
      if (gate.hold) return new Promise(resolve => gate.pending.push(resolve));
      return { ok: true, value: { exact: gate.exact, spacing: gate.spacing } };
    });
  }, { query, id: match.id });
  try {
    const tools = button(page, "업무 도구");
    if (await tools.getAttribute("aria-expanded") === "false") await tools.click();
    await button(page, "업무대장").click();
    const ledger = page.getByRole("dialog", { name: "업무대장", exact: true });
    const trigger = ledger.getByRole("combobox", { name: "보관함 문서", exact: true });
    const picker = ledger.getByRole("dialog", { name: "보관함 문서 선택", exact: true });
    const search = picker.getByRole("combobox", { name: "보관함 문서 검색", exact: true });
    const matchOption = picker.getByRole("option", { name: match.relativePath, exact: true });
    const setReply = async (exact, spacing = []) => app.evaluate((_, { exact, spacing }) => {
      const gate = globalThis.__macPickerSearchGate;
      gate.hold = false;
      gate.exact = exact;
      gate.spacing = spacing;
      for (const resolve of gate.pending.splice(0)) resolve({ ok: true, value: { exact, spacing } });
    }, { exact, spacing });
    const highlight = async () => {
      await setReply([match.id]);
      await trigger.click();
      await search.and(page.locator(":focus")).waitFor();
      await search.fill(query);
      await matchOption.waitFor();
      await search.press("ArrowDown");
      assert.equal(await matchOption.getAttribute("aria-selected"), "true");
    };
    const refresh = async (i) => {
      await app.evaluate(() => { globalThis.__macPickerSearchGate.hold = true; });
      await bridge(page, i % 2 === 0 ? "restoreDocuments" : "trashDocuments", [revisionDocument.id]);
      await nativeWindow.evaluate(browser => { browser.webContents.send("docvia:vault-changed"); });
      await picker.getByText("본문 검색 중…", { exact: true }).waitFor();
    };

    await highlight();
    await refresh(1);
    assert.equal(await matchOption.getAttribute("aria-selected"), "true");
    await setReply([other.id], [match.id]);
    await picker.getByText("문서 2개", { exact: true }).waitFor();
    assert.equal(await picker.getByRole("option").nth(1).getAttribute("aria-label"), match.relativePath);
    assert.equal(await matchOption.getAttribute("aria-selected"), "true");
    await search.press("Enter");
    await picker.waitFor({ state: "hidden" });
    await trigger.getByText(match.relativePath, { exact: true }).waitFor();

    await highlight();
    await refresh(2);
    await search.press("Enter");
    assert(await picker.isVisible(), "A body-only selection must await the refreshed result");
    await setReply([match.id]);
    await picker.waitFor({ state: "hidden" });
    await trigger.getByText(match.relativePath, { exact: true }).waitFor();

    await highlight();
    await refresh(3);
    await search.press("Enter");
    await setReply([other.id]);
    await matchOption.waitFor({ state: "hidden" });
    const otherOption = picker.getByRole("option", { name: other.relativePath, exact: true });
    await otherOption.waitFor();
    assert.equal(await otherOption.getAttribute("aria-selected"), "false");
    await search.press("Enter");
    assert(await picker.isVisible(), "A removed result must not select its replacement");
    await search.press("Escape");
    await picker.waitFor({ state: "hidden" });
    await trigger.getByText(match.relativePath, { exact: true }).waitFor();
    await button(ledger, "닫기").click();
    console.log("[mac-smoke] passed indexed picker keyboard selection through search refresh");
  } finally {
    await app.evaluate(({ ipcMain }) => {
      const channel = "docvia:searchLibraryDocuments";
      const originalHandler = globalThis.__macOriginalSearchHandler;
      const gate = globalThis.__macPickerSearchGate;
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel, originalHandler);
      for (const resolve of gate.pending.splice(0)) {
        resolve({ ok: true, value: { exact: gate.exact, spacing: gate.spacing } });
      }
      delete globalThis.__macOriginalSearchHandler;
      delete globalThis.__macPickerSearchGate;
    });
  }
}

async function openLibraryNavigation(page) {
  const navigation = page.getByRole("navigation", { name: "문서함", exact: true });
  const menu = page.getByRole("button", { name: "문서함 메뉴 열기", exact: true });
  await navigation.or(menu).and(page.locator(":visible")).first().waitFor();
  if (!await navigation.isVisible() && await menu.isVisible()) await menu.click();
  await navigation.waitFor();
}

async function verifySearchTabPadding(page, fixture, control) {
  await page.reload({ waitUntil: "domcontentloaded" });
  const detail = page.locator("#docvia-details");
  const tabs = detail.getByRole("tablist", { name: "문서 상세 탭" });
  const panel = detail.getByRole("tabpanel").and(page.locator(`[data-document-id="${fixture.id}"]`));
  const { height, deviceScaleFactor } = await page.evaluate(() => ({
    height: innerHeight,
    deviceScaleFactor: devicePixelRatio,
  }));
  const session = await page.context().newCDPSession(page);
  const labels = ["요약", "검수", "정보", "검색 결과"];
  try {
    for (const width of [1440, 1250]) {
      await session.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
      await page.waitForFunction(width => innerWidth === width, width, { timeout: 5000 });
      if (width === 1440) {
        await openLibraryNavigation(page);
        await showLibrary(page);
        await row(page, control).waitFor();
        await searchBox(page).fill(fixture.name);
      }
      await row(page, control).waitFor({ state: "hidden" });
      await row(page, fixture).waitFor();
      await page.getByText("문서 본문을 검색하는 중입니다.", { exact: true }).waitFor({ state: "hidden" });
      assert.equal(await searchBox(page).inputValue(), fixture.name);
      if (!await panel.isVisible()) await row(page, fixture).locator(".file-name strong").click();
      await panel.waitFor();
      await tabs.waitFor();
      for (const label of labels) {
        const selected = tabs.getByRole("tab", { name: label, exact: true });
        await selected.click();
        assert.equal(await selected.getAttribute("aria-selected"), "true");
        const { actualWidth, bounds } = await tabs.evaluate(list => ({
          actualWidth: innerWidth,
          bounds: [...list.querySelectorAll('[role="tab"]')].map(button => {
            const box = button.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(button);
            const text = range.getBoundingClientRect();
            const style = getComputedStyle(button);
            return {
              label: button.textContent.trim(),
              y: box.top,
              left: text.left - box.left,
              right: box.right - text.right,
              font: [style.fontFamily, style.fontSize, style.letterSpacing],
              overflow: button.scrollWidth > button.clientWidth,
            };
          }),
        }));
        const context = JSON.stringify({ width, actualWidth, selected: label, bounds });
        assert.equal(actualWidth, width, context);
        assert.deepEqual(bounds.map(tab => tab.label), labels, context);
        for (const tab of bounds) {
          assert.deepEqual(tab.font, bounds[0].font, context);
          assert(Math.abs(tab.y - bounds[0].y) < 1, context);
          assert(!tab.overflow && tab.left >= 7 && tab.right >= 7, context);
          assert(Math.abs(tab.left - tab.right) < 2, context);
          assert(Math.abs(tab.left - bounds[0].left) < 2 && Math.abs(tab.right - bounds[0].right) < 2, context);
        }
        console.log("[mac-smoke] installed tab padding", context);
      }
    }
  } finally {
    try {
      await session.send("Emulation.clearDeviceMetricsOverride");
    } finally {
      await session.detach();
    }
  }
  console.log("[mac-smoke] passed balanced padding for four installed search tabs");
}

async function verifySearchDetails(page, first, second, control) {
  const keyword = "겨울 창고";
  await page.reload({ waitUntil: "domcontentloaded" });
  await openLibraryNavigation(page);
  await showLibrary(page);
  const detail = page.locator("#docvia-details");
  const tabs = detail.getByRole("tablist", { name: "문서 상세 탭" });
  const tab = name => tabs.getByRole("tab", { name, exact: true });
  const summary = tab("요약");
  const results = tab("검색 결과");
  const panel = detail.getByRole("tabpanel");
  const panelFor = document => panel.and(page.locator(`[data-document-id="${document.id}"]`));
  const hits = detail.getByRole("region", { name: "문서 내 검색 결과" });
  const select = async document => {
    await row(page, document).locator(".file-name strong").click();
    await panelFor(document).waitFor();
  };
  const selectSummary = async document => {
    await panelFor(document).waitFor();
    await summary.waitFor();
    assert.equal(await summary.getAttribute("aria-selected"), "true");
    assert.equal(await hits.count(), 0);
  };
  const searchBoth = async () => {
    await waitForBridgeState("Both OCR search fixtures are indexed and the control is excluded", 20000, async () => {
      const matches = await bridge(page, "searchLibraryDocuments", keyword);
      const matchingIds = [...matches.exact, ...matches.spacing];
      return matchingIds.includes(first.id) && matchingIds.includes(second.id) && !matchingIds.includes(control.id);
    });
    // Start from the unfiltered list, then confirm the body search has settled
    // before choosing either OCR-only match.
    await row(page, control).waitFor();
    await searchBox(page).fill(keyword);
    await row(page, control).waitFor({ state: "hidden" });
    await row(page, first).waitFor();
    await row(page, second).waitFor();
    await page.getByText("문서 본문을 검색하는 중입니다.", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(await searchBox(page).inputValue(), keyword);
  };

  await searchBoth();
  await select(first);
  await selectSummary(first);
  await results.waitFor();
  assert.deepEqual(await tabs.getByRole("tab").allTextContents(), ["요약", "검수", "정보", "검색 결과"]);
  await summary.press("End");
  await hits.locator("mark").first().waitFor();
  assert.equal(await results.getAttribute("aria-selected"), "true");

  await select(second);
  assert.equal(await results.getAttribute("aria-selected"), "true");
  await hits.getByRole("button", { name: "PDF 2페이지 열기", exact: true }).click();
  await page.getByRole("img", { name: "PDF 원본 페이지 2", exact: true }).waitFor();
  await page.getByTestId("pdf-search-region").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "내 문서로", exact: true }).click();
  await panelFor(second).waitFor();
  await hits.getByRole("button", { name: "PDF 2페이지 열기", exact: true }).waitFor();

  await page.getByRole("button", { name: "검색 지우기", exact: true }).click();
  await results.waitFor({ state: "hidden" });
  await selectSummary(second);
  await searchBoth();
  if (!await panelFor(second).isVisible()) await select(second);
  await results.waitFor();
  await selectSummary(second);
  await searchBox(page).clear();
  console.log("[mac-smoke] passed summary default, search tab retention and PDF page overlay");
}

async function verifyFolderCountsAndFields(app, page, directDocument, nestedDocument) {
  const parentName = "문서 수 검증 상위";
  const childName = "문서 수 검증 하위";
  const emptyName = "문서 수 검증 빈 폴더";
  const findFolder = async name => (await bridge(page, "snapshot")).folders.find(folder => folder.name === name);
  await bridge(page, "createFolder", null, parentName, "");
  await bridge(page, "createFolder", null, emptyName, "");
  const parent = await findFolder(parentName);
  const empty = await findFolder(emptyName);
  await bridge(page, "createFolder", parent.id, childName, "");
  const child = await findFolder(childName);
  await bridge(page, "moveDocuments", [directDocument.id], parent.id);
  await bridge(page, "moveDocuments", [nestedDocument.id], child.id);
  await page.reload({ waitUntil: "domcontentloaded" });
  await openLibraryNavigation(page);
  const tree = page.locator(".folder-tree");
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const count = (name, total) => button(tree, name).locator(".folder-doc-count")
    .filter({ hasText: new RegExp("^" + total + "$") }).waitFor();

  await count(parentName, 2);
  await count(childName, 1);
  await count(emptyName, 0);
  const root = button(page, "보관함 최상위 폴더 열기").locator(".folder-doc-count");
  await root.waitFor();
  const total = Number(await root.textContent());
  assert(total >= 2, "Root count must include documents in nested folders");

  const browser = await app.browserWindow(page);
  const refresh = () => browser.evaluate(window => window.webContents.send("docvia:vault-changed"));
  await bridge(page, "moveDocuments", [nestedDocument.id], empty.id);
  await refresh();
  await count(parentName, 1);
  await count(childName, 0);
  await count(emptyName, 1);
  await bridge(page, "trashDocuments", [nestedDocument.id]);
  await refresh();
  await count(emptyName, 0);
  await root.filter({ hasText: new RegExp("^" + (total - 1) + "$") }).waitFor();
  await bridge(page, "restoreDocuments", [nestedDocument.id]);
  await refresh();
  await count(emptyName, 1);
  await root.filter({ hasText: new RegExp("^" + total + "$") }).waitFor();

  const checkFields = async dialog => {
    await dialog.locator(".folder-form-fields").waitFor();
    const fields = await dialog.locator(".folder-form-fields").evaluate(group =>
      [...group.children].map(field => {
        const caption = field.querySelector(":scope > label, :scope > span") ?? field.firstChild;
        const control = field.querySelector("input, textarea, .docbogi-select-control");
        const range = document.createRange();
        range.selectNodeContents(caption);
        const label = range.getBoundingClientRect();
        const box = control.getBoundingClientRect();
        return { captionTop: label.top, gap: box.top - label.bottom, bottom: box.bottom, height: box.height };
      }));
    assert.equal(fields.length, 3);
    assert(fields[1].height >= 36 && Math.abs(fields[0].height - fields[1].height) <= 2, JSON.stringify(fields));
    assert(fields.every(field => field.gap >= 3 && field.gap <= 12), JSON.stringify(fields));
    const gaps = fields.slice(1).map((field, index) => field.captionTop - fields[index].bottom);
    assert(gaps.every(gap => gap >= 12 && gap <= 24) && Math.abs(gaps[0] - gaps[1]) <= 3, JSON.stringify(fields));
  };
  await button(page.locator(".sidebar-folders-heading"), "새 폴더").click();
  const create = page.getByRole("dialog", { name: "새 폴더 만들기", exact: true });
  await checkFields(create);
  await create.locator(".folder-form-fields .docbogi-select-control").click({ position: { x: 8, y: 2 } });
  const folderSearch = create.getByRole("combobox", { name: "폴더 검색", exact: true });
  await folderSearch.waitFor();
  await page.keyboard.press("Escape");
  await folderSearch.waitFor({ state: "hidden" });
  await button(create, "취소").click();
  await create.waitFor({ state: "hidden" });
  await button(tree, parentName + " 폴더 설정").click();
  const settings = page.getByRole("dialog", { name: "폴더 설정", exact: true });
  await checkFields(settings);
  const description = await settings.getByRole("textbox", { name: /폴더 설명/ }).boundingBox();
  const placement = await settings.locator(".folder-position-controls").boundingBox();
  assert(description && placement && placement.y - description.y - description.height >= 12);
  await button(settings, "취소").click();
  await settings.waitFor({ state: "hidden" });
  console.log("[mac-smoke] passed descendant folder counts and folder form spacing");
}

async function verifySheetJsTemplate(app, page, scenario) {
  const input = path.join(scenario, "sheetjs-inert-binary-default.xlsx");
  const fixture = path.join(__dirname, "fixtures-1310", "sheetjs-inert-binary-default.xlsx");
  const bytes = await fs.readFile(fixture);
  assert.equal(createHash("sha256").update(bytes).digest("hex"),
    "5a05592139f9e26a1768d75f513cdc34fddd47f00e4fcfdfea2e77e5f5176c72");
  await fs.writeFile(input, bytes);
  const [document] = await importDocuments(app, page, [input]);
  const workbook = await bridge(page, "workbenchLoad", document.id);
  assert(workbook.canSaveCopy && workbook.paragraphs.some(item => item.editable && item.text === "계약 금액"));
  await bridge(page, "workbenchCloseDocument", document.id);

  const template = await bridge(page, "ledgerTemplateImport");
  const sheet = template.sheets.find(item => item.name === "업무대장");
  assert(sheet);
  const header = await bridge(page, "ledgerTemplateInspect", { templateId: template.id, sheetId: sheet.id, headerRow: 1 });
  assert.equal(header.headers.find(item => item.address === "B1").label, "계약 금액");
  assert.deepEqual(await fs.readFile(input), bytes);
  console.log("[mac-smoke] passed SheetJS XLSX workbench editing and ledger template registration");
}

async function verifyFresh(app, page, scenario, releases) {
  const { release, verifyTabPadding = releases.targetBuildNumber === 2, verifyNewFeatures } = releases;
  assert.equal((await bridge(page, "snapshot")).appearanceMode, "system");
  await waitForBridgeState("fresh install official check", 12000, async () => (await releaseUsage(app)).requests.length === 1);
  assert.equal(await noticeDialog(page).count(), 0);
  await verifyExistingFresh(app, page, scenario, verifyRepackPdfAnnotations);
  await verifySheetJsTemplate(app, page, scenario);
  await verifyLedgerAmountDisplay(page);
  await verifyMonthlyCalendar(page);

  const calendar = await openCalendar(page);
  const addEvent = calendar.getByRole("button", { name: "일정 추가", exact: true });
  await addEvent.click();
  const editor = page.getByRole("dialog", { name: "일정 추가", exact: true });
  await editor.getByLabel("제목", { exact: true }).fill("입력을 보호하는 새 버전 알림 검증");
  await setReleaseCase(app, "default");
  assert.deepEqual(await bridge(page, "officialReleaseCheck"), { state: "available", release });
  assert.equal(await noticeDialog(page).count(), 0);
  assert.equal(await editor.getByLabel("제목", { exact: true }).inputValue(), "입력을 보호하는 새 버전 알림 검증");
  await editor.getByRole("button", { name: "닫기", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  await verifyReleaseNotice(app, page, releases, { fresh: true });
  console.log("[mac-smoke] passed modal deferral behind calendar editor and title close on the calendar surface");

  await showLibrary(page);
  await verifyManualRelease(app, page, releases);
  const { vault } = await bridge(page, "snapshot");
  const added = path.join(vault.root, "외부", "추가");
  await fs.mkdir(added, { recursive: true });
  const names = ["mixed.pdf", "scan.pdf", "hidden.pdf", "rotate.pdf"];
  for (const file of names) await fs.copyFile(path.join(fixtures, file), path.join(added, file));
  names.push(path.basename(spacedFixture));
  await fs.copyFile(spacedFixture, path.join(added, path.basename(spacedFixture)));
  await waitForBridgeState("Watched PDFs are registered", 25000, async () => {
    const snapshot = await bridge(page, "snapshot");
    return names.every(name => snapshot.documents.some(document => document.name === name));
  });
  const current = await bridge(page, "snapshot");
  const doc = name => current.documents.find(document => document.name === name);
  const mixed = doc("mixed.pdf");
  await verifySearchTarget(page, mixed, "NATIVE CONTROL", "original", 2);
  await verifySearchTarget(page, mixed, "소방", "ocr", 2);
  await verifySearchTarget(page, doc(path.basename(spacedFixture)), spacingQuery, "original", 2, true);
  assert.deepEqual((await waitForOcr(page, doc("scan.pdf"), "겨울 창고")).map(hit => hit.target?.page), [2, 3]);
  assert.deepEqual((await waitForOcr(page, doc("hidden.pdf"), "MANGO")).map(hit => [hit.source, hit.target?.page]), [["original", 1], ["ocr", 2]]);
  assert((await waitForOcr(page, doc("rotate.pdf"), "겨울 창고")).some(hit => hit.target?.region));

  await verifyLibraryControls(app, page, mixed);
  await bridge(page, "setFavorite", "document", mixed.id, true);
  const refiled = path.join(vault.root, "moved.pdf");
  await fs.rename(path.join(added, mixed.name), refiled);
  await searchBox(page).fill("소방");
  await row(page, mixed).getByText("moved.pdf", { exact: true }).waitFor();
  assert((await bridge(page, "snapshot")).favorites.documents.includes(mixed.id));

  const exported = path.join(scenario, "moved-out.pdf");
  await fs.rename(refiled, exported);
  await waitForBridgeState("Removed PDF no longer matches OCR search", 20000, async () =>
    (await bridge(page, "searchDocuments", "소방")).length === 0);
  await row(page, mixed).waitFor({ state: "detached" });
  assert.deepEqual(await bridge(page, "searchDocuments", "소방"), []);
  assert.deepEqual(await fs.readFile(exported), await fs.readFile(path.join(fixtures, "mixed.pdf")));
  assert((await bridge(page, "snapshot")).documents.find(it => it.id === mixed.id)?.externalMissing);
  await searchBox(page).clear();
  const traffic = await app.evaluate(() => global.__mac140Offline.blocked);
  assert.deepEqual(traffic, []);
  console.log("[mac-smoke] passed offline Korean OCR, original spacing highlight, page overlays, and live managed vault changes");
  await verifyPickerRefresh(app, page, doc("scan.pdf"), doc("rotate.pdf"), doc("hidden.pdf"));
  await verifySearchDetails(page, doc("rotate.pdf"), doc("scan.pdf"), doc(path.basename(spacedFixture)));
  await verifyFolderCountsAndFields(app, page, doc("scan.pdf"), doc("rotate.pdf"));
  if (verifyTabPadding) await verifySearchTabPadding(page, doc("scan.pdf"), doc(path.basename(spacedFixture)));
  await verifyNewFeatures?.(app, page, scenario);
}

function verifyRelease(config) {
  const releases = releaseFixture(config);
  runVerification({
    baseVersion: releases.baseVersion,
    targetVersion: releases.targetVersion,
    configureApplication: (app, options) => configureApplication(app, options, releases),
    seedBaseline: (app, page, scratch, scenario) => seedBaseline(app, page, scratch, scenario, releases),
    verifyMigrated: (page, fixture, app, restarted) => verifyMigrated(page, fixture, app, restarted, releases),
    verifyFresh: (app, page, scenario) => verifyFresh(app, page, scenario, releases),
    openCalendar, verifyCalendarEditor, exerciseTimeout: 150000, watchdogMs: 540000,
  });
}

module.exports = { verifyRelease };

if (require.main === module) {
  verifyRelease({
    baseVersion: "1.3.11",
    baseBuildNumber: 1,
    targetVersion: "1.4.0",
    targetBuildNumber: process.env.DOCBOGI_MAC_RELEASE_DRAFT_TAG === "v1.4.0-repack-staging" ? 2 : 1,
    announcementVersion: "1.4.1",
    summary: "새 버전 알림에서 공식 릴리스 노트의 변경 내용을 바로 읽을 수 있습니다.",
  });
}
