import { glyphDots } from "../ui/dots";

/** The Yoyo sign as one path, for places that draw a mark on a canvas. */
export const YOYO_SIGN_MARK = {
  x: 0.5,
  y: 0.5,
  w: 19,
  h: 19,
  paths: [
    {
      d: glyphDots({ kind: "hub", x: 10, y: 10, pitch: 4, r: 1.5, tone: "current" })
        .map(({ x, y, r }) => {
          const half = `a${r} ${r} 0 1 0`;
          return `M${x - r} ${y}${half} ${2 * r} 0${half} ${-2 * r} 0Z`;
        })
        .join(""),
    },
  ],
};
