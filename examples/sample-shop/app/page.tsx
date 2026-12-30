import Link from "next/link";
import { Cart } from "@/sections/cart";
import { Button, buttonClassName } from "@/ui/button";

export default function HomePage() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-10 px-6 py-16">
      <header className="flex flex-col items-start gap-4">
        <h1 className="text-4xl font-bold">오늘의 원두</h1>
        <p className="text-stone-600">매일 아침 볶아 바로 보내 드립니다.</p>
        <div className="flex flex-wrap gap-3">
          <Button>주문하기</Button>
          <Button variant="secondary">둘러보기</Button>
          <Button variant="ghost">더 보기</Button>
          <Link href="/" className={buttonClassName("secondary")}>매장 찾기</Link>
        </div>
      </header>
      <Cart />
    </main>
  );
}
