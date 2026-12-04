import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";

const example = {
  filename: "해안 안전 점검 보고서.pdf",
  page: 2,
  title: "야간 현장 점검",
  text: "야간 현장 점검에는 등대 점등 상태와 안내 표지의 시인성을 확인합니다.",
};
function Highlight({ text, query }: { text: string; query: string }) {
  const index = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
  if (!query || index === -1) return text;
  return <>{text.slice(0, index)}<mark>{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>;
}

function SearchDemo() {
  const [value, setValue] = useState("등대");
  const [query, setQuery] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const source = useRef<HTMLDivElement>(null);
  const matches = Boolean(query && example.text.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOpened(false);
    setQuery(value.trim());
  };
  useEffect(() => {
    const entry = document.querySelector("[data-hero-example]");
    const showExample = () => {
      setValue("등대");
      setQuery("등대");
      setOpened(true);
    };
    entry?.addEventListener("click", showExample);
    return () => entry?.removeEventListener("click", showExample);
  }, []);
  useEffect(() => {
    if (opened) source.current?.focus({ preventScroll: true });
  }, [opened]);
  return <>
    <div className="demo-top"><span>문서 내 검색</span><small>예시 문서 체험</small></div>
    <div className="demo-workspace">
      <form className="demo-controls" onSubmit={submit} role="search" aria-label="예시 문서 본문 검색">
        <label><span className="sr-only">검색어</span><input type="search" placeholder="예: 등대" value={value} onChange={(event) => setValue(event.target.value)} maxLength={80} /></label>
        <button type="submit" className="button primary">검색</button>
      </form>
      <p className="demo-state" role="status">{query === null ? "예시 검색어가 입력되어 있습니다." : !query ? "검색어를 입력하세요." : matches ? "예시 검색 결과 1건" : "예시 문서에 일치하는 본문이 없습니다."}</p>
      <div className="demo-layers">
        <div className="demo-results" aria-label="일치하는 문서">
          {matches && query ? <button className="demo-result" type="button" aria-controls="sample-origin" aria-pressed={opened}
            onClick={() => setOpened(true)}>
            <span className="pdf-label" aria-hidden="true">PDF</span>
            <span><strong>{example.filename}</strong><small>{example.page}쪽에서 일치</small></span>
          </button> : <p className="demo-placeholder">검색 결과</p>}
        </div>
        <div className="demo-source" id="sample-origin" ref={source} tabIndex={-1} aria-label="원문 미리보기">
          {opened && query ? <>
            <p>{example.page}쪽 원문 예시</p>
            <strong>{example.title}</strong>
            <p className="source-line"><Highlight text={example.text} query={query} /></p>
          </> : <><strong>원문 미리보기</strong><p>검색 결과를 선택하면 해당 페이지의 예시 문구가 여기에 표시됩니다.</p></>}
        </div>
      </div>
    </div>
  </>;
}

const films = [
  { id: "demo-main", name: "문서 검색과 업무 흐름" },
  { id: "demo-more", name: "분류·질문·인수인계" },
] as const;

function VideoSwitcher({ figures }: { figures: HTMLElement[] }) {
  const [active, setActive] = useState(() => window.location.hash === "#demo-more" || window.location.hash === "#demo-more-caption" ? 1 : 0);
  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash;
      if (hash === "#demo-more" || hash === "#demo-more-caption") setActive(1);
      if (hash === "#demo-main" || hash === "#demo-caption") setActive(0);
    };
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    figures[0]?.parentElement?.setAttribute("data-enhanced", "");
    figures.forEach((figure, index) => {
      const inactive = index !== active;
      if (inactive) figure.querySelector("video")?.pause();
      figure.toggleAttribute("data-film-inactive", inactive);
      figure.inert = inactive;
    });
  }, [active, figures]);
  return <div className="reel-tabs" role="group" aria-label="볼 영상 선택">
    {films.map((film, index) => <button type="button" key={film.id} aria-controls={film.id}
      aria-pressed={index === active} onClick={() => setActive(index)}>{film.name}</button>)}
  </div>;
}

const searchMount = document.getElementById("search-demo");
if (searchMount) createRoot(searchMount).render(<SearchDemo />);
const videoMount = document.getElementById("video-switch");
const figures = films.flatMap((film) => {
  const element = document.getElementById(film.id);
  return element ? [element] : [];
});
if (videoMount && figures.length === films.length) createRoot(videoMount).render(<VideoSwitcher figures={figures} />);
