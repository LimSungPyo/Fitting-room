import net from "node:net";
import { RunnerError } from "./errors";

export interface PortRange {
  from: number;
  to: number;
}

function listen(port: number, host: string): Promise<number | null> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", (error: NodeJS.ErrnoException) => {
      // IPv6가 없는 컴퓨터에서는 그 주소를 확인할 필요가 없다
      resolve(error.code === "EADDRNOTAVAIL" || error.code === "EAFNOSUPPORT" ? port : null);
    });
    server.listen({ port, host, exclusive: true }, () => {
      const address = server.address() as net.AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

// localhost는 ::1로도 풀리므로 다른 프로그램이 ::1에서만 듣고 있어도 피해야 한다
async function isFree(port: number): Promise<boolean> {
  for (const host of ["127.0.0.1", "::1", "0.0.0.0"]) if ((await listen(port, host)) === null) return false;
  return true;
}

export async function findFreePorts(count: number, range?: PortRange, exclude: ReadonlySet<number> = new Set()): Promise<number[]> {
  const found = new Set<number>();
  if (range) {
    const size = range.to - range.from + 1;
    const start = Math.floor(Math.random() * size);
    for (let offset = 0; offset < size && found.size < count; offset++) {
      const port = range.from + ((start + offset) % size);
      if (!exclude.has(port) && (await isFree(port))) found.add(port);
    }
  } else {
    for (let attempt = 0; attempt < count * 20 + 20 && found.size < count; attempt++) {
      const port = await listen(0, "127.0.0.1");
      if (port && !exclude.has(port) && (await isFree(port))) found.add(port);
    }
  }
  if (found.size < count) throw new RunnerError("쓸 수 있는 빈 포트를 찾지 못했습니다.");
  return [...found];
}
