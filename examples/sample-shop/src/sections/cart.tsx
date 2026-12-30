"use client";

import { useState } from "react";
import { Button } from "@/ui/button";

const ITEMS = ["에티오피아 예가체프", "콜롬비아 수프리모", "과테말라 안티구아"];

export function Cart() {
  const [items, setItems] = useState(ITEMS);
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">장바구니</h2>
      {items.map((item) => (
        <div key={item} className="flex items-center justify-between rounded-xl bg-white p-4 shadow-sm">
          <span>{item}</span>
          <Button variant="danger" onClick={() => setItems(items.filter((value) => value !== item))}>
            빼기
          </Button>
        </div>
      ))}
      <div className="flex gap-3">
        <button type="button" className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white" onClick={() => setItems(ITEMS)}>
          다시 담기
        </button>
        <Button className="flex-1">결제하기</Button>
      </div>
    </section>
  );
}
