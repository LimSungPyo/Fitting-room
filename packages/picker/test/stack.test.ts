import { expect, it } from "vitest";
import { parseStack } from "../src/stack";

it("JSX 함수와 React 내부 프레임을 뺀다", () => {
  const stack = [
    "Error: react-stack-top-frame",
    "    at exports.jsxDEV (http://localhost/_next/a.js:665:33)",
    "    at http://localhost/_next/a.js?id=%255Bproject%255D/src/cart.tsx+(ecmascript):49:227",
    "    at Array.map (<anonymous>)",
    "    at Cart (about://React/Server/file:///app/.next/a.js?3:72:280)",
    "    at Object.react_stack_bottom_frame (http://localhost/_next/b.js:1:2)",
    "    at renderWithHooks (http://localhost/_next/b.js:3:4)",
  ].join("\n");
  expect(parseStack(stack)).toEqual([
    { name: "<anonymous>", url: "http://localhost/_next/a.js?id=%255Bproject%255D/src/cart.tsx+(ecmascript)", line: 49, column: 227 },
    { name: "Cart", url: "about://React/Server/file:///app/.next/a.js?3", line: 72, column: 280 },
  ]);
});
