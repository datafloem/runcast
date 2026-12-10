// Headlines: an HTML title and sub-line over the picture, for a 3D film on
// its own (`?headlines`). Each fades 300 ms in and out, and sits inside the
// safe area: on a vertical page not in the top 10 %, the bottom 18 % or the
// outer 6 % (where a phone's interface sits), on a landscape page a margin
// of 8 % top, 10 % bottom and 6 % at the sides. The page may restyle the
// classes runcast-headline, runcast-headline-title and runcast-headline-sub.
import type * as THREE from "three";
import { span } from "./timeline.ts";

export interface Headline {
  /** When it starts fading in, in ms. */
  from: number;
  /** When it has faded out, in ms. */
  to: number;
  title: string;
  sub?: string;
}

const FADE = 300;

const STYLE = `
.runcast-headlines { position: fixed; inset: 0; pointer-events: none; display: grid;
  align-items: end; justify-items: center; box-sizing: border-box; }
.runcast-headline { grid-area: 1 / 1; text-align: center; color: #fff; max-width: 100%;
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  text-shadow: 0 0.05em 0.4em rgba(0, 0, 0, 0.45); }
.runcast-headline-bar { width: 1.6em; height: 0.09em; margin: 0 auto 0.35em; border-radius: 0.05em; }
.runcast-headline-title { font-weight: 700; font-size: 1em; line-height: 1.1; letter-spacing: -0.01em; }
.runcast-headline-sub { font-weight: 500; font-size: 0.5em; line-height: 1.3; margin-top: 0.45em; opacity: 0.86; }
`;

/** Mounts the headlines (hidden) and returns update(t), which shows the ones whose time it is. */
export function mountHeadlines(list: Array<Headline>, brand: { color: THREE.Color }): { update(t: number): void } {
  const style = document.createElement("style");
  style.textContent = STYLE;
  // First in <head>: the page's own styles come later and win.
  document.head.prepend(style);

  const width = innerWidth;
  const height = innerHeight;
  const vertical = height > width;
  const box = document.createElement("div");
  box.className = "runcast-headlines";
  box.style.padding = vertical
    ? `${height * 0.1}px ${width * 0.06}px ${height * 0.18}px`
    : `${height * 0.08}px ${width * 0.06}px ${height * 0.1}px`;
  box.style.fontSize = `${Math.round(Math.min(width, height) * 0.075)}px`;
  document.body.append(box);

  const items = list.map((headline) => {
    const el = document.createElement("div");
    el.className = "runcast-headline";
    el.style.display = "none";
    const bar = document.createElement("div");
    bar.className = "runcast-headline-bar";
    bar.style.background = brand.color.getStyle();
    const title = document.createElement("div");
    title.className = "runcast-headline-title";
    title.textContent = headline.title;
    el.append(bar, title);
    if (headline.sub) {
      const sub = document.createElement("div");
      sub.className = "runcast-headline-sub";
      sub.textContent = headline.sub;
      el.append(sub);
    }
    box.append(el);
    return { headline, el };
  });

  return {
    update(t) {
      for (const { headline, el } of items) {
        const fade = Math.min(FADE, (headline.to - headline.from) / 2);
        const a =
          fade > 0 ? span(t, headline.from, headline.from + fade) * (1 - span(t, headline.to - fade, headline.to)) : 0;
        el.style.display = a > 0 ? "" : "none";
        el.style.opacity = a.toFixed(3);
        el.style.transform = `translateY(${((1 - a) * 0.25).toFixed(3)}em)`;
      }
    },
  };
}
