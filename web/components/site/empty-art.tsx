import type { CSSProperties, ReactNode } from "react";

/* Small scenes for empty screens. Same idea as the logo and the icons: a dashed
   outline waits, and the real thing drops in and settles over it. Everything
   plays once or a few times and then rests; hovering the panel replays nothing
   and reduced-motion visitors simply see the finished drawing. */

const P = "var(--color-brand-purple)";
const DEEP = "var(--color-brand-purple-deep)";
const WASH = "var(--color-brand-purple-wash)";
const INK = "var(--color-ink-black)";
const PAPER = "var(--color-pure-white)";

/** Order in which pieces arrive. */
const at = (i: number) => ({ "--i": i }) as CSSProperties;
const line = { fill: "none", stroke: INK, strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const ghost = { fill: "none", stroke: P, strokeOpacity: 0.45, strokeWidth: 2, strokeDasharray: "4 5", strokeLinecap: "round" } as const;

function Spark({ x, y, i, s = 1 }: { x: number; y: number; i: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path className="es-spark" style={at(i)} d="M0-8C1-2 2-1 8 0 2 1 1 2 0 8-1 2-2 1-8 0-2-1-1-2 0-8Z" fill={P} />
    </g>
  );
}

const SCENES = {
  /* A shelf: outlines of what is coming, and the first jar already in place. */
  shelf: (
    <>
      <path className="es-draw" d="M28 122h184" {...line} />
      <path d="M48 122v12M192 122v12" {...line} />
      <path d="M52 122V84c0-6 4-9 8-11V60h12v13c4 2 8 5 8 11v38z" {...ghost} />
      <path d="M164 122V82h26v40M168 82V66l9-10 9 10v16" {...ghost} />
      <g className="es-drop" style={at(1)}>
        <rect x="96" y="82" width="50" height="40" rx="12" fill={P} />
        <rect x="92" y="68" width="58" height="17" rx="7" fill={DEEP} />
        <circle cx="117" cy="103" r="7.5" fill="none" stroke={PAPER} strokeWidth="3" />
        <circle cx="126" cy="103" r="7.5" fill="none" stroke={PAPER} strokeWidth="3" strokeOpacity="0.6" />
      </g>
      <Spark x={158} y={50} i={5} /><Spark x={86} y={46} i={6} s={0.6} />
    </>
  ),
  /* A vanity mirror whose bulbs come on one by one. */
  mirror: (
    <>
      <path d="M78 128V72a42 42 0 0 1 84 0v56z" fill={PAPER} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
      <path d="M90 118V73a30 30 0 0 1 60 0v45z" fill={WASH} />
      <path className="es-sweep" d="M100 112l34-58M116 114l28-48" stroke={PAPER} strokeWidth="6" strokeLinecap="round" />
      {[[84, 104], [84, 82], [92, 56], [120, 42], [148, 56], [156, 82], [156, 104]].map(([x, y], i) => (
        <circle key={i} className="es-pop" style={at(i + 1)} cx={x} cy={y} r="4.5" fill={P} />
      ))}
      <path className="es-draw" d="M52 130h136" {...line} />
      <g className="es-drop" style={at(4)}><rect x="172" y="96" width="11" height="34" rx="4" fill={DEEP} /><path d="M173 96l4.500-14 4.500 14z" fill={P} /></g>
      <path d="M52 130v-22a8 8 0 0 1 16 0v22" {...ghost} />
    </>
  ),
  bag: (
    <>
      <path className="es-draw" d="M62 134h116" {...line} />
      <g className="es-drop" style={at(0)}>
        <g className="es-sway">
          <path d="M98 66V56a22 22 0 0 1 44 0v10" {...line} />
          <path d="M80 64h80l7 60a8 8 0 0 1-8 9H81a8 8 0 0 1-8-9z" fill={P} />
          <circle cx="112" cy="99" r="13" fill="none" stroke={PAPER} strokeWidth="5" />
          <circle cx="128" cy="99" r="13" fill="none" stroke={PAPER} strokeWidth="5" strokeOpacity="0.6" />
        </g>
      </g>
      <rect x="34" y="104" width="22" height="28" rx="6" {...ghost} /><circle cx="194" cy="119" r="13" {...ghost} />
      <Spark x={180} y={60} i={5} /><Spark x={58} y={72} i={6} s={0.7} />
    </>
  ),
  /* Two bubbles slide in from each side, and one starts typing. */
  chat: (
    <>
      <g className="es-left" style={at(0)}>
        <path d="M56 38h76a14 14 0 0 1 14 14v20a14 14 0 0 1-14 14H74l-16 13V86h-2a14 14 0 0 1-14-14V52a14 14 0 0 1 14-14z" fill={WASH} />
        <path d="M62 56h56M62 69h34" stroke={P} strokeOpacity="0.5" strokeWidth="5" strokeLinecap="round" />
      </g>
      <g className="es-right" style={at(2)}>
        <path d="M118 78h64a14 14 0 0 1 14 14v18a14 14 0 0 1-14 14h-2v13l-16-13h-46a14 14 0 0 1-14-14V92a14 14 0 0 1 14-14z" fill={P} />
        {[134, 150, 166].map((x, i) => <circle key={x} className="es-type" style={at(i)} cx={x} cy="101" r="4.500" fill={PAPER} />)}
      </g>
    </>
  ),
  parcel: (
    <>
      <path className="es-draw" d="M22 132c30 0 26-22 50-22" {...ghost} />
      <circle cx="22" cy="132" r="4" fill={P} />
      <g className="es-drop" style={at(1)}>
        <path d="M78 68l46-20 46 20v50l-46 20-46-20z" fill={WASH} stroke={INK} strokeWidth="3" strokeLinejoin="round" />
        <path d="M78 68l46 20 46-20M124 88v50" {...line} />
        <path d="M101 58l46 20v17" fill="none" stroke={P} strokeWidth="9" strokeLinejoin="round" />
      </g>
      <path d="M190 40a13 13 0 0 1 13 13c0 9-13 21-13 21s-13-12-13-21a13 13 0 0 1 13-13z" className="es-drop" style={at(4)} fill={P} />
      <circle className="es-drop" style={at(4)} cx="190" cy="53" r="4.500" fill={PAPER} />
    </>
  ),
  calendar: (
    <>
      <rect x="68" y="44" width="104" height="92" rx="16" fill={PAPER} stroke={INK} strokeWidth="3" />
      <path d="M68 60a16 16 0 0 1 16-16h72a16 16 0 0 1 16 16v8H68z" fill={P} />
      <path d="M94 36v16M146 36v16" {...line} />
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} className="es-pop" style={at(i + 1)} x={82 + (i % 4) * 20} y={80 + Math.floor(i / 4) * 24} width="15" height="15" rx="5" fill={i === 6 ? P : WASH} />
      ))}
      <path className="es-draw es-late" d="M125.500 111.500l3 3.500 5.500-6.500" stroke={PAPER} strokeWidth="2.600" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Spark x={192} y={58} i={8} /><Spark x={48} y={104} i={9} s={0.7} />
    </>
  ),
  search: (
    <>
      <rect x="40" y="58" width="42" height="54" rx="12" {...ghost} /><rect x="99" y="58" width="42" height="54" rx="12" {...ghost} /><rect x="158" y="58" width="42" height="54" rx="12" {...ghost} />
      <g className="es-seek">
        <circle cx="120" cy="82" r="25" fill={WASH} fillOpacity="0.85" stroke={P} strokeWidth="6" />
        <path d="M139 101l19 19" stroke={INK} strokeWidth="8" strokeLinecap="round" />
        <path d="M107 80a13 13 0 0 1 10-11" stroke={PAPER} strokeWidth="4" strokeLinecap="round" fill="none" />
      </g>
    </>
  ),
  /* Money held safely: the padlock closes over the two rings. */
  vault: (
    <>
      <path className="es-close" d="M97 78V62a23 23 0 0 1 46 0v16" {...line} strokeWidth="7" />
      <rect x="78" y="76" width="84" height="60" rx="18" fill={P} />
      <circle className="es-left" style={at(1)} cx="112" cy="106" r="12" fill="none" stroke={PAPER} strokeWidth="5" />
      <circle className="es-right" style={at(1)} cx="128" cy="106" r="12" fill="none" stroke={PAPER} strokeWidth="5" strokeOpacity="0.6" />
      {[[46, 122], [194, 122]].map(([x, y], i) => (
        <g key={x} className="es-drop" style={at(i + 3)}><circle cx={x} cy={y} r="13" fill={WASH} stroke={P} strokeWidth="2.500" /><path d={`M${x - 4} ${y + 5}v-10l8 10v-10M${x - 7} ${y - 1.5}h14M${x - 7} ${y + 2}h14`} stroke={P} strokeWidth="1.800" fill="none" strokeLinecap="round" /></g>
      ))}
    </>
  ),
  chart: (
    <>
      <path className="es-draw" d="M52 132h136" {...line} />
      {[34, 52, 42, 74].map((h, i) => (
        <g key={i}>
          <rect x={64 + i * 30} y={132 - h - 14} width="20" height={h + 14} rx="7" {...ghost} />
          <rect className="es-grow" style={at(i)} x={64 + i * 30} y={132 - h} width="20" height={h} rx="7" fill={i === 3 ? P : WASH} />
        </g>
      ))}
      <Spark x={178} y={38} i={6} />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type EmptyArtName = keyof typeof SCENES;

export function EmptyArt({ name, className }: { name: EmptyArtName; className?: string }) {
  return (
    <svg viewBox="20 24 200 124" className={className} aria-hidden="true" focusable="false">
      <ellipse cx="120" cy="92" rx="92" ry="50" fill={WASH} opacity="0.5" />
      {SCENES[name]}
    </svg>
  );
}
