import { useLayoutEffect, useRef } from "react";
import { Link, navigate } from "./nav";

interface Props {
  label: string;
  style: "site-tabs" | "sub-nav";
  active: string;
  items: Record<string,string>;
  path: (key: string) => string;
}

export function SectionNav({ label, style, active, items, path }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = bar.current!;
    const reveal = () => {
      const selected = node.querySelector<HTMLElement>("[aria-current]");
      if (selected && node.scrollWidth > node.clientWidth) {
        const previous = selected.previousElementSibling as HTMLElement | null;
        node.scrollLeft = previous && selected.offsetLeft + selected.offsetWidth - previous.offsetLeft <= node.clientWidth * .65
          ? previous.offsetLeft : selected.offsetLeft;
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    return () => observer.disconnect();
  },[active]);
  return <nav className="section-nav" aria-label={label}>
    <div ref={bar} className={style}>{Object.entries(items).map(([key,name]) =>
      <Link key={key} href={path(key)} aria-current={active === key ? "page" : undefined}>{name}</Link>)}</div>
    <div className="section-jump">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M4 7l6 6 6-6" />
      </svg>
      <select aria-label={"Jump to section · " + label} value={active} onChange={e => {
        navigate(path(e.target.value));
        window.scrollTo(0,0);
      }}>
        {Object.entries(items).map(([key,name]) => <option value={key} key={key}>{name}</option>)}
      </select>
    </div>
  </nav>;
}
