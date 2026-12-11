const { verifyRelease } = require("./verify_macos_release_140.cjs");

verifyRelease({
  baseVersion: "1.4.0",
  baseBuildNumber: 2,
  targetVersion: "1.4.1",
  targetBuildNumber: 1,
  announcementVersion: "1.4.2",
  summary: "새 버전 알림에서 공식 릴리스 노트의 변경 내용을 바로 읽을 수 있습니다.",
  targetSummary: "문서 작업실에서 저장된 대화의 PDF 인용을 열면 원본의 해당 페이지로 이동합니다. 인용 위치를 정확히 확인할 수 있으면 해당 구간에 테두리를 표시하고 그 위치로 스크롤합니다. 위치를 확인하기 어려우면 추출 본문에서 인용을 강조합니다.",
  verifySameVersionRebuild: true,
  verifyTabPadding: true,
});
