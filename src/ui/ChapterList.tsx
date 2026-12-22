import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { BookDetail } from '../shared/types';

type Props = {
  chapters: BookDetail['document']['chapters'];
  current: number;
  onSelect: (index: number) => void;
};

const rowHeight = 44;
const overscan = 6;

export function ChapterList({ chapters, current, onSelect }: Props) {
  const long = chapters.length > 200;
  const list = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');
  const [viewport, setViewport] = useState({ top: 0, height: 0 });
  const term = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!term || !long) return null;
    const indices: number[] = [];
    const number = /^\d+$/.test(term) ? Number(term) - 1 : -1;
    chapters.forEach((chapter, index) => {
      if (number === index) indices.unshift(index);
      else if (chapter.title.toLowerCase().includes(term)) indices.push(index);
    });
    return indices;
  }, [chapters, long, term]);

  useLayoutEffect(() => {
    const element = list.current;
    if (!long || !element) return;
    const update = () => setViewport({ top: element.scrollTop, height: element.clientHeight });
    element.scrollTop = term ? 0 : Math.max(0, (current + 0.5) * rowHeight - element.clientHeight / 2);
    update();
    const resize = new ResizeObserver(update);
    resize.observe(element);
    element.addEventListener('scroll', update);
    return () => { resize.disconnect(); element.removeEventListener('scroll', update); };
  }, [long, current, term]);

  const total = matches?.length ?? chapters.length;
  const start = long ? Math.max(0, Math.floor(viewport.top / rowHeight) - overscan) : 0;
  const end = long ? Math.min(total, Math.ceil((viewport.top + viewport.height) / rowHeight) + overscan) : total;
  const items = [];
  for (let row = start; row < end; row++) {
    const index = matches?.[row] ?? row, chapter = chapters[index];
    items.push(<button type="button" key={chapter.id || index} title={chapter.title}
      style={long ? { height: rowHeight } : undefined}
      className={index === current ? 'chapter-item selected' : 'chapter-item'}
      aria-current={index === current ? 'location' : undefined} onClick={() => onSelect(index)}>
      <span className="chapter-number">{String(index + 1).padStart(2, '0')}</span>
      <span>{chapter.title}</span>{index === current && <span className="current-dot" />}
    </button>);
  }
  return <>
    {long && <label className="search-field chapter-search"><Search size={15} />
      <input type="search" aria-label="查找章节" placeholder="章号或标题" value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches?.length) {
            event.preventDefault();
            onSelect(matches[0]);
          }
        }} />
      <span>{total} 章</span>
    </label>}
    <nav ref={list} className={long ? 'chapter-list long' : 'chapter-list'} aria-label="章节目录">
      {long ? <div style={{ height: total * rowHeight, paddingTop: start * rowHeight }}>
        {items}
        {!total && <p className="panel-empty">没有匹配的章节</p>}
      </div> : items}
    </nav>
  </>;
}
