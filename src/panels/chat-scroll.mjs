import { useLayoutEffect, useRef, useState } from 'react';

// Keep unnumbered messages distinct without writing IDs to chat history.
// A late diff replaces an object, so prefer its durable ID when available.
const localKeys = new WeakMap();
let nextKey = 0;
export function chatRowKey(message) {
  if (message.id != null) return `id:${message.id}`;
  if (!localKeys.has(message)) localKeys.set(message, ++nextKey);
  return localKeys.get(message);
}

// Measure in scroll-content coordinates: moving the dock or scrolling the
// viewport changes neither the row's position nor the layout delta we apply.
function measure(el, node) {
  const view = el.getBoundingClientRect(), box = node.getBoundingClientRect();
  return { node, y: box.top - view.top + el.scrollTop, visible: box.bottom > view.top && box.top < view.bottom };
}

function readingAnchor(el, log) {
  const rows = log.children;
  const top = el.getBoundingClientRect().top;
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (rows[mid].getBoundingClientRect().bottom <= top) lo = mid + 1;
    else hi = mid;
  }
  const row = rows[lo];
  if (!row) return null;
  // An activity feed can change above the reply inside the same row.
  const anchor = measure(el, row);
  if (anchor.y >= el.scrollTop) return anchor;
  const bubble = row.querySelector(':scope > .bubble');
  const text = bubble && measure(el, bubble);
  return text?.visible ? text : anchor;
}

export function useChatScroll({ scope, messages, busy, liveAct, liveDiff }) {
  const scrollRef = useRef(null);
  const logRef = useRef(null);
  const position = useRef({ pinned: true, top: 0, hidden: false });
  const [away, setAway] = useState(false);

  function latest() {
    const el = scrollRef.current;
    const pos = position.current;
    pos.anchor = null;
    pos.pinned = true;
    pos.hidden = !el?.clientHeight;
    if (!pos.hidden) {
      el.scrollTop = el.scrollHeight;
      pos.top = el.scrollTop;
    }
    setAway(false);
  }

  function keepReading(el, pos) {
    const log = logRef.current;
    const top = el.scrollTop;
    const held = pos.anchor && log.contains(pos.anchor.node) && measure(el, pos.anchor.node);
    const shift = held ? held.y - pos.anchor.y : 0;
    // Neither a detached dock nor a browser clamp is a user scroll. Otherwise
    // add only the layout shift to the user's *current* (possibly newer) top.
    const restore = pos.hidden || (top < pos.top && el.scrollHeight - el.clientHeight - top <= 1);
    if (restore || shift) {
      el.scrollTop = (restore ? pos.top : top) + shift;
      const applied = el.scrollTop - top;
      pos.top = restore ? el.scrollTop : pos.top + applied;
      pos.hidden = false;
    }
    if (!held?.visible || restore || shift || el.scrollTop !== pos.top) pos.anchor = readingAnchor(el, log);
  }

  function track(event) {
    const el = scrollRef.current;
    const pos = position.current;
    if (!el?.clientHeight) { pos.hidden = true; return; }
    if (pos.pinned && pos.hidden) return latest();
    if (!pos.pinned) keepReading(el, pos);
    const top = el.scrollTop;
    const previous = pos.top;
    if (!pos.pinned) {
      // Reflow may clamp the reader to the end. Remember the lower offset,
      // but don't consume a pending downward scroll before its event arrives.
      pos.top = event ? top : Math.min(previous, top);
      if (!event || top <= previous) return;
    }
    if (el.scrollHeight - top - el.clientHeight <= 24) {
      pos.pinned = true;
      pos.anchor = null;
      pos.top = top;
      setAway(false);
    } else if (pos.pinned && top < previous) {
      // A late event from the last pin can see a bigger gap without movement.
      pos.pinned = false;
      pos.anchor = readingAnchor(el, logRef.current);
      pos.top = top;
      setAway(true);
    }
  }

  function follow() {
    track(); // A real scroll can also beat both the resize and its scroll event.
    if (position.current.pinned && !position.current.hidden) latest();
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(follow);
    observer.observe(scrollRef.current);
    observer.observe(logRef.current);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(latest, [scope]);
  useLayoutEffect(follow, [messages, busy, liveAct, liveDiff]);
  return { scrollRef, logRef, onScroll: track, latest, away };
}
